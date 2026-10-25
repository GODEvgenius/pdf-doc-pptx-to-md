const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1kAAAAASUVORK5CYII=', 'base64');
function exportTools(fetch = async () => new Response(png, { headers: { 'Content-Type': 'application/octet-stream' } })) {
    const context = { window: { location: { href: 'https://app.test/index.html' } }, URL, AbortSignal,
        AbortController, DOMException, Blob, TextDecoder, Uint8Array, atob, fetch, setTimeout, clearTimeout };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../converters.js'), 'utf8'), context);
    context.DocumentConverters = context.window.DocumentConverters;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../exports.js'), 'utf8'), context);
    return { ...context.window.ResultExports, ...context.DocumentConverters };
}
function archive() {
    const files = new Map();
    return { files, file(name, data) { files.set(name, data); }, folder(name) { files.set(name + '/', null); } };
}

test('ZIP embeds use encoded relative paths that point to the packaged image', async () => {
    const tools = exportTools();
    const zip = archive();
    const filename = 'Paper [α] (final) #1.md';
    await tools.addDocumentToZip(zip, { filename, markdown: `![Figure 1](data:image/png;base64,${png.toString('base64')})` });
    const refs = tools.extractImageRefs(zip.files.get(filename));
    assert.equal(refs.length, 1);
    assert.match(refs[0].url, /^\.\/figures\/Paper%20%5B/);
    const imagePath = decodeURIComponent(refs[0].url.replace(/^\.\//, ''));
    assert.deepEqual(Buffer.from(zip.files.get(imagePath)), png);
    assert.doesNotMatch(refs[0].url, /[ ()#\[\]]/);
});

test('reference-style images and nested URL parentheses become inline embeds', async () => {
    const tools = exportTools();
    const zip = archive();
    const markdown = '![Figure 1][drawing]\n\n![Figure 2](https://images.test/chart(2).png)\n\n[drawing]: <https://images.test/chart(1).png>';
    await tools.addDocumentToZip(zip, { filename: 'paper.md', markdown });
    const refs = tools.extractImageRefs(zip.files.get('paper.md'));
    assert.equal(refs.length, 2);
    assert.ok(refs.every(ref => ref.url.startsWith('./figures/')));
    assert.equal(Array.from(zip.files.keys()).filter(key => key.endsWith('.png')).length, 2);
});

test('percent-encoded SVG data and repeated images package correctly', async () => {
    const tools = exportTools();
    const zip = archive();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>';
    const image = 'data:image/svg+xml,' + encodeURIComponent(svg);
    await tools.addDocumentToZip(zip, { filename: 'paper.md', markdown: `![A](${image})\n\n![B](${image})` }, { folder: 'paper' });
    assert.equal(Array.from(zip.files.keys()).filter(key => key.endsWith('.svg')).length, 1);
    const refs = tools.extractImageRefs(zip.files.get('paper/paper.md'));
    assert.equal(refs.length, 2);
    assert.equal(refs[0].url, refs[1].url);
    assert.equal(new TextDecoder().decode(zip.files.get('paper/figures/paper_figure_1.svg')), svg);
});

test('law-relative image URLs resolve against the source page', async () => {
    const requests = [];
    const tools = exportTools(async url => { requests.push(url); return new Response(png, { headers: { 'Content-Type': 'image/png' } }); });
    const zip = archive();
    await tools.addDocumentToZip(zip, { filename: 'law.md', sourceName: 'https://zakon.rada.gov.ua/laws/show/123-45/print', markdown: '![Figure](/images/figure.png)' });
    assert.equal(requests[0], 'https://zakon.rada.gov.ua/images/figure.png');
    assert.ok(zip.files.has('figures/law_figure_1.png'));
});

test('unavailable images stay as references with an explicit warning', async () => {
    const tools = exportTools(async () => new Response('<html>Not an image</html>', { headers: { 'Content-Type': 'text/html' } }));
    const zip = archive();
    const notices = [];
    const markdown = '![Figure](https://images.test/missing.png)';
    await tools.addDocumentToZip(zip, { filename: 'paper.md', markdown }, { onNotice: text => notices.push(text) });
    assert.equal(zip.files.get('paper.md'), markdown);
    assert.equal(notices.length, 1);
    assert.equal(Array.from(zip.files.keys()).filter(key => key.endsWith('.png')).length, 0);
});

test('HTML image elements are rewritten as Markdown embeds', async () => {
    const tools = exportTools();
    const zip = archive();
    await tools.addDocumentToZip(zip, { filename: 'paper.md', markdown: '<figure><img src="https://images.test/figure.png?a=1&amp;b=2" alt="Figure 1"><figcaption>Caption</figcaption></figure>' });
    const markdown = zip.files.get('paper.md');
    assert.match(markdown, /!\[Figure 1\]\(\.\/figures\/paper_figure_1.png\)/);
    assert.doesNotMatch(markdown, /<img/);
});
