window.DocumentConverters = (() => {
function isValidRadaUrl(url) {
    try {
        const parsed = new URL(String(url).trim());
        if (parsed.protocol !== 'https:') return false;
        if (parsed.username || parsed.password) return false;
        if (parsed.hostname.toLowerCase() !== 'zakon.rada.gov.ua') return false;
        const path = decodeURIComponent(parsed.pathname).replace(/\/+$/, '');
        return /^\/laws\/show\/[^/].+/i.test(path);
    } catch {
        return false;
    }
}

function extractLawDocNumber(inputUrl) {
    let pathname = String(inputUrl);
    try { pathname = new URL(inputUrl).pathname; } catch { /* keep the raw value */ }
    let path = pathname;
    try { path = decodeURIComponent(pathname); } catch { path = pathname; }
    const match = path.match(/\/laws\/show\/(.+)$/i);
    if (!match) return '';
    let rest = match[1].replace(/\/+$/, '');
    let previous = '';
    while (rest !== previous) {
        previous = rest;
        rest = rest.replace(/\/(?:print|card|stru|page\d*|paran\d+|ed\d{8})$/i, '');
    }
    return rest;
}

function lawFileName(docNumber) {
    const safe = docNumber ? docNumber.replace(/[\\/:*?"<>|]/g, '_') : ('law_' + Date.now());
    return safe + '.md';
}

function isBlankMarkdown(markdown) {
    return !String(markdown || '').replace(/<!--\s*page\s+\d+\s*-->/gi, '').replace(/\s/g, '');
}

const LLAMAINDEX_CLOUD_URL = 'https://cloud.eu.llamaindex.ai/';
const PICTURE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'heic', 'heif', 'avif'];

function fileExtension(file) {
    return (file && file.name ? file.name.split('.').pop() : '').toLowerCase();
}

function isPictureFile(file) {
    if (PICTURE_EXTENSIONS.includes(fileExtension(file))) return true;
    return !!(file && file.type && file.type.startsWith('image/'));
}

function emptyResultMessage(file) {
    const ext = fileExtension(file);
    if (ext === 'pdf') {
        return 'This PDF has no text layer. It looks like a scan. This converter cannot OCR it, and the LLM switch does not read PDF pages.';
    }
    if (['txt', 'md', 'csv', 'json', 'xml', 'html'].includes(ext)) {
        return 'This file has no text to convert.';
    }
    if (isPictureFile(file)) {
        return 'This picture cannot be processed here.';
    }
    return 'No text could be extracted from this file.';
}

function needsLlamaIndexLink(file, message) {
    if (isPictureFile(file)) return true;
    return fileExtension(file) === 'pdf' && /no text layer|scan|picture/i.test(message || '');
}

function fenceMarker(line) {
    const match = String(line).match(/^(\s*)(`{3,}|~{3,})/);
    return match ? match[2] : null;
}

function isListItemLine(line) {
    return /^(\s*)([-*+]|\d+[.)])\s+\S/.test(line);
}

function isParagraphSpecialLine(line) {
    if (isListItemLine(line)) return true;
    const trimmed = line.trim();
    return trimmed.startsWith('![') || trimmed.startsWith('```') || trimmed.startsWith('~~~') ||
        trimmed.startsWith('|') || trimmed.startsWith('>') ||
        trimmed.startsWith('$$') || trimmed === '\\[' || trimmed === '\\]' ||
        /^#{1,6}\s/.test(trimmed) ||
        /^[\-*_]{3,}\s*$/.test(trimmed) ||
        /^=+\s*$/.test(trimmed) ||
        /^[\u2022\u2023\u25C9\u25D8\u25E6\u25AA\u25B8\u25CF\u2713\u2714\u2611\uF0B7\uF0A7\uF075]\s/.test(trimmed);
}

function isSetextUnderline(line, previousLine) {
    if (!previousLine || previousLine.trim() === '') return false;
    return /^(=+|-+)\s*$/.test(line.trim());
}

function mapOutsideProtectedBlocks(markdown, transform) {
    const lines = String(markdown).split('\n');
    const out = [];
    let index = 0;

    if (/^---\s*$/.test(lines[0] || '')) {
        out.push(lines[0]);
        index = 1;
        while (index < lines.length && !/^---\s*$/.test(lines[index])) {
            out.push(lines[index]);
            index++;
        }
        if (index < lines.length) {
            out.push(lines[index]);
            index++;
        }
    }

    let normal = [];
    const flushNormal = () => {
        if (!normal.length) return;
        out.push(...transform(normal.join('\n')).split('\n'));
        normal = [];
    };

    let mode = null;
    let fence = '';
    for (; index < lines.length; index++) {
        const line = lines[index];
        const trimmed = line.trim();
        if (mode === 'fence') {
            out.push(line);
            const mark = fenceMarker(line);
            if (mark && mark[0] === fence[0] && mark.length >= fence.length) mode = null;
            continue;
        }
        if (mode === 'math') {
            out.push(line);
            if (trimmed === '$$') mode = null;
            continue;
        }
        if (mode === 'bracket') {
            out.push(line);
            if (trimmed === '\\]') mode = null;
            continue;
        }
        const mark = fenceMarker(line);
        if (mark) {
            flushNormal();
            mode = 'fence';
            fence = mark;
            out.push(line);
            continue;
        }
        if (trimmed === '$$') {
            flushNormal();
            mode = 'math';
            out.push(line);
            continue;
        }
        if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
            flushNormal();
            out.push(line);
            continue;
        }
        if (trimmed === '\\[') {
            flushNormal();
            mode = 'bracket';
            out.push(line);
            continue;
        }
        normal.push(line);
    }
    flushNormal();
    return out.join('\n');
}

function normalizeParagraphs(markdown) {
    const titleDash = /^[A-ZА-ЯЄҐІЇ][A-Za-zА-Яа-яєґії0-9\s«»'"""]+[-–—]\s/;
    const lines = String(markdown).split('\n');
    const result = [];
    let index = 0;
    while (index < lines.length) {
        const line = lines[index];
        const trimmed = line.trim();
        if (trimmed === '') {
            result.push(line);
            index++;
            continue;
        }
        if (isListItemLine(line)) {
            const parts = [line.trimEnd()];
            index++;
            while (index < lines.length) {
                const next = lines[index];
                if (next.trim() === '' || isParagraphSpecialLine(next)) break;
                parts.push(next.trim());
                index++;
            }
            result.push(parts.join(' '));
            continue;
        }
        if (isParagraphSpecialLine(line)) {
            result.push(line);
            index++;
            continue;
        }
        const paragraph = [];
        while (index < lines.length) {
            const next = lines[index];
            const nextTrimmed = next.trim();
            if (nextTrimmed === '' || isParagraphSpecialLine(next)) break;
            if (paragraph.length > 0 && titleDash.test(nextTrimmed)) break;
            paragraph.push(nextTrimmed);
            index++;
        }
        if (paragraph.length > 0) result.push(paragraph.join(' '));
    }
    return result.join('\n');
}

function detectSeparators(markdown) {
    const lines = String(markdown).split('\n');
    const result = [];
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        const trimmed = line.trim();
        const previous = index > 0 ? lines[index - 1] : '';
        if (isSetextUnderline(line, previous)) {
            result.push(line);
            continue;
        }
        if ((/^[—–]+\s*$/.test(trimmed) || /^-{3,}\s*$/.test(trimmed)) && trimmed.length > 0) {
            if (result.length > 0 && result[result.length - 1] !== '') result.push('');
            result.push('---');
            if (index < lines.length - 1 && lines[index + 1].trim() !== '') result.push('');
            continue;
        }
        result.push(line);
    }
    return result.join('\n');
}

function convertBullets(markdown) {
    return String(markdown).replace(/^[\u2022\u2023\u25C9\u25D8\u25E6\u25AA\u25B8\u25CF\u2713\u2714\u2611\uF0B7\uF0A7\uF075]\s/gm, '- ');
}

function formatSheetCell(cell) {
    if (!cell) return { text: '', formulaOnly: false };
    const hasValue = cell.v !== undefined && cell.v !== null && String(cell.v) !== '';
    if (!hasValue && cell.f) {
        return { text: '=' + String(cell.f).replace(/^=/, ''), formulaOnly: true };
    }
    let text = '';
    if (cell.w != null && String(cell.w) !== '') text = String(cell.w);
    else if (hasValue) text = String(cell.v);
    return {
        text: text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim(),
        formulaOnly: false
    };
}

function expandMergedCells(rows) {
    const source = Array.isArray(rows) ? rows : [];
    const grid = source.map(() => []);
    const taken = source.map(() => []);
    let overflow = false;
    source.forEach((row, rowIndex) => {
        let column = 0;
        (row || []).forEach(cell => {
            const colSpan = Math.max(1, cell.colSpan || 1);
            const rowSpan = cell.rowSpan === 0 ? source.length - rowIndex : Math.max(1, cell.rowSpan || 1);
            while (Array.from({ length: colSpan }, (_, offset) => taken[rowIndex][column + offset]).some(Boolean)) column++;
            for (let rowOffset = 0; rowOffset < rowSpan; rowOffset++) {
                for (let colOffset = 0; colOffset < colSpan; colOffset++) {
                    const y = rowIndex + rowOffset;
                    const x = column + colOffset;
                    if (y >= source.length) {
                        overflow = true;
                        continue;
                    }
                    taken[y][x] = true;
                    grid[y][x] = '';
                    if (rowOffset === 0 && colOffset === 0) grid[y][x] = cell.text || '';
                }
            }
            column += colSpan;
        });
    });
    const width = Math.max(0, ...grid.map(row => row.length));
    return { grid: grid.map(row => Array.from({ length: width }, (_, index) => row[index] || '')), overflow };
}

function extractImageRefs(markdown) {
    const refs = [];
    const definitions = new Map();
    const labelKey = label => label.trim().replace(/\s+/g, ' ').toLowerCase();
    const definitionPattern = /^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))(?:[ \t]+.*)?$/gm;
    let definition;
    while ((definition = definitionPattern.exec(markdown)) !== null) {
        definitions.set(labelKey(definition[1]), definition[2] || definition[3]);
    }
    const regex = /!\[((?:\\.|[^\]\\])*)\](?:\(\s*(<[^>]+>|(?:\\.|[^\s()\\]|\((?:\\.|[^()\\])*\))+)(?:\s+["'][^"']*["'])?\s*\)|\[([^\]]*)\])?/g;
    let match;
    while ((match = regex.exec(markdown)) !== null) {
        let url = match[2] || definitions.get(labelKey(match[3] || match[1]));
        if (!url) continue;
        url = url.trim();
        if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
        url = url.replace(/\\([\\()[\] ])/g, '$1');
        refs.push({ alt: match[1], url, start: match.index, raw: match[0] });
    }
    const htmlImages = /<img\b[^>]*>/gi;
    while ((match = htmlImages.exec(markdown)) !== null) {
        const attributes = {};
        for (const attribute of match[0].matchAll(/\b(src|alt)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
            attributes[attribute[1].toLowerCase()] = (attribute[2] ?? attribute[3] ?? attribute[4]).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        }
        if (attributes.src) refs.push({ alt: (attributes.alt || '').replace(/[\[\]\\]/g, '\\$&'), url: attributes.src, start: match.index, raw: match[0] });
    }
    refs.sort((a, b) => a.start - b.start || b.raw.length - a.raw.length);
    return refs.filter((ref, index) => !index || ref.start >= refs[index - 1].start + refs[index - 1].raw.length);
}

function isPdfPasswordError(err) {
    if (!err) return false;
    if (err.name === 'PasswordException') return true;
    return /no password given|incorrect password/i.test(err.message || '');
}

const PDFJS_WORKER_URLS = [
    'pdf.worker.min.js',
    '/md_conv/pdf.worker.min.js',
    '/md_conv/pro/pdf.worker.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js',
    'https://unpkg.com/pdfjs-dist@3.4.120/build/pdf.worker.min.js',
];


const CONVERSION_TIMEOUT_MS = 120000;

function operationSignal(signal) {
    const deadline = AbortSignal.timeout(CONVERSION_TIMEOUT_MS);
    return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

function abortableDelay(ms, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const finish = () => { signal?.removeEventListener('abort', abort); resolve(); };
        const timer = setTimeout(finish, ms);
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        signal?.addEventListener('abort', abort, { once: true });
    });
}

async function conversionFetch(url, options) {
    try {
        return await fetch(url, options);
    } catch (error) {
        if (options.signal?.reason?.name === 'TimeoutError') {
            throw new Error('Processing took too long. Try again or use a smaller document.');
        }
        throw error;
    }
}
function createTurndownService(options = {}) {
    if (!window.TurndownService) return null;
    const service = new TurndownService({
        headingStyle: 'atx',
        hr: '---',
        bulletListMarker: '-',
        codeBlockStyle: 'fenced'
    });

    service.addRule('embedded-images', {
        filter: 'img',
        replacement: (_content, node) => {
            if (options.includeFigures === false) return '';
            const source = node.getAttribute('src') || node.getAttribute('data-src');
            if (!source) return '';
            const alt = (node.getAttribute('alt') || '').replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\s+/g, ' ');
            return `![${alt}](${source.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
        },
    });

    // Register Table Conversion Rule
    service.addRule('table-conversion', {
        filter: 'table',
        replacement: function (content, node) {
            const enableTableAnalysis = options.tableAnalysis ?? true;

            if (!enableTableAnalysis) {
                // Classical approach: extract text content
                return '\n\n' + node.textContent.trim().replace(/\s+/g, ' ') + '\n\n';
            }

            const htmlRows = Array.from(node.rows || []);
            if (!htmlRows.length) return '';
            const expanded = expandMergedCells(htmlRows.map((row, rowIndex) => Array.from(row.cells).map(cell => {
                let cellText = '';
                try {
                    cellText = service.turndown(cell.innerHTML).trim();
                } catch {
                    cellText = (cell.textContent || '').trim();
                }
                return {
                    text: cellText.replace(/(?:\r?\n)+/g, '<br>').replace(/\|/g, '\\|'),
                    colSpan: cell.colSpan || 1,
                    rowSpan: cell.rowSpan === 0 ? htmlRows.length - rowIndex : cell.rowSpan
                };
            })));
            if (expanded.overflow) {
                options.onWarning?.('Some merged cells extend beyond the table. Check the Markdown output.');
            }
            if (!expanded.grid.length || !expanded.grid[0].length) return '';
            let markdownTable = '\n\n';
            expanded.grid.forEach((row, index) => {
                markdownTable += '| ' + row.join(' | ') + ' |\n';
                if (index === 0) {
                    markdownTable += '| ' + row.map(() => '---').join(' | ') + ' |\n';
                }
            });
            return markdownTable + '\n';
        }
    });
    return service;
}
// --- File Readers ---

const readFileAsText = file => file.text();
const readFileAsArrayBuffer = file => file.arrayBuffer();

// --- Client-Side Parser Implementations ---

// 1. Excel to Markdown table
function convertWorksheetToMarkdownTable(worksheet, warnings) {
    if (!worksheet || !worksheet['!ref']) return "";
    const range = XLSX.utils.decode_range(worksheet['!ref']);
    const lines = [];
    for (let row = range.s.r; row <= range.e.r; row++) {
        const cells = [];
        for (let col = range.s.c; col <= range.e.c; col++) {
            const address = XLSX.utils.encode_cell({ r: row, c: col });
            const shown = formatSheetCell(worksheet[address]);
            if (shown.formulaOnly) warnings.push(address);
            cells.push(shown.text);
        }
        if (row === range.s.r) {
            const headers = cells.map((cell, index) => cell || `Col ${index + 1}`);
            lines.push('| ' + headers.join(' | ') + ' |');
            lines.push('| ' + headers.map(() => '---').join(' | ') + ' |');
        } else {
            lines.push('| ' + cells.join(' | ') + ' |');
        }
    }
    return lines.join('\n');
}

function reportFormulaWarnings(warnings, options) {
    if (!warnings.length) return;
    const noun = warnings.length === 1 ? 'formula' : 'formulas';
    options.onWarning?.(`${warnings.length} ${noun} had no cached value and were saved as formulas.`);
}

function convertXlsx(arrayBuffer, options = {}) {
    if (!window.XLSX) throw new Error("Excel parser library (SheetJS) is not loaded.");
    const workbook = XLSX.read(arrayBuffer, {
        type: "array",
        cellDates: false,
        cellFormula: true,
        cellText: true
    });
    const warnings = [];
    let markdown = "";

    workbook.SheetNames.forEach(sheetName => {
        const worksheet = workbook.Sheets[sheetName];
        markdown += `## Sheet: ${sheetName}\n\n`;
        markdown += convertWorksheetToMarkdownTable(worksheet, warnings);
        markdown += "\n\n";
    });
    reportFormulaWarnings(warnings, options);
    return markdown.trim();
}

// 2. CSV to Markdown table
function convertCsvText(text, options = {}) {
    if (!window.XLSX) throw new Error("Excel/CSV parser library (SheetJS) is not loaded.");
    const workbook = XLSX.read(text, { type: "string", cellText: true });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const warnings = [];
    const markdown = convertWorksheetToMarkdownTable(worksheet, warnings);
    reportFormulaWarnings(warnings, options);
    return markdown;
}

// 3. XML text wrapping
function convertXmlText(text) {
    return "```xml\n" + text + "\n```";
}

// 4. JSON formatting
function convertJsonText(text) {
    try {
        const parsed = JSON.parse(text);
        return "```json\n" + JSON.stringify(parsed, null, 2) + "\n```";
    } catch (e) {
        return "```json\n" + text + "\n```";
    }
}

// 5. PowerPoint (.pptx) Parsing
function parseXmlTextNodes(xmlString) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlString, "application/xml");
    const result = [];

    // Group texts by paragraph <a:p> to keep layout lines intact
    const paragraphs = xmlDoc.getElementsByTagName("a:p");
    for (let i = 0; i < paragraphs.length; i++) {
        const p = paragraphs[i];
        const tElements = p.getElementsByTagName("a:t");
        let pText = "";
        for (let j = 0; j < tElements.length; j++) {
            pText += tElements[j].textContent;
        }
        pText = pText.trim();
        if (pText) {
            result.push(pText);
        }
    }

    if (result.length === 0) {
        // Fallback to plain non-namespace text elements
        const allTs = xmlDoc.getElementsByTagName("t");
        for (let i = 0; i < allTs.length; i++) {
            const text = allTs[i].textContent.trim();
            if (text) result.push(text);
        }
    }

    return result;
}

async function convertPptx(arrayBuffer, options = {}) {
    if (!window.JSZip) throw new Error("ZIP decompression library (JSZip) is not loaded.");
    const zip = await JSZip.loadAsync(arrayBuffer);

    const slideFiles = [];
    zip.forEach((relativePath) => {
        if (relativePath.startsWith("ppt/slides/slide") && relativePath.endsWith(".xml")) {
            slideFiles.push(relativePath);
        }
    });

    if (slideFiles.length === 0) {
        throw new Error("No slide files found in PowerPoint archive.");
    }

    // Sort slides numerically
    slideFiles.sort((a, b) => {
        const numA = parseInt(a.replace(/[^0-9]/g, '')) || 0;
        const numB = parseInt(b.replace(/[^0-9]/g, '')) || 0;
        return numA - numB;
    });

    let markdown = "# Presentation\n\n";

    for (let i = 0; i < slideFiles.length; i++) {
        const slidePath = slideFiles[i];
        const slideXmlText = await zip.file(slidePath).async("string");
        const slideTexts = parseXmlTextNodes(slideXmlText);

        markdown += `## Slide ${i + 1}\n\n`;
        if (slideTexts.length > 0) {
            markdown += slideTexts.join("\n\n") + "\n\n";
        } else {
            markdown += "*[Empty Slide]*\n\n";
        }
        if (options.includeFigures !== false) {
            const relsPath = slidePath.replace(/([^/]+)$/, '_rels/$1.rels');
            const rels = zip.file(relsPath);
            if (rels) {
                const xml = new DOMParser().parseFromString(slideXmlText, 'application/xml');
                const relationships = new DOMParser().parseFromString(await rels.async('string'), 'application/xml');
                const targets = new Map(Array.from(relationships.getElementsByTagName('Relationship')).map(rel => [rel.getAttribute('Id'), rel]));
                for (const [imageIndex, blip] of Array.from(xml.getElementsByTagNameNS('*', 'blip')).entries()) {
                    const rel = targets.get(blip.getAttribute('r:embed'));
                    if (!rel || rel.getAttribute('TargetMode') === 'External') continue;
                    const target = new URL(rel.getAttribute('Target'), `https://presentation.local/${slidePath}`).pathname.slice(1);
                    const image = zip.file(target);
                    if (!image) continue;
                    const extension = target.split('.').pop().toLowerCase();
                    const mime = { jpg: 'jpeg', svg: 'svg+xml', tif: 'tiff' }[extension] || extension;
                    markdown += `![Slide ${i + 1}, image ${imageIndex + 1}](data:image/${mime};base64,${await image.async('base64')})\n\n`;
                }
            }
        }
        markdown += "---\n\n";
    }

    // Remove trailing slide separator
    if (markdown.endsWith("---\n\n")) {
        markdown = markdown.substring(0, markdown.length - 5);
    }

    return markdown.trim();
}

// =====================================================================
// 6. PDF Text Extraction & Table Analysis — Complete Rewrite
// =====================================================================

/**
 * Estimate the rendered width of a PDF.js text item.
 * Falls back to character-count heuristic when item.width is missing.
 */
function estimateItemWidth(item) {
    if (item.width && item.width > 0) return item.width;
    const fontSize = Math.abs(item.transform[0]) || 10;
    return item.str.length * fontSize * 0.52;
}

/**
 * Cluster raw PDF.js text items into visual "lines" by Y coordinate.
 * Uses tolerance-based clustering instead of rounding, so items at
 * y=497 and y=503 end up on the same line (tolerance ≈ half font-size).
 */
function clusterItemsByY(items) {
    if (items.length === 0) return [];

    // Estimate a good tolerance from the average font size
    const fontSizes = items.map(it => Math.abs(it.transform[0]) || 10);
    const avgFont = fontSizes.reduce((a, b) => a + b, 0) / fontSizes.length;
    const tolerance = Math.max(avgFont * 0.45, 4);

    // Sort top-to-bottom (PDF Y grows upward, so higher Y = higher on page)
    const sorted = [...items].sort((a, b) => b.transform[5] - a.transform[5]);

    const clusters = [];
    let cluster = [sorted[0]];
    let clusterRefY = sorted[0].transform[5];

    for (let i = 1; i < sorted.length; i++) {
        const y = sorted[i].transform[5];
        if (Math.abs(y - clusterRefY) <= tolerance) {
            cluster.push(sorted[i]);
        } else {
            clusters.push(cluster);
            cluster = [sorted[i]];
            clusterRefY = y;
        }
    }
    clusters.push(cluster);
    return clusters;   // already ordered top-to-bottom
}

/**
 * Split a single visual line (array of PDF.js items, already sorted by X)
 * into "cells" using an *adaptive* gap threshold.
 *
 * The threshold is max(fontSize × 1.5, 15px). Normal word spacing in PDF
 * is 0.25–0.35 em, so 1.5 em reliably separates words from column gaps.
 */
function splitLineIntoCells(lineItems) {
    if (lineItems.length === 0) return [];

    // Sort by X just in case
    lineItems.sort((a, b) => a.transform[4] - b.transform[4]);

    // Build enriched item list with estimated widths
    const enriched = lineItems.map(item => ({
        str:  item.str,
        x:    item.transform[4],
        endX: item.transform[4] + estimateItemWidth(item),
        fontSize: Math.abs(item.transform[0]) || 10
    }));

    // Compute adaptive threshold from average font size on this line
    const avgFont = enriched.reduce((s, e) => s + e.fontSize, 0) / enriched.length;
    const threshold = Math.max(avgFont * 1.5, 15);

    // Walk items; split into a new cell whenever gap exceeds threshold
    const cells = [];
    let parts = [enriched[0]];

    for (let i = 1; i < enriched.length; i++) {
        const gap = enriched[i].x - enriched[i - 1].endX;
        if (gap >= threshold) {
            cells.push(partsToCell(parts));
            parts = [enriched[i]];
        } else {
            parts.push(enriched[i]);
        }
    }
    cells.push(partsToCell(parts));
    return cells;
}

/** Merge an array of enriched items into one cell object. */
function partsToCell(parts) {
    let text = parts[0].str;
    for (let i = 1; i < parts.length; i++) {
        const gap = parts[i].x - parts[i - 1].endX;
        text += (gap > 1 ? ' ' : '') + parts[i].str;
    }
    return {
        text:   text.trim(),
        startX: parts[0].x,
        endX:   parts[parts.length - 1].endX
    };
}

// ----- Table region detection helpers -----

/**
 * Try to match an array of cells to existing column definitions.
 * Returns an array of {text, startX, endX, colIdx} or null if no fit.
 *
 * Uses a two-pass strategy:
 *   1. Best-overlap match (positive overlap with a column range).
 *   2. Nearest-center fallback if overlap is zero (within tolerance).
 */
function matchCellsToColumns(cells, columns) {
    if (cells.length === 0) return null;
    if (cells.length > columns.length + 1) return null;

    const used = new Set();
    const mapping = [];

    for (const cell of cells) {
        const cellCenter = (cell.startX + cell.endX) / 2;
        let bestCol = -1;
        let bestScore = -Infinity;

        for (let c = 0; c < columns.length; c++) {
            if (used.has(c)) continue;
            const col = columns[c];
            const colCenter = (col.minX + col.maxX) / 2;
            const overlap = Math.max(0,
                Math.min(cell.endX, col.maxX) - Math.max(cell.startX, col.minX));
            const centerDist = Math.abs(cellCenter - colCenter);
            const colSpan = col.maxX - col.minX || 1;

            // Score: prefer overlap; penalise distance
            const score = overlap > 0
                ? overlap - centerDist * 0.3
                : -centerDist;

            // Reject if center is wildly far from column
            if (centerDist > colSpan * 3 + 60) continue;

            if (score > bestScore) {
                bestScore = score;
                bestCol = c;
            }
        }

        if (bestCol === -1) return null;
        used.add(bestCol);
        mapping.push({ text: cell.text, startX: cell.startX, endX: cell.endX, colIdx: bestCol });
    }
    return mapping;
}

// ----- Markdown table formatter -----

function formatMarkdownTable(rows, colCount) {
    if (rows.length === 0) return "";
    let md = "";

    for (let i = 0; i < rows.length; i++) {
        const cells = Array.from({ length: colCount }, (_, c) => {
            const v = rows[i][c];
            return v !== undefined
                ? v.replace(/\r?\n/g, '<br>').replace(/\|/g, '\\|')
                : "";
        });
        md += "| " + cells.join(" | ") + " |\n";
        if (i === 0) {
            md += "| " + Array.from({ length: colCount }, () => "---").join(" | ") + " |\n";
        }
    }
    return md;
}

// ----- Page artifact / header / footer removal helpers -----

const UNICODE_BULLET_RE = /^\s*[\u2022\u2023\u25C9\u25D8\u25E6\u25AA\u25B8\u25CF\u2713\u2714\u2611\uF0B7\uF0A7\uF075]/;
const PAGE_NUMBER_RE = /^\s*[-—–_\/]?(\s*\d+\s*[-—–_\/]?\s*\d+|\s*\d+\s*)[-—–_\/]?\s*$/;

function isLikelyPageNumber(text) {
    const t = text.trim();
    return t.length <= 10 && PAGE_NUMBER_RE.test(t) && /\d/.test(t);
}

function isHeaderFooterLine(text) {
    const t = text.trim().toLowerCase();
    if (t.length === 0) return false;
    // Very short page numbers / roman numerals
    if (t.length <= 3 && /^\d+$/.test(t)) return true;
    if (t.length <= 10 && isLikelyPageNumber(t)) return true;
    // Common footer patterns: "Page 1 of 5", "page 16-15", "1 of 5", etc.
    if (/^page\s*\d+(?:\s*(?:of|\/|[-—–_])\s*\d+)?[ .]*$/i.test(t)) return true;
    if (/^\d+\s+of\s+\d+[ .]*$/i.test(t)) return true;
    if (/\b\d+\s*[-—–_]\s*\d+\b/.test(t) && t.length <= 20) return true;
    return false;
}

function isFooterText(text) {
    const t = text.trim();
    if (t.length === 0) return false;
    // Page numbers and page ranges
    if (isHeaderFooterLine(t)) return true;
    // Common footer signatures: "Page X of Y", "Version X.Y | ... | Generated ...", "Confidential"
    if (/^page\s*\d+(?:\s+of\s*\d+)?[ .]*$/i.test(t)) return true;
    if (/\bconfidential\b|\bproprietary\b|\bdraft\b/i.test(t)) return true;
    // Version + date footer: e.g., "Version 3.8 | June 2026" or "v1.0 | 2020"
    if (/\bversion\s*\d+(\.\d+)?\b/i.test(t) && /\d{4}/.test(t)) return true;
    if (/\bv\d+(\.\d+)+\b/i.test(t) && /\d{4}/.test(t)) return true;
    // zakon.rada.gov.ua print page footer: URL + page number, or timestamp + page number
    if (/zakon\.rada\.gov\.ua.*\/print/i.test(t) && /\b\d+\s*\/\s*\d+\b/.test(t)) return true;
    if (t.length < 200 && /\d{2}\.\d{2}\.\d{2},\s*\d{2}:\d{2}/.test(t) && /\b\d+\s*\/\s*\d+\b/.test(t)) return true;
    return false;
}

function isHeaderText(text) {
    const t = text.trim().toLowerCase();
    if (t.length === 0) return false;
    // Repeated short title headers like "BIOHUB POLYHEDRON — VERSION 3.8"
    if (/\bversion\s*\d+(\.\d+)?\b/i.test(t) && t.length < 80) return true;
    // zakon.rada.gov.ua print page header: timestamp + page number (short, e.g. "22.08.25, 06:44 ... 9/65")
    if (t.length < 150 && /\d{2}\.\d{2}\.\d{2},\s*\d{2}:\d{2}/.test(t) && /\b\d+\s*\/\s*\d+\b/.test(t)) return true;
    // zakon.rada.gov.ua print page header: timestamp + law title/doc info "(Текст для друку)"
    if (t.length < 200 && /\d{2}\.\d{2}\.\d{2},\s*\d{2}:\d{2}/.test(t) && /\(текст для друку\)/.test(t)) return true;
    return false;
}

function clusterText(cluster) {
    return cluster.map(it => it.str).join(' ').trim();
}

function removeFooterAndHeaderClusters(clusters) {
    if (clusters.length === 0) return clusters;
    let result = [...clusters];

    // Remove bottom footer cluster(s)
    while (result.length > 0) {
        const lastText = clusterText(result[result.length - 1]);
        if (isFooterText(lastText)) {
            result.pop();
        } else {
            break;
        }
    }

    // Remove top header cluster(s)
    while (result.length > 0) {
        const firstText = clusterText(result[0]);
        if (isHeaderText(firstText)) {
            result.shift();
        } else {
            break;
        }
    }

    return result;
}

function removePageArtifacts(pageText) {
    const lines = pageText.split('\n');
    if (lines.length === 0) return pageText;

    // Remove trailing empty lines
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();

    // Remove last line if it looks like a page number
    const lastLine = lines[lines.length - 1] || '';
    if (isHeaderFooterLine(lastLine)) {
        lines.pop();
    }

    // Remove first line if it looks like a repeated header (single number or very short repeated title)
    const firstLine = lines[0] || '';
    if (isHeaderFooterLine(firstLine)) {
        lines.shift();
    }

    return lines.join('\n').trim();
}

// ----- Open a PDF, trying each worker until one loads the file -----
async function loadPdfDocument(arrayBuffer, conversionOptions = {}) {
    const password = conversionOptions.password || '';
    let lastError = null;
    for (const url of PDFJS_WORKER_URLS) {
        conversionOptions.signal?.throwIfAborted();
        pdfjsLib.GlobalWorkerOptions.workerSrc = url;
        const data = new Uint8Array(arrayBuffer.slice(0));
        const options = { data };
        if (password) options.password = password;
        const loadingTask = pdfjsLib.getDocument(options);
        const abort = () => { loadingTask.destroy().catch(() => {}); };
        conversionOptions.signal?.addEventListener('abort', abort, { once: true });
        try {
            return await loadingTask.promise;
        } catch (err) {
            conversionOptions.signal?.throwIfAborted();
            lastError = err;
            try { await loadingTask.destroy(); } catch (_) {}
            if (isPdfPasswordError(err)) {
                const incorrect = err.code === 2 || (password && err.code !== 1);
                const error = new Error(incorrect
                    ? 'The PDF password was not accepted. Enter the correct password and try again.'
                    : 'This PDF is password protected. Enter its password and try again.');
                error.name = 'PasswordException';
                throw error;
            }
        } finally {
            conversionOptions.signal?.removeEventListener('abort', abort);
        }
    }
    const reason = lastError && lastError.message ? lastError.message : 'unknown error';
    throw new Error("PDF.js worker could not be loaded. Keep pdf.worker.min.js next to index.html. " + reason);
}

// ----- Main PDF converter -----

async function convertPdf(arrayBuffer, onProgress, options = {}) {
    if (!window.pdfjsLib) throw new Error("PDF parser library (PDF.js) is not loaded. Please check your internet connection and reload.");

    const pdf = await loadPdfDocument(arrayBuffer, options);
    const abort = () => { pdf.destroy().catch(() => {}); };
    options.signal?.addEventListener('abort', abort, { once: true });
    try {
        return await extractPdfMarkdown(pdf, onProgress, options);
    } finally {
        options.signal?.removeEventListener('abort', abort);
        await pdf.destroy();
    }
}

async function extractPdfPageFigures(page, textItems, options) {
    if (options.includeFigures === false) return [];
    const operators = await page.getOperatorList();
    const ops = pdfjsLib.OPS;
    const stack = [];
    let matrix = new DOMMatrix();
    const bounds = [];
    let wholePage = false;
    const addImage = transform => {
        const points = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(transform));
        bounds.push([Math.min(...points.map(p => p.x)), Math.min(...points.map(p => p.y)),
            Math.max(...points.map(p => p.x)), Math.max(...points.map(p => p.y))]);
    };
    for (let index = 0; index < operators.fnArray.length; index++) {
        const op = operators.fnArray[index];
        const args = operators.argsArray[index];
        if (op === ops.save || op === ops.paintFormXObjectBegin || op === ops.beginGroup) {
            stack.push(matrix);
            const transform = op === ops.paintFormXObjectBegin ? args[0] : op === ops.beginGroup ? args[0].matrix : null;
            if (transform) matrix = matrix.multiply(new DOMMatrix(transform));
        } else if (op === ops.restore || op === ops.paintFormXObjectEnd || op === ops.endGroup) {
            matrix = stack.pop() || new DOMMatrix();
        } else if (op === ops.transform) matrix = matrix.multiply(new DOMMatrix(args));
        else if ([ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageMaskXObject].includes(op)) addImage(matrix);
        else if (op === ops.paintImageXObjectRepeat) {
            for (let i = 0; i < args[3].length; i += 2) addImage(matrix.multiply(new DOMMatrix([args[1], 0, 0, args[2], args[3][i], args[3][i + 1]])));
        } else if (op === ops.paintInlineImageXObjectGroup) {
            args[1].forEach(entry => addImage(matrix.multiply(new DOMMatrix(entry.transform))));
        } else if (op === ops.paintImageMaskXObjectGroup || op === ops.paintImageMaskXObjectRepeat) {
            wholePage = true;
        }
    }
    // Vector diagrams have no bitmap object. Preserve their page when a figure caption identifies one.
    if (!bounds.length && textItems.some(item => /^(?:fig(?:ure)?\.?|рис(?:унок|\.)?|малюнок)\s*\d/i.test(item.str.trim()))
        && operators.fnArray.includes(ops.constructPath)) wholePage = true;
    if (!bounds.length && !wholePage) return [];
    options.signal?.throwIfAborted();
    const size = page.getViewport({ scale: 1 });
    const scale = Math.min(2, Math.sqrt(12000000 / (size.width * size.height)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const render = page.render({ canvasContext: canvas.getContext('2d'), viewport });
    const abort = () => render.cancel();
    options.signal?.addEventListener('abort', abort, { once: true });
    try {
        await render.promise;
        const boxes = wholePage ? [[0, 0, canvas.width, canvas.height]] : bounds.map(rect => {
            const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(rect);
            return [Math.max(0, Math.floor(Math.min(x1, x2))), Math.max(0, Math.floor(Math.min(y1, y2))),
                Math.min(canvas.width, Math.ceil(Math.max(x1, x2))), Math.min(canvas.height, Math.ceil(Math.max(y1, y2)))];
        }).filter(([x1, y1, x2, y2]) => x2 > x1 && y2 > y1);
        // Merge overlapping or tiled image objects into one visible illustration.
        for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
                const a = boxes[i], b = boxes[j];
                if (a[0] <= b[2] + 2 && a[2] + 2 >= b[0] && a[1] <= b[3] + 2 && a[3] + 2 >= b[1]) {
                    boxes[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
                    boxes.splice(j, 1);
                    j = i;
                }
            }
        }
        boxes.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        return boxes.map(([x1, y1, x2, y2]) => {
            const crop = document.createElement('canvas');
            crop.width = x2 - x1; crop.height = y2 - y1;
            crop.getContext('2d').drawImage(canvas, x1, y1, crop.width, crop.height, 0, 0, crop.width, crop.height);
            const data = crop.toDataURL('image/png');
            crop.width = crop.height = 0;
            return data;
        });
    } finally {
        options.signal?.removeEventListener('abort', abort);
        canvas.width = canvas.height = 0;
    }
}

async function extractPdfMarkdown(pdf, onProgress, options = {}) {
    let markdown = "";
    let textOnly = '';
    let hasText = false;

    const enableTableAnalysis = options.tableAnalysis ?? true;
    const removeArtifacts = options.removeArtifacts ?? true;
    const keepSep = options.keepPageSeparators ?? false;

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        options.signal?.throwIfAborted();
        if (onProgress) onProgress(pageNum, pdf.numPages);
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        // Filter out empty / whitespace-only items
        const items = textContent.items.filter(it => it.str && it.str.trim());
        hasText ||= items.length > 0;
        const figures = await extractPdfPageFigures(page, items, options);
        const appendPage = text => {
            const block = (keepSep ? `<!-- page ${pageNum} -->\n\n` : '') + text.trim() + '\n\n';
            textOnly += block;
            markdown += block + figures.map((data, index) => `![Figure ${index + 1}, page ${pageNum}](${data})`).join('\n\n') + '\n\n';
        };

        // --- Group items into visual lines ---
        let lineClusters = clusterItemsByY(items);

        // Remove header/footer clusters before further processing
        if (removeArtifacts) {
            lineClusters = removeFooterAndHeaderClusters(lineClusters);
        }

        if (!enableTableAnalysis) {
            // Simple extraction — no table logic
            let pageText = "";
            lineClusters.forEach(cluster => {
                cluster.sort((a, b) => a.transform[4] - b.transform[4]);
                pageText += cluster.map(it => it.str).join(" ") + "\n";
            });
            appendPage(pageText);
            continue;
        }

        // --- Compute average font size for paragraph-gap detection ---
        const fontSizes = items.map(it => Math.abs(it.transform[0]) || 10);
        const avgFontSize = fontSizes.length
            ? fontSizes.reduce((a, b) => a + b, 0) / fontSizes.length
            : 10;
        const paragraphGapThreshold = avgFontSize * 1.8;

        // Returns true when there is a paragraph break between parsedLines[i-1] and i
        function hasParagraphGap(i) {
            if (i <= 0 || i >= lineClusters.length) return false;
            const prev = lineClusters[i - 1];
            const curr = lineClusters[i];
            if (!prev.length || !curr.length) return false;
            const gap = prev[prev.length - 1].transform[5] - curr[0].transform[5];
            return gap > paragraphGapThreshold;
        }

        // --- Split each line into cells ---
        const parsedLines = lineClusters.map(cluster => splitLineIntoCells(cluster));

        // --- Detect table regions and format page ---
        let pageText = "";
        let idx = 0;

        while (idx < parsedLines.length) {
            const line = parsedLines[idx];

            if (line.length < 2) {
                // Definitely not a table row
                if (hasParagraphGap(idx)) pageText += '\n';
                pageText += line.map(c => c.text).join(" ") + "\n";
                idx++;
                continue;
            }

            // Potential table header — try to extend downward
            const colCount = line.length;
            const columns = line.map(c => ({
                minX: c.startX - 15,
                maxX: c.endX + 15
            }));
            const tableRows = [line.map(c => c.text)];
            let end = idx + 1;

            while (end < parsedLines.length) {
                const nextLine = parsedLines[end];
                // Stop at paragraph breaks — a real table never spans paragraphs
                if (hasParagraphGap(end)) break;

                const mapping = matchCellsToColumns(nextLine, columns);

                if (mapping === null) break;     // doesn't fit

                const populatedCols = mapping.map(m => m.colIdx);
                const hasFirstCol = populatedCols.includes(0);
                const lastRow = tableRows[tableRows.length - 1];
                const lastRowPopulatedCount = lastRow.filter(c => c && c.trim()).length;

                // Single-cell lines that fall into column 0 are usually paragraph
                // continuations, especially when the previous row was already a
                // single-column paragraph. Merge them instead of creating a new row.
                const isSingleCellContinuation =
                    mapping.length === 1 && populatedCols[0] === 0 && lastRowPopulatedCount <= 1;

                if (hasFirstCol && !isSingleCellContinuation) {
                    // New table row
                    const newRow = Array(colCount).fill("");
                    mapping.forEach(({ text, colIdx }) => { newRow[colIdx] = text; });
                    tableRows.push(newRow);
                } else {
                    // Continuation — merge into previous row
                    mapping.forEach(({ text, colIdx }) => {
                        if (lastRow[colIdx]) {
                            lastRow[colIdx] += " " + text;
                        } else {
                            lastRow[colIdx] = text;
                        }
                    });
                }

                // Widen column bounds so future lines still match
                mapping.forEach(({ startX, endX, colIdx }) => {
                    columns[colIdx].minX = Math.min(columns[colIdx].minX, startX - 5);
                    columns[colIdx].maxX = Math.max(columns[colIdx].maxX, endX + 5);
                });

                end++;
            }

            // Validate: a real table needs at least 2 rows, a body row with
            // 2+ populated columns, and no bullet points in the first column.
            const bodyRows = tableRows.slice(1);
            const hasMultiColumnBody = bodyRows.some(
                row => row.filter(c => c && c.trim()).length >= 2
            );
            const hasBulletInFirstColumn = bodyRows.some(
                row => row[0] && UNICODE_BULLET_RE.test(row[0])
            );
            const isRealTable = tableRows.length >= 2 && hasMultiColumnBody && !hasBulletInFirstColumn;

            if (hasParagraphGap(idx)) pageText += '\n';

            if (isRealTable) {
                pageText += formatMarkdownTable(tableRows, colCount) + "\n";
            } else {
                // Not a table — output ALL collected lines as plain text
                for (let ri = idx; ri < end; ri++) {
                    if (ri > idx && hasParagraphGap(ri)) pageText += '\n';
                    pageText += parsedLines[ri].map(c => c.text).join(" ") + "\n";
                }
            }

            idx = end;
        }

        // Remove headers/footers if the option is enabled
        if (removeArtifacts) {
            pageText = removePageArtifacts(pageText);
        }

        appendPage(pageText);
    }

    return (hasText ? markdown : textOnly).trim();
}

// 7. OpenAI-based Image Description
async function convertImageViaLLM(file, options) {
    const apiKey = options.llm.apiKey.trim();
    const model = options.llm.model.trim() || "gpt-4o";
    const customPrompt = options.llm.prompt.trim() || "Describe this image in detail. Focus on text, tables, and visual layout, formatting the description in clear Markdown.";

    if (!apiKey) throw new Error("OpenAI API Key is required to describe images.");

    const visionModels = ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-4-vision', 'gpt-4.5', 'o1', 'o3'];
    if (!visionModels.some(m => model.includes(m))) {
        throw new Error(`Model "${model}" may not support image inputs. Please use a vision-capable OpenAI model such as gpt-4o, gpt-4o-mini, gpt-4-turbo, gpt-4.5-preview, o1, or o3.`);
    }

    // Read file as base64
    const base64Data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const base64 = reader.result.split(',')[1];
            resolve(base64);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });

    const response = await conversionFetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        signal: options.signal,
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: model,
            messages: [
                {
                    role: "user",
                    content: [
                        {
                            type: "text",
                            text: customPrompt
                        },
                        {
                            type: "image_url",
                            image_url: {
                                url: `data:${file.type};base64,${base64Data}`
                            }
                        }
                    ]
                }
            ],
            max_tokens: 2048
        })
    });

    if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `OpenAI API returned HTTP ${response.status}`);
    }

    const data = await response.json();
    const description = data.choices[0].message.content;
    return options.includeFigures === false ? description : `![Original image](data:${file.type};base64,${base64Data})\n\n${description}`;
}

// 8. OpenAI-based Audio Transcription
async function convertAudioViaLLM(file, options) {
    const apiKey = options.llm.apiKey.trim();
    if (!apiKey) throw new Error("OpenAI API Key is required to transcribe audio.");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("model", "whisper-1");
    formData.append("response_format", "text");

    const response = await conversionFetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        signal: options.signal,
        headers: {
            "Authorization": `Bearer ${apiKey}`
        },
        body: formData
    });

    if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `Whisper API returned HTTP ${response.status}`);
    }

    const text = await response.text();
    return text.trim();
}

// 9. Azure Document Intelligence Integration (Direct REST + Polling)
async function convertViaAzureDocIntel(file, options) {
    const endpoint = options.azureDocIntel.endpoint.trim().replace(/\/$/, "");
    const apiKey = options.azureDocIntel.apiKey.trim();

    if (!endpoint || !apiKey) {
        throw new Error("Azure Document Intelligence Endpoint and API Key are required.");
    }

    const arrayBuffer = await readFileAsArrayBuffer(file);
    const apiVersion = "2024-11-30";
    const modelId = "prebuilt-layout";

    const analyzeUrl = `${endpoint}/documentintelligence/documentModels/${modelId}:analyze?api-version=${apiVersion}&outputContentFormat=markdown`;

    const response = await conversionFetch(analyzeUrl, {
        method: "POST",
        signal: options.signal,
        headers: {
            "Ocp-Apim-Subscription-Key": apiKey,
            "Content-Type": "application/octet-stream"
        },
        body: arrayBuffer
    });

    if (!response.ok) {
        throw new Error(`Azure Document Intelligence analyze call failed: HTTP ${response.status}`);
    }

    const operationUrl = response.headers.get("Operation-Location");
    if (!operationUrl) {
        throw new Error("Azure Document Intelligence response did not contain Operation-Location header.");
    }

    let status = "running";
    let resultData = null;

    while (status === "running" || status === "notStarted") {
        await abortableDelay(2500, options.signal);

        const pollResponse = await conversionFetch(operationUrl, {
            signal: options.signal,
            headers: {
                "Ocp-Apim-Subscription-Key": apiKey
            }
        });

        if (!pollResponse.ok) {
            throw new Error(`Azure Document Intelligence polling failed: HTTP ${pollResponse.status}`);
        }

        resultData = await pollResponse.json();
        status = resultData.status;

        if (status === "failed") {
            throw new Error(`Azure Document Intelligence operation failed: ${resultData.error?.message || "unknown error"}`);
        }
    }

    return resultData.analyzeResult?.content || "";
}

// 10. Azure Content Understanding Integration (Direct REST + Polling)
async function convertViaAzureContentUnderstanding(file, options) {
    const endpoint = options.azureContentUnderstanding.endpoint.trim().replace(/\/$/, "");
    const apiKey = options.azureContentUnderstanding.apiKey.trim();
    const analyzerId = options.azureContentUnderstanding.analyzerId.trim() || "prebuilt-documentSearch";

    if (!endpoint || !apiKey) {
        throw new Error("Azure Content Understanding Endpoint and API Key are required.");
    }

    const arrayBuffer = await readFileAsArrayBuffer(file);
    const apiVersion = "2024-12-01-preview";

    const analyzeUrl = `${endpoint}/contentunderstanding/analyzers/${analyzerId}:analyze?api-version=${apiVersion}`;

    const response = await conversionFetch(analyzeUrl, {
        method: "POST",
        signal: options.signal,
        headers: {
            "Ocp-Apim-Subscription-Key": apiKey,
            "Content-Type": "application/octet-stream"
        },
        body: arrayBuffer
    });

    if (!response.ok) {
        throw new Error(`Azure Content Understanding analyze call failed: HTTP ${response.status}`);
    }

    const operationUrl = response.headers.get("Operation-Location");
    if (!operationUrl) {
        throw new Error("Azure Content Understanding response did not contain Operation-Location header.");
    }

    let status = "running";
    let resultData = null;

    while (status === "running" || status === "notStarted") {
        await abortableDelay(2500, options.signal);

        const pollResponse = await conversionFetch(operationUrl, {
            signal: options.signal,
            headers: {
                "Ocp-Apim-Subscription-Key": apiKey
            }
        });

        if (!pollResponse.ok) {
            throw new Error(`Azure Content Understanding polling failed: HTTP ${pollResponse.status}`);
        }

        resultData = await pollResponse.json();
        status = resultData.status;

        if (status === "failed") {
            throw new Error(`Azure Content Understanding operation failed: ${resultData.error?.message || "unknown error"}`);
        }
    }

    const contents = resultData.result?.contents || [];
    let markdown = "";

    if (resultData.result?.fields) {
        markdown += "---\n";
        markdown += `contentType: ${resultData.result.contentType || "document"}\n`;
        markdown += "fields:\n";
        for (const [key, value] of Object.entries(resultData.result.fields)) {
            markdown += `  ${key}: ${value.valueString || value.valueNumber || JSON.stringify(value)}\n`;
        }
        markdown += "---\n\n";
    }

    contents.forEach(content => {
        markdown += content.markdown || content.text || "";
    });

    return markdown;
}

// --- Master Conversion Dispatcher ---
async function convertDocx(file, options = {}) {
    if (!window.mammoth) throw new Error("Word document parser (Mammoth) is not loaded.");
    const service = createTurndownService(options);
    if (!service) throw new Error("HTML to Markdown library is not loaded.");
    const arrayBuffer = await readFileAsArrayBuffer(file);
    const result = await mammoth.convertToHtml({ arrayBuffer });
    return service.turndown(result.value);
}

async function convertBatchDocument(file, options = {}, onProgress) {
    options = { ...options, signal: operationSignal(options.signal) };
    options.signal.throwIfAborted();
    const ext = fileExtension(file);
    if (ext === 'docx') return convertDocx(file, options);
    if (ext === 'pdf') {
        const arrayBuffer = await readFileAsArrayBuffer(file);
        return convertPdf(arrayBuffer, onProgress, options);
    }
    throw new Error('Choose a PDF or Word (.docx) file.');
}

async function convertFile(file, options = {}, onProgress) {
    options = { ...options, signal: operationSignal(options.signal) };
    options.signal.throwIfAborted();
    // 1. Azure Content Understanding (if enabled)
    if (options.azureContentUnderstanding || options.azureDocIntel) {
        const markdown = options.azureContentUnderstanding ? await convertViaAzureContentUnderstanding(file, options)
            : await convertViaAzureDocIntel(file, options);
        if (options.includeFigures === false || extractImageRefs(markdown).length) return markdown;
        const figures = [];
        if (fileExtension(file) === 'pdf') {
            const pdf = await loadPdfDocument(await file.arrayBuffer(), options);
            try {
                for (let number = 1; number <= pdf.numPages; number++) {
                    options.signal.throwIfAborted();
                    const page = await pdf.getPage(number);
                    const text = await page.getTextContent();
                    const images = await extractPdfPageFigures(page, text.items.filter(item => item.str), options);
                    images.forEach((data, index) => figures.push(`![Figure ${index + 1}, page ${number}](${data})`));
                }
            } finally { await pdf.destroy(); }
        } else if (fileExtension(file) === 'docx') {
            const local = await convertDocx(file, options);
            figures.push(...extractImageRefs(local).map(image => image.raw));
        }
        return figures.length ? `${markdown}\n\n## Figures\n\n${figures.join('\n\n')}` : markdown;
    }

    const turndownService = createTurndownService(options);
    const ext = file.name.split('.').pop().toLowerCase();

    // 3. Local Text & Code Formats
    if (['txt', 'md', 'html', 'csv', 'json', 'xml'].includes(ext)) {
        const text = await readFileAsText(file);
        if (ext === 'html') {
            if (!turndownService) throw new Error("HTML to Markdown library is not loaded.");
            const doc = new DOMParser().parseFromString(text, 'text/html');
            const base = doc.querySelector('base[href]')?.getAttribute('href');
            if (base) doc.querySelectorAll('img[src]').forEach(image => {
                try { image.setAttribute('src', new URL(image.getAttribute('src'), base).href); } catch { /* preserve unresolved references */ }
            });
            return turndownService.turndown(doc.body.innerHTML);
        } else if (ext === 'csv') {
            return convertCsvText(text, options);
        } else if (ext === 'json') {
            return convertJsonText(text);
        } else if (ext === 'xml') {
            return convertXmlText(text);
        } else {
            return text; // txt, md
        }
    }

    // 4. Word (.docx)
    if (ext === 'docx') {
        return await convertDocx(file, options);
    }

    // 5. Excel (.xlsx, .xls)
    if (['xlsx', 'xls'].includes(ext)) {
        const arrayBuffer = await readFileAsArrayBuffer(file);
        return convertXlsx(arrayBuffer, options);
    }

    // 6. PowerPoint (.pptx)
    if (ext === 'pptx') {
        const arrayBuffer = await readFileAsArrayBuffer(file);
        return await convertPptx(arrayBuffer, options);
    }

    // 7. PDF (.pdf)
    if (ext === 'pdf') {
        const arrayBuffer = await readFileAsArrayBuffer(file);
        return await convertPdf(arrayBuffer, onProgress, options);
    }

    // 8. Images
    if (isPictureFile(file)) {
        if (options.llm) {
            return await convertImageViaLLM(file, options);
        }
        throw new Error("This picture cannot be processed here. The LLM option can describe it when an OpenAI key is set.");
    }

    // 9. Audio
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext)) {
        if (options.llm) {
            return await convertAudioViaLLM(file, options);
        } else {
            throw new Error("Audio transcription requires enabling the LLM option and providing an OpenAI API key.");
        }
    }

    throw new Error(`Unsupported file type: .${ext}`);
}

function applyPostProcessing(md, options = {}) {
    if (options.preserve) return md;
    const normalizeParas = options.normalizeParagraphs ?? true;
    const detectSep = options.detectSeparators ?? true;
    let next = mapOutsideProtectedBlocks(md, convertBullets);
    if (normalizeParas) next = mapOutsideProtectedBlocks(next, normalizeParagraphs);
    if (detectSep) next = mapOutsideProtectedBlocks(next, detectSeparators);
    return next;
}


return { convertFile, convertBatchDocument, createTurndownService, applyPostProcessing,
    isValidRadaUrl, extractLawDocNumber, lawFileName, isBlankMarkdown, fileExtension,
    emptyResultMessage, needsLlamaIndexLink, isPdfPasswordError, expandMergedCells, extractImageRefs };
})();
