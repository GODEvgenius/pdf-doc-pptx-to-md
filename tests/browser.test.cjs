const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const fixture = name => path.join(__dirname, 'fixtures', name);
const textFile = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });

test('browser regression suite', { timeout: 240000 }, async t => {
    const server = http.createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
        if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
        fs.readFile(file, (error, data) => {
            if (error) { res.writeHead(404).end(); return; }
            const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
            res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
            res.end(data);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
        browser = await chromium.launch({ headless: true });
        const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'networkidle', timeout: 90000 });
        await page.waitForFunction(() => document.getElementById('mode-convert-btn').getAttribute('aria-pressed') === 'true');
        assert.equal(await page.evaluate(() => ['mammoth', 'pdfjsLib', 'TurndownService', 'JSZip'].every(name => !!window[name])), true, 'Conversion libraries must load');
        let failed = false;
        const check = (name, run) => t.test(name, { skip: failed }, async () => {
            try { await run(); }
            catch (error) { failed = true; console.error(error); throw error; }
        });
        const done = async () => {
            await page.waitForFunction(() => !document.getElementById('convert-btn').disabled);
            assert.equal(await page.locator('#error-state').isVisible(), false, await page.locator('#error-msg').textContent());
        };
        const batchDone = () => page.waitForFunction(() => !document.getElementById('batch-convert-btn').disabled);
        const download = async selector => {
            const promise = page.waitForEvent('download');
            await page.click(selector);
            const result = await promise;
            return { name: result.suggestedFilename(), bytes: fs.readFileSync(await result.path()) };
        };
        const zipContents = bytes => page.evaluate(async data => {
            const zip = await JSZip.loadAsync(new Uint8Array(data));
            const entries = await Promise.all(Object.values(zip.files).filter(file => !file.dir).map(async file => [file.name, await file.async('string')]));
            return Object.fromEntries(entries);
        }, Array.from(bytes));
        const renderedZipImages = (bytes, note, expected) => page.evaluate(async ({ data, note, expected }) => {
            const zip = await JSZip.loadAsync(new Uint8Array(data));
            const markdown = await zip.file(note).async('string');
            const doc = new DOMParser().parseFromString(marked.parse(markdown), 'text/html');
            const images = Array.from(doc.querySelectorAll('img'));
            if (images.length !== expected) throw new Error(`${note}: expected ${expected} visible images, got ${images.length}`);
            const paths = [];
            for (const image of images) {
                const source = image.getAttribute('src');
                const path = decodeURIComponent(new URL(source, `https://zip.local/${note.split('/').map(encodeURIComponent).join('/')}`).pathname.slice(1));
                const file = zip.file(path);
                if (!file) throw new Error(`Image embed does not resolve inside ZIP: ${source}`);
                const bytes = await file.async('uint8array');
                const type = path.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
                const url = URL.createObjectURL(new Blob([bytes], { type }));
                try {
                    const decoded = new Image();
                    await new Promise((resolve, reject) => { decoded.onload = resolve; decoded.onerror = () => reject(new Error(`Image cannot render: ${path}`)); decoded.src = url; });
                    if (!decoded.naturalWidth || !decoded.naturalHeight) throw new Error(`Image is empty: ${path}`);
                } finally { URL.revokeObjectURL(url); }
                paths.push(path);
            }
            return { markdown, paths };
        }, { data: Array.from(bytes), note, expected });

        await check('three clear tabs, collapsed options, keyboard Browse, mobile labels', async () => {
            assert.equal(await page.locator('.mode-tab').count(), 3);
            assert.equal(await page.locator('#single-advanced').getAttribute('open'), null);
            assert.equal(await page.locator('#processing-mode').textContent(), 'Local processing');
            await page.focus('#mode-law-btn');
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(() => document.activeElement.id), 'browse-file-btn');
            await page.evaluate(() => {
                const input = document.getElementById('file-input');
                window.originalInputClick = input.click.bind(input);
                window.browseClicks = 0;
                input.click = () => { window.browseClicks++; };
            });
            await page.keyboard.press('Enter');
            assert.equal(await page.evaluate(() => window.browseClicks), 1, 'Enter must activate the file picker');
            await page.evaluate(() => { document.getElementById('file-input').click = window.originalInputClick; });
            await page.locator('#file-input').setInputFiles(textFile('keyboard.txt', 'Keyboard upload works.'));
            await page.click('#convert-btn');
            await done();
            await page.setViewportSize({ width: 390, height: 844 });
            for (const label of await page.locator('.mode-label').all()) assert.equal(await label.isVisible(), true);
            await page.click('#mode-batch-btn');
            const action = await page.locator('#batch-convert-btn').boundingBox();
            const advanced = await page.locator('#batch-advanced').boundingBox();
            assert.ok(action.y < advanced.y);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            await page.screenshot({ path: path.join(os.tmpdir(), 'md-refactor-mobile.png'), fullPage: true });
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.click('#mode-convert-btn');
        });

        await check('a replaced or cancelled conversion cannot publish stale output', async () => {
            await page.evaluate(() => {
                window.originalConvert = DocumentConverters.convertFile;
                DocumentConverters.convertFile = async (file, options, progress) => {
                    if (file.name === 'slow.txt') return new Promise(resolve => { window.finishSlow = () => resolve('FIRST CONTENT'); });
                    return window.originalConvert(file, options, progress);
                };
            });
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles(textFile('slow.txt', 'FIRST CONTENT'));
            await page.click('#convert-btn');
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles(textFile('second.txt', 'SECOND CONTENT'));
            await page.click('#convert-btn');
            await done();
            await page.evaluate(() => window.finishSlow());
            assert.equal(await page.locator('#raw-content').textContent(), 'SECOND CONTENT');
            const output = await download('#download-btn');
            assert.equal(output.name, 'second.md');
            assert.equal(output.bytes.toString(), 'SECOND CONTENT');
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles(textFile('slow.txt', 'FIRST CONTENT'));
            await page.click('#convert-btn');
            await page.click('#cancel-convert-btn');
            await page.evaluate(() => window.finishSlow());
            assert.equal(await page.locator('#download-btn').isDisabled(), true);
            await page.evaluate(() => { DocumentConverters.convertFile = window.originalConvert; });
        });

        await check('law and file results keep independent content, filenames, and save actions', async () => {
            await page.route('**/law_proxy.php?*', route => route.fulfill({
                contentType: 'text/html', body: '<html><head><title>Example law</title></head><body><article id="article"><h1>Example law</h1><p>' + 'The public law text is preserved. '.repeat(15) + '</p></article></body></html>',
            }));
            await page.click('#mode-law-btn');
            await page.fill('#law-url-input', 'https://zakon.rada.gov.ua/laws/show/123-45');
            await page.click('#law-parse-btn');
            await page.waitForFunction(() => !document.getElementById('download-btn').disabled);
            const lawText = await page.locator('#raw-content').textContent();
            assert.match(lawText, /public law text/);
            await page.click('#mode-convert-btn');
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles(textFile('notes.txt', 'PRIVATE NOTES'));
            await page.click('#convert-btn');
            await done();
            await page.click('#mode-law-btn');
            assert.equal(await page.locator('#raw-content').textContent(), lawText);
            const result = await download('#download-btn');
            assert.equal(result.name, '123-45.md');
            assert.equal(result.bytes.toString(), lawText);
            await page.evaluate(() => {
                window.savedFiles = [];
                window.showSaveFilePicker = async options => ({ createWritable: async () => ({
                    write: async content => window.savedFiles.push({ filename: options.suggestedName, content }),
                    close: async () => {}, abort: async () => {},
                }) });
            });
            await page.click('#save-folder-btn');
            assert.deepEqual(await page.evaluate(() => window.savedFiles[0]), { filename: '123-45.md', content: lawText });
            await page.click('#mode-convert-btn');
            assert.equal(await page.locator('#raw-content').textContent(), 'PRIVATE NOTES');
        });

        await check('real PDF and Word extraction, merged cells, and scan detection', async () => {
            const markdown = await page.evaluate(() => DocumentConverters.createTurndownService().turndown('<table><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>'));
            assert.match(markdown, /\|  \| C \| D \|/);
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles(fixture('shared.pdf'));
            await page.click('#convert-btn');
            await done();
            assert.match(await page.locator('#raw-content').textContent(), /PDF body text on page 2/);
            assert.doesNotMatch(await page.locator('#raw-content').textContent(), /Page 1 of 2/);
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles(fixture('shared.docx'));
            await page.click('#convert-btn');
            await done();
            assert.match(await page.locator('#raw-content').textContent(), /Привіт!/);
            assert.match(await page.locator('#raw-content').textContent(), /\| Name \| Value \|/);
            await page.click('#remove-file-btn');
            await page.evaluate(() => { document.getElementById('keep-page-separators').checked = true; });
            await page.locator('#file-input').setInputFiles(fixture('scan.pdf'));
            await page.click('#convert-btn');
            await page.waitForFunction(() => !document.getElementById('convert-btn').disabled);
            assert.equal(await page.locator('#download-btn').isDisabled(), true);
            assert.match(await page.locator('#error-msg').textContent(), /no text layer/);
        });

        await check('processing badges and disclosure follow cloud selections', async () => {
            await page.locator('#single-advanced > summary').click();
            await page.locator('#docintel-section > summary').click();
            await page.locator('label:has(#docintel-enabled)').click();
            assert.match(await page.locator('#processing-mode').textContent(), /Cloud: Azure Document Intelligence/);
            assert.match(await page.locator('#processing-note').textContent(), /sent to your Azure/);
            await page.locator('label:has(#docintel-enabled)').click();
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: Buffer.from('test image') });
            await page.locator('#llm-section > summary').click();
            await page.locator('label:has(#llm-enabled)').click();
            assert.equal(await page.locator('#processing-mode').textContent(), 'Cloud: OpenAI');
            await page.click('#mode-batch-btn');
            assert.equal(await page.locator('#processing-mode').textContent(), 'Local processing');
            await page.click('#mode-convert-btn');
            await page.locator('label:has(#llm-enabled)').click();
            await page.locator('#single-advanced > summary').click();
        });

        await check('PDF, Word, PowerPoint and HTML ZIP images render from their relative embeds', async () => {
            await page.click('#remove-file-btn');
            await page.locator('#file-input').setInputFiles({ name: 'Paper [α] (final) #1.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(fixture('figures.pdf')) });
            await page.click('#convert-btn');
            await done();
            const pdf = await download('#download-zip-btn');
            const pdfImages = await renderedZipImages(pdf.bytes, 'Paper [α] (final) #1.md', 2);
            assert.ok(pdfImages.paths.every(path => path.startsWith('figures/')));
            assert.doesNotMatch(pdfImages.markdown, /data:image/);
            for (const [name, count] of [['figures.docx', 1], ['figures.pptx', 1]]) {
                await page.click('#remove-file-btn');
                await page.locator('#file-input').setInputFiles(fixture(name));
                await page.click('#convert-btn');
                await done();
                await renderedZipImages((await download('#download-zip-btn')).bytes, 'figures.md', count);
            }
            await page.click('#remove-file-btn');
            const base = `http://127.0.0.1:${server.address().port}/tests/fixtures/`;
            await page.locator('#file-input').setInputFiles({ name: 'HTML paper.html', mimeType: 'text/html', buffer: Buffer.from(`<base href="${base}"><h1>HTML paper</h1><img src="figure.png" alt="Figure 1"><p>Figure 1 is shown above.</p>`) });
            await page.click('#convert-btn');
            await done();
            await renderedZipImages((await download('#download-zip-btn')).bytes, 'HTML paper.md', 1);
        });

        await check('law images resolve against the law page and use the image proxy when needed', async () => {
            await page.unroute('**/law_proxy.php?*');
            await page.route('https://zakon.rada.gov.ua/images/figure.png', route => route.abort());
            await page.route('**/law_proxy.php?*', route => {
                const target = new URL(route.request().url()).searchParams.get('url');
                if (target.endsWith('/images/figure.png')) return route.fulfill({ contentType: 'image/png', body: fs.readFileSync(fixture('figure.png')) });
                return route.fulfill({ contentType: 'text/html', body: '<html><head><title>Illustrated law</title></head><body><article><p>' + 'Law text. '.repeat(30) + '</p><img src="/images/figure.png" alt="Figure 1"><p>Figure 1: illustration.</p></article></body></html>' });
            });
            await page.click('#mode-law-btn');
            await page.fill('#law-url-input', 'https://zakon.rada.gov.ua/laws/show/456-78');
            await page.click('#law-parse-btn');
            await page.waitForFunction(() => !document.getElementById('download-btn').disabled);
            await renderedZipImages((await download('#download-zip-btn')).bytes, '456-78.md', 1);
            await page.click('#mode-batch-btn');
        });

        await check('batch ZIP keeps duplicate names, failures, passwords, and successful outputs on retry', async () => {
            await page.click('#mode-batch-btn');
            await page.locator('#batch-file-input').setInputFiles([fixture('shared.pdf'), fixture('shared.docx'), fixture('protected.pdf'), fixture('broken.docx'), fixture('scan.pdf')]);
            await page.click('#batch-convert-btn');
            await batchDone();
            assert.equal(await page.locator('.batch-status[data-state="done"]').count(), 2);
            assert.equal(await page.locator('.batch-status[data-state="error"]').count(), 3);
            const files = await zipContents((await download('#batch-download-btn')).bytes);
            assert.deepEqual(Object.keys(files).sort(), ['shared (2).md', 'shared.md']);
            assert.match(files['shared.md'], /PDF body text on page 2/);
            assert.match(files['shared (2).md'], /Привіт!/);
            await page.evaluate(() => {
                window.batchCalls = [];
                // The callback passed to the screen uses its original function; count the actual parser calls instead.
                const convert = mammoth.convertToHtml;
                mammoth.convertToHtml = async (...args) => { window.batchCalls.push('word'); return convert.apply(mammoth, args); };
                const getDocument = pdfjsLib.getDocument;
                window.pdfjsLib = { ...pdfjsLib, getDocument: (...args) => { window.batchCalls.push('pdf'); return getDocument(...args); } };
            });
            await page.locator('#batch-advanced > summary').click();
            await page.fill('#batch-pdf-password', 'secret');
            await page.click('#batch-retry-btn');
            await batchDone();
            assert.equal(await page.locator('.batch-status[data-state="done"]').count(), 3);
            assert.equal(await page.locator('.batch-status[data-state="error"]').count(), 2);
            assert.equal(await page.inputValue('#batch-pdf-password'), '');
            const calls = await page.evaluate(() => window.batchCalls);
            assert.equal(calls.filter(call => call === 'word').length, 1, 'The successful Word file must not run again');
            assert.equal(calls.filter(call => call === 'pdf').length, 2, 'Only failed PDFs should run again');
            await page.screenshot({ path: path.join(os.tmpdir(), 'md-refactor-desktop.png'), fullPage: true });
            await page.click('#batch-save-folder-btn');
            await page.waitForFunction(() => !document.getElementById('batch-save-folder-btn').disabled);
            assert.equal(await page.evaluate(() => window.savedFiles.at(-1).filename), 'markdown-documents.zip');
            await page.locator('#batch-advanced > summary').click();
        });

        await check('20-file limit, ZIP contents, duplicate selection, removal and clear', async () => {
            await page.click('#batch-clear-btn');
            const buffer = fs.readFileSync(fixture('shared.docx'));
            await page.locator('#batch-file-input').setInputFiles(Array.from({ length: 21 }, (_, index) => ({ name: `word-${index}.docx`, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer })));
            assert.equal(await page.locator('.batch-file-row').count(), 20);
            assert.match(await page.locator('#batch-upload-message').textContent(), /1 extra file skipped/);
            await page.click('#batch-convert-btn');
            await batchDone();
            assert.equal(await page.locator('.batch-status[data-state="done"]').count(), 20);
            assert.equal(Object.keys(await zipContents((await download('#batch-download-btn')).bytes)).length, 20);
            await page.click('#batch-clear-btn');
            await page.locator('#batch-file-input').setInputFiles(fixture('shared.docx'));
            await page.locator('#batch-file-input').setInputFiles(fixture('shared.docx'));
            assert.equal(await page.locator('.batch-file-row').count(), 1);
            assert.match(await page.locator('#batch-upload-message').textContent(), /already selected/);
            await page.click('button[aria-label="Remove shared.docx"]');
            assert.equal(await page.locator('#batch-convert-btn').isDisabled(), true);
        });

        await check('batch figure mode creates a self-contained folder per paper; text mode exports no pictures', async () => {
            await page.locator('#batch-include-figures').check();
            const stem = 'Paper [α] (final)';
            await page.locator('#batch-file-input').setInputFiles([
                { name: stem + '.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(fixture('figures.pdf')) },
                { name: stem + '.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: fs.readFileSync(fixture('figures.docx')) },
            ]);
            await page.click('#batch-convert-btn');
            await batchDone();
            assert.equal(await page.locator('.batch-status[data-state="done"]').count(), 2);
            const zipped = await download('#batch-download-btn');
            const first = await renderedZipImages(zipped.bytes, `${stem}/${stem}.md`, 2);
            const secondStem = stem + ' (2)';
            const second = await renderedZipImages(zipped.bytes, `${secondStem}/${secondStem}.md`, 1);
            assert.ok(first.paths.every(path => path.startsWith(stem + '/figures/')));
            assert.ok(second.paths.every(path => path.startsWith(secondStem + '/figures/')));
            await page.locator('#batch-include-figures').uncheck();
            assert.equal(await page.locator('#batch-download-btn').isDisabled(), true);
            assert.match(await page.locator('#batch-progress-text').textContent(), /Reconvert/);
            await page.click('#batch-convert-btn');
            await batchDone();
            const files = await zipContents((await download('#batch-download-btn')).bytes);
            assert.deepEqual(Object.keys(files).sort(), [stem + '.md', secondStem + '.md'].sort());
            assert.ok(Object.values(files).every(text => !/!\[|data:image/.test(text)));
            await page.click('#batch-clear-btn');
        });

        await check('batch cancellation stops pending work and keeps completed files', async () => {
            // Reload to inject a cancellable parser before the batch screen takes its callback.
            const originalHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
            await page.route('**/cancellation.html', route => route.fulfill({ contentType: 'text/html', body: originalHtml.replace('<script src="index.js?v=16"></script>', `<script>
                window.cancelCalls = [];
                DocumentConverters.convertBatchDocument = async (file, options) => {
                    window.cancelCalls.push(file.name);
                    if (file.name === 'completed.pdf') return 'COMPLETED OUTPUT';
                    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
                };
                </script><script src="index.js?v=16"></script>`) }));
            await page.goto(`http://127.0.0.1:${server.address().port}/cancellation.html`, { waitUntil: 'networkidle' });
            await page.click('#mode-batch-btn');
            await page.locator('#batch-file-input').setInputFiles(['completed.pdf', 'slow.pdf', 'pending.pdf'].map(name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('test') })));
            await page.click('#batch-convert-btn');
            await page.waitForFunction(() => window.cancelCalls.length === 2);
            await page.click('#batch-cancel-btn');
            await batchDone();
            assert.equal(await page.locator('.batch-status[data-state="done"]').count(), 1);
            assert.equal(await page.locator('.batch-status[data-state="cancelled"]').count(), 1);
            assert.deepEqual(await page.evaluate(() => window.cancelCalls), ['completed.pdf', 'slow.pdf']);
            const files = await zipContents((await download('#batch-download-btn')).bytes);
            assert.deepEqual(files, { 'completed.md': 'COMPLETED OUTPUT' });
            assert.match(await page.locator('#batch-progress-text').textContent(), /cancelled/);
        });

        assert.deepEqual(errors, [], 'No browser script errors');
        await context.close();
    } finally {
        await browser?.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});
