const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadConverters(overrides = {}) {
    const context = {
        window: {}, URL, AbortSignal, AbortController, DOMException, Uint8Array, setTimeout, clearTimeout,
        ...overrides,
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../converters.js'), 'utf8'), context);
    return context.window.DocumentConverters;
}

test('merged rows grow the grid instead of dropping cells', () => {
    const api = loadConverters();
    const result = api.expandMergedCells([
        [{ text: 'A', rowSpan: 2 }, { text: 'B' }],
        [{ text: 'C' }, { text: 'D' }],
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { grid: [['A', 'B', ''], ['', 'C', 'D']], overflow: false });
    const spans = api.expandMergedCells([
        [{ text: 'All rows', rowSpan: 0 }, { text: 'Two columns', colSpan: 2 }],
        [{ text: 'Left' }, { text: 'Right' }],
        [{ text: 'Last', colSpan: 2 }],
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(spans.grid)), [['All rows', 'Two columns', ''], ['', 'Left', 'Right'], ['', 'Last', '']]);
});

test('page markers do not count as document content', () => {
    const api = loadConverters();
    assert.equal(api.isBlankMarkdown('<!-- page 1 -->\n\n<!-- page 2 -->'), true);
    assert.equal(api.isBlankMarkdown('<!-- page 1 -->\nActual text'), false);
});

test('formatting preserves code blocks and front matter', () => {
    const api = loadConverters();
    const input = '---\ntitle: Example\n---\n\n```text\nline one\nline two\n```\n\nA broken\nparagraph';
    const output = api.applyPostProcessing(input);
    assert.match(output, /```text\nline one\nline two\n```/);
    assert.match(output, /A broken paragraph/);
    assert.match(output, /^---\ntitle: Example\n---/);
});

test('converters use explicit options without reading screen elements', async () => {
    const api = loadConverters();
    assert.equal(await api.convertFile({ name: 'example.txt', text: async () => 'local document' }), 'local document');
    assert.equal(api.isValidRadaUrl('https://zakon.rada.gov.ua/laws/show/123-45'), true);
    assert.equal(api.isValidRadaUrl('https://zakon.rada.gov.ua.evil.test/laws/show/123-45'), false);
});

test('cloud polling has an overall deadline', async () => {
    const signalFactory = { any: AbortSignal.any.bind(AbortSignal), timeout: () => AbortSignal.timeout(30) };
    const api = loadConverters({
        AbortSignal: signalFactory,
        fetch: async () => ({ ok: true, headers: { get: () => 'https://azure.test/operation' } }),
    });
    await assert.rejects(api.convertFile({ name: 'example.pdf', arrayBuffer: async () => new ArrayBuffer(0) }, {
        azureDocIntel: { endpoint: 'https://azure.test', apiKey: 'test-key' },
    }), error => error.name === 'TimeoutError' || /too long/.test(error.message));
});

test('cancelling a cloud request aborts the upload', async () => {
    const controller = new AbortController();
    const api = loadConverters({ fetch: async (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    }) });
    const conversion = api.convertFile({ name: 'example.pdf', arrayBuffer: async () => new ArrayBuffer(0) }, {
        signal: controller.signal, azureDocIntel: { endpoint: 'https://azure.test', apiKey: 'test-key' },
    });
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(conversion, error => error.name === 'AbortError');
});
