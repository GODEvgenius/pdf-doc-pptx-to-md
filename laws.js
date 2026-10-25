window.LawParser = (() => {
const { isValidRadaUrl, extractLawDocNumber, lawFileName } = DocumentConverters;
async function parseLaw(inputUrl, options = {}) {
    if (!isValidRadaUrl(inputUrl)) throw new Error('Use an https link from zakon.rada.gov.ua/laws/show/…');
    const turndownService = DocumentConverters.createTurndownService(options);
    const requestSignal = options.signal;
    const baseUrl = inputUrl.replace(/#.*$/, '').replace(/\/print$/, '');
    const printUrl = baseUrl + '/print';

    options.onStatus?.('Fetching the law from the public legislation website…');

    // Helper: fetch with timeout
    async function fetchWithTimeout(url, options, ms) {
        const ctrl = new AbortController();
        const id = setTimeout(() => ctrl.abort(), ms);
        try {
            const r = await fetch(url, { ...options, signal: AbortSignal.any([ctrl.signal, ...(requestSignal ? [requestSignal] : [])]) });
            clearTimeout(id);
            return r;
        } catch (e) {
            clearTimeout(id);
            throw e;
        }
    }

    // PHP proxy URL — law_proxy.php must be in the same directory as index.html
    const phpProxyBase = window.location.href.replace(/[^/]*$/, '') + 'law_proxy.php';

    // Proxy definitions — tried in order, each with a 20 s timeout
    const proxies = [
        {
            name: 'law_proxy.php (your server)',
            fetch: async () => {
                const url = `${phpProxyBase}?url=${encodeURIComponent(printUrl)}`;
                const r = await fetchWithTimeout(url, {}, 20000);
                if (!r.ok) throw new Error(`PHP proxy HTTP ${r.status}`);
                const txt = await r.text();
                if (!txt || txt.length < 200) throw new Error('PHP proxy: empty response');
                // PHP proxy might return JSON error
                if (txt.trim().startsWith('{')) {
                    const j = JSON.parse(txt);
                    if (j.error) throw new Error('PHP proxy: ' + j.error);
                }
                return txt;
            }
        },
        {
            name: 'allorigins',
            fetch: async () => {
                const url = `https://api.allorigins.win/get?url=${encodeURIComponent(printUrl)}`;
                const r = await fetchWithTimeout(url, {}, 20000);
                if (!r.ok) throw new Error(`allorigins HTTP ${r.status}`);
                const d = await r.json();
                if (!d.contents || d.contents.length < 200) throw new Error('allorigins: empty response');
                return d.contents;
            }
        },
        {
            name: 'corsproxy.io',
            fetch: async () => {
                const url = `https://corsproxy.io/?${encodeURIComponent(printUrl)}`;
                const r = await fetchWithTimeout(url, {}, 20000);
                if (!r.ok) throw new Error(`corsproxy.io HTTP ${r.status}`);
                const txt = await r.text();
                if (!txt || txt.length < 200) throw new Error('corsproxy.io: empty response');
                return txt;
            }
        },
        {
            name: 'codetabs',
            fetch: async () => {
                const url = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(printUrl)}`;
                const r = await fetchWithTimeout(url, {}, 20000);
                if (!r.ok) throw new Error(`codetabs HTTP ${r.status}`);
                const txt = await r.text();
                if (!txt || txt.length < 200) throw new Error('codetabs: empty response');
                return txt;
            }
        }
    ];

    let html = null;
    let lastErr = '';
    for (const proxy of proxies) {
        try {
            requestSignal?.throwIfAborted();
            options.onStatus?.('Fetching law text…');
            html = await proxy.fetch();
            console.log(`[Law] Proxy ${proxy.name} succeeded (${html.length} bytes)`);
            break;
        } catch (e) {
            requestSignal?.throwIfAborted();
            console.warn(`[Law] Proxy ${proxy.name} failed:`, e.message);
            lastErr = e.message;
        }
    }

    if (!html) {
        throw new Error(`All CORS proxies failed. Last error: ${lastErr}. Try opening the law URL directly and saving the page.`);
    }

    // Parse the returned HTML
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    // Extract title
    const ogTitleEl = doc.querySelector('meta[property="og:title"]');
    const title = (ogTitleEl && ogTitleEl.getAttribute('content'))
        ? ogTitleEl.getAttribute('content').trim()
        : doc.title.split('|')[0].replace('(Текст для друку)', '').trim();

    const ogDescEl = doc.querySelector('meta[property="og:description"]');
    const ogDesc = ogDescEl ? (ogDescEl.getAttribute('content') || '').trim() : '';

    // Extract law content — try known containers in priority order
    const candidates = [
        doc.getElementById('article'),
        doc.querySelector('.doc'),
        doc.querySelector('#content .doc'),
        doc.querySelector('.law-text'),
        doc.querySelector('article'),
        doc.querySelector('#middle'),
        doc.body,
    ];
    let contentEl = doc.body;
    for (const el of candidates) {
        if (el && el.innerText && el.innerText.trim().length > 200) {
            contentEl = el;
            break;
        }
    }

    // Remove navigation clutter
    ['nav', 'header', 'footer', 'script', 'style', 'noscript',
     '#header', '#mainbar', '.navbar', '.breadcrumb', '#searchForm',
     '.warnings', '.social-share', 'iframe', '.d-print-none',
     '#userBlock', '.noprint'].forEach(sel => {
        contentEl.querySelectorAll(sel).forEach(n => n.remove());
    });

    // Remove page-layout tables that only carry print metadata (URL, page number,
    // timestamp, title) inserted between pages of the print version. These tables
    // otherwise end up rendered as Markdown tables in the middle of the law text.
    function removePageMetadataTables(container) {
        const tables = container.querySelectorAll('table');
        tables.forEach(table => {
            const text = (table.innerText || table.textContent || '').trim();
            if (!text) {
                table.remove();
                return;
            }
            const hasPrintUrl = /zakon\.rada\.gov\.ua\/laws\/show\/[^/\s]+\/print/i.test(text);
            const hasPageNumber = /\b\d+\s*\/\s*\d+\b/.test(text);
            const hasTimestamp = /\d{2}\.\d{2}\.\d{2},\s*\d{2}:\d{2}/.test(text);
            // Remove if it contains both the print URL and a page number, or both
            // a timestamp and a page number — these are print page headers/footers.
            if ((hasPrintUrl && hasPageNumber) || (hasTimestamp && hasPageNumber)) {
                table.remove();
            }
        });
    }
    removePageMetadataTables(contentEl);

    contentEl.querySelectorAll('img').forEach(image => {
        const src = image.getAttribute('src') || image.getAttribute('data-src');
        if (src) {
            try { image.setAttribute('src', new URL(src, printUrl).href); } catch { /* preserve an invalid source for the export warning */ }
        }
    });

    // Convert to Markdown using TurndownService (already loaded on the page)
    let markdownBody = '';
    if (turndownService) {
        markdownBody = turndownService.turndown(contentEl.innerHTML);
    } else {
        markdownBody = contentEl.innerText || contentEl.textContent || '';
    }
    if (DocumentConverters.isBlankMarkdown(markdownBody)) throw new Error('The law page returned no text. Try another source link.');

    // Extract doc number from URL
    const docNumber = extractLawDocNumber(inputUrl);

    // Build YAML front-matter + body
    let md = '---\n';
    md += `title: "${(title || '').replace(/"/g, '\\"')}"\n`;
    if (ogDesc) md += `description: "${ogDesc.replace(/"/g, '\\"')}"\n`;
    if (docNumber) md += `doc_number: "${docNumber}"\n`;
    md += `source: "${inputUrl}"\n`;
    md += `parsed_date: "${new Date().toISOString().split('T')[0]}"\n`;
    md += '---\n\n';
    if (title) md += `# ${title}\n\n`;
    if (ogDesc) md += `*${ogDesc}*\n\n`;
    md += `[Джерело / Source](${inputUrl})\n\n---\n\n`;
    md += markdownBody;

    // Remove standalone print page footer lines that survived HTML cleanup.
    // These are emitted as separate lines like "https://.../print 8/65".
    md = md.replace(/^https?:\/\/zakon\.rada\.gov\.ua\/laws\/show\/[^/\s]+\/print\s+\d+\s*\/\s*\d+[ \t]*$/gim, '');

    md = md.replace(/\n{4,}/g, '\n\n\n').replace(/[ \t]+$/gm, '').trim();

    const filename = lawFileName(docNumber);
    return {
        title,
        markdown: md,
        filename,
        docNumber,
        chars: md.length,
        lines: md.split('\n').length
    };
}


return { parseLaw };
})();
