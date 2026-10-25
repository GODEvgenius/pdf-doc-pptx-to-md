window.ResultExports = (() => {
function radaImageProxy(url) {
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        const allowed = host === 'rada.gov.ua' || host.endsWith('.rada.gov.ua');
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !allowed) return null;
        return window.location.href.replace(/[^/]*$/, '') + 'law_proxy.php?url=' + encodeURIComponent(url);
    } catch {
        return null;
    }
}

async function fetchImageAsBlob(url) {
    const attempts = [url];
    const proxied = radaImageProxy(url);
    if (proxied) attempts.push(proxied);
    for (const attempt of attempts) {
        try {
            const resp = await fetch(attempt, { signal: AbortSignal.timeout(15000) });
            if (!resp.ok) continue;
            const type = ((resp.headers.get('content-type') || '') + ' ' + (resp.type || '')).toLowerCase();
            if (type.includes('application/json') || type.includes('text/html')) continue;
            const blob = await resp.blob();
            const blobType = (blob.type || '').toLowerCase();
            if (!blob.size || blobType.includes('json') || blobType.startsWith('text/html')) continue;
            return blob;
        } catch {
            // Try the next source. A direct image request often fails CORS.
        }
    }
    return null;
}

function dataUriToBlob(dataUri) {
    const commaIdx = dataUri.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUri.substring(0, commaIdx);
    const mime = header.slice(5).split(';')[0] || 'text/plain';
    try {
        if (!/;base64$/i.test(header)) return new Blob([decodeURIComponent(dataUri.substring(commaIdx + 1))], { type: mime });
        const raw = atob(dataUri.substring(commaIdx + 1));
        const bytes = Uint8Array.from(raw, ch => ch.charCodeAt(0));
        return new Blob([bytes], { type: mime });
    } catch { return null; }
}

function getExtFromMime(mime) {
    const map = {
        'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
        'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
        'image/tiff': 'tiff', 'image/avif': 'avif'
    };
    return map[mime.toLowerCase().split(';')[0].trim()];
}

function markdownPath(path) {
    return path.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase())).join('/');
}

async function imageExtension(blob, url) {
    const mimeExtension = getExtFromMime(blob.type);
    if (mimeExtension) return mimeExtension;
    const bytes = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
    if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return 'png';
    if (bytes[0] === 255 && bytes[1] === 216) return 'jpg';
    const header = new TextDecoder().decode(bytes);
    if (/^GIF8/.test(header)) return 'gif';
    if (/^RIFF[\s\S]{4}WEBP/.test(header)) return 'webp';
    if (/<svg[\s>]/i.test(header)) return 'svg';
    if (/^BM/.test(header)) return 'bmp';
    if (/^(II\*\x00|MM\x00\*)/.test(header)) return 'tiff';
    return /\.(png|jpe?g|gif|webp|svg|bmp|tiff?|avif)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase();
}


function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadMarkdown(result) {
    downloadBlob(new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }), result.filename);
}

async function addDocumentToZip(zip, result, { folder = '', includeFigures = true, onNotice } = {}) {
    const prefix = folder ? `${folder}/` : '';
    if (!includeFigures) { zip.file(prefix + result.filename, result.markdown); return; }
    const baseName = result.filename.replace(/\.md$/i, '').replace(/[\\/:*?"<>|#^\u0000-\u001f]/g, '_');
    zip.folder(prefix + 'figures');
    let markdown = '';
    let cursor = 0;
    let count = 0;
    let skipped = 0;
    const packaged = new Map();
    for (const ref of DocumentConverters.extractImageRefs(result.markdown)) {
        markdown += result.markdown.slice(cursor, ref.start);
        let url = ref.url;
        if (!/^(?:data:|blob:|https?:\/\/)/i.test(url)) {
            try { url = new URL(url, result.baseUrl || result.sourceName).href; } catch { /* a local relative image needs its source file */ }
        }
        let filename = packaged.get(url);
        if (!filename) {
            const blob = url.startsWith('data:') ? dataUriToBlob(url)
                : /^(?:blob:|https?:\/\/)/i.test(url) ? await fetchImageAsBlob(url) : null;
            const ext = blob ? await imageExtension(blob, url) : null;
            if (blob && ext) {
                filename = `${baseName}_figure_${++count}.${ext}`;
                zip.file(`${prefix}figures/${filename}`, await blob.arrayBuffer());
                packaged.set(url, filename);
            }
        }
        if (filename) {
            markdown += `![${ref.alt}](./${markdownPath(`figures/${filename}`)})`;
        } else {
            markdown += ref.raw;
            skipped++;
        }
        cursor = ref.start + ref.raw.length;
    }
    markdown += result.markdown.slice(cursor);
    zip.file(prefix + result.filename, markdown);
    if (skipped) onNotice?.(`${result.filename}: ${skipped} image(s) could not be included. Their original references remain in the Markdown.`);
}

async function downloadWithFigures(result, onNotice) {
    if (!window.JSZip) throw new Error('The ZIP library could not load. Reload and try again.');
    const zip = new JSZip();
    await addDocumentToZip(zip, result, { onNotice });
    const baseName = result.filename.replace(/\.md$/i, '');
    downloadBlob(await zip.generateAsync({ type: 'blob' }), `${baseName}.zip`);
}

async function saveToFolder(result) {
    if (!window.showSaveFilePicker) throw new Error('Folder saving is unavailable in this browser. Use Download MD.');
    const handle = await showSaveFilePicker({
        suggestedName: result.filename,
        types: [{ description: 'Markdown document', accept: { 'text/markdown': ['.md'] } }],
    });
    const writable = await handle.createWritable();
    try {
        await writable.write(result.markdown);
        await writable.close();
    } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
    }
}

return { downloadBlob, downloadMarkdown, downloadWithFigures, addDocumentToZip, saveToFolder };
})();
