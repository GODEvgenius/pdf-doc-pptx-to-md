const PDFJS_WORKER_URLS = [
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js',
    'https://unpkg.com/pdfjs-dist@3.4.120/build/pdf.worker.min.js',
    '/md_conv/pro/pdf.worker.min.js',
    '/md_conv/pdf.worker.min.js',
    'pdf.worker.min.js',
];

document.addEventListener("DOMContentLoaded", () => {

    if (window.pdfjsLib && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URLS[0];
    }

    // Configure Turndown for HTML to Markdown
    let turndownService = null;
    if (window.TurndownService) {
        turndownService = new TurndownService({
            headingStyle: 'atx',
            hr: '---',
            bulletListMarker: '-',
            codeBlockStyle: 'fenced'
        });

        // Register Table Conversion Rule
        turndownService.addRule('table-conversion', {
            filter: 'table',
            replacement: function (content, node) {
                const tableAnalysisCheckbox = document.getElementById("table-analysis");
                const enableTableAnalysis = tableAnalysisCheckbox ? tableAnalysisCheckbox.checked : true;
                
                if (!enableTableAnalysis) {
                    // Classical approach: extract text content
                    return '\n\n' + node.textContent.trim().replace(/\s+/g, ' ') + '\n\n';
                }
                
                const rows = node.rows;
                if (!rows || rows.length === 0) return '';
                
                let markdownTable = '\n\n';
                const colCount = Math.max(...Array.from(rows).map(row => row.cells.length));
                
                for (let i = 0; i < rows.length; i++) {
                    const row = rows[i];
                    const cellsText = [];
                    
                    for (let j = 0; j < colCount; j++) {
                        const cell = row.cells[j];
                        // Convert the cell content recursively and replace newlines with <br> to keep table format
                        let cellText = cell ? turndownService.turndown(cell.innerHTML).trim() : '';
                        cellText = cellText.replace(/(?:\r?\n)+/g, '<br>').replace(/\|/g, '\\|');
                        cellsText.push(cellText);
                    }
                    
                    markdownTable += '| ' + cellsText.join(' | ') + ' |\n';
                    
                    // Add header separator line after the first row
                    if (i === 0) {
                        markdownTable += '| ' + Array.from({ length: colCount }, () => '---').join(' | ') + ' |\n';
                    }
                }
                
                return markdownTable + '\n';
            }
        });
    }

    // DOM Elements
    const form = document.getElementById("convert-form");
    const dropZone = document.getElementById("drop-zone");
    const fileInput = document.getElementById("file-input");
    const fileInfo = document.getElementById("file-info");
    const fileNameSpan = document.getElementById("file-name");
    const fileSizeSpan = document.getElementById("file-size");
    const removeFileBtn = document.getElementById("remove-file-btn");
    const convertBtn = document.getElementById("convert-btn");

    // Option Toggles and Containers
    const llmEnabledCheckbox = document.getElementById("llm-enabled");
    const llmInputsContainer = document.getElementById("llm-inputs-container");
    const llmApiKey = document.getElementById("llm-api-key");

    const docintelEnabledCheckbox = document.getElementById("docintel-enabled");
    const docintelInputsContainer = document.getElementById("docintel-inputs-container");
    const docintelEndpoint = document.getElementById("docintel-endpoint");

    const cuEnabledCheckbox = document.getElementById("cu-enabled");
    const cuInputsContainer = document.getElementById("cu-inputs-container");
    const cuEndpoint = document.getElementById("cu-endpoint");
    const tableAnalysisCheckbox = document.getElementById("table-analysis");

    // Preview Pane States
    const idleState = document.getElementById("idle-state");
    const loadingState = document.getElementById("loading-state");
    const errorState = document.getElementById("error-state");
    const errorMsg = document.getElementById("error-msg");
    const tabRendered = document.getElementById("tab-rendered");
    const tabRaw = document.getElementById("tab-raw");
    
    // Preview Content
    const renderedContent = document.getElementById("rendered-content");
    const rawContent = document.getElementById("raw-content");

    // Action Buttons
    const copyBtn = document.getElementById("copy-btn");
    const downloadBtn = document.getElementById("download-btn");
    const tabBtns = document.querySelectorAll(".tab-btn");

    // Global App State
    let selectedFile = null;
    let conversionResultMarkdown = "";
    let activeTab = "rendered"; // "rendered" or "raw"

    // Configure Marked.js (marked v12 removed headerIds/mangle; use marked.use() instead)
    if (window.marked) {
        marked.use({
            gfm: true,
            breaks: true
        });
    }

    // --- File Drag & Drop Handlers ---
    
    // Highlight drop zone
    ['dragenter', 'dragover'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.classList.add('drag-over');
        }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.classList.remove('drag-over');
        }, false);
    });

    // Handle dropped files
    dropZone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files.length > 0) {
            handleFileSelect(files[0]);
        }
    }, false);

    // Click on drop zone opens file dialog
    dropZone.addEventListener('click', () => {
        fileInput.click();
    });

    // Handle clicked browse
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleFileSelect(e.target.files[0]);
        }
    });

    function handleFileSelect(file) {
        selectedFile = file;
        fileNameSpan.textContent = file.name;
        fileSizeSpan.textContent = formatBytes(file.size);
        
        dropZone.style.display = "none";
        fileInfo.style.display = "flex";
        convertBtn.disabled = false;
    }

    // Remove file handler
    removeFileBtn.addEventListener('click', () => {
        selectedFile = null;
        fileInput.value = "";
        
        fileInfo.style.display = "none";
        dropZone.style.display = "block";
        convertBtn.disabled = true;
    });

    function formatBytes(bytes, decimals = 2) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    // --- Options Input Toggles ---

    llmEnabledCheckbox.addEventListener('change', (e) => {
        if (e.target.checked) {
            llmInputsContainer.classList.remove('hidden-inputs');
            llmApiKey.required = true;
            document.getElementById("llm-section").open = true;
        } else {
            llmInputsContainer.classList.add('hidden-inputs');
            llmApiKey.required = false;
        }
    });

    docintelEnabledCheckbox.addEventListener('change', (e) => {
        if (e.target.checked) {
            docintelInputsContainer.classList.remove('hidden-inputs');
            docintelEndpoint.required = true;
            document.getElementById("docintel-section").open = true;
        } else {
            docintelInputsContainer.classList.add('hidden-inputs');
            docintelEndpoint.required = false;
        }
    });

    cuEnabledCheckbox.addEventListener('change', (e) => {
        if (e.target.checked) {
            cuInputsContainer.classList.remove('hidden-inputs');
            cuEndpoint.required = true;
            document.getElementById("cu-section").open = true;
        } else {
            cuInputsContainer.classList.add('hidden-inputs');
            cuEndpoint.required = false;
        }
    });

    // --- Tab Switching Logic ---

    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute("data-tab");
            switchTab(targetTab);
        });
    });

    function switchTab(tabName) {
        activeTab = tabName;
        
        tabBtns.forEach(b => {
            if (b.getAttribute("data-tab") === tabName) {
                b.classList.add("active");
            } else {
                b.classList.remove("active");
            }
        });

        if (conversionResultMarkdown) {
            if (tabName === "rendered") {
                tabRendered.style.display = "block";
                tabRaw.style.display = "none";
            } else {
                tabRendered.style.display = "none";
                tabRaw.style.display = "block";
            }
        }
    }

    // --- Action Buttons (Copy & Download) ---

    copyBtn.addEventListener('click', () => {
        if (!conversionResultMarkdown) return;
        
        navigator.clipboard.writeText(conversionResultMarkdown).then(() => {
            const oldText = copyBtn.innerHTML;
            copyBtn.innerHTML = "✅ Copied!";
            copyBtn.disabled = true;
            
            setTimeout(() => {
                copyBtn.innerHTML = oldText;
                copyBtn.disabled = false;
            }, 2000);
        }).catch(err => {
            console.error("Failed to copy text: ", err);
            alert("Could not copy automatically. Please select text in 'Raw Markdown' tab and copy manually.");
        });
    });

    function getBaseName() {
        if (!selectedFile) return 'document';
        const lastDot = selectedFile.name.lastIndexOf(".");
        return lastDot !== -1 ? selectedFile.name.substring(0, lastDot) : selectedFile.name;
    }

    downloadBtn.addEventListener('click', () => {
        if (!conversionResultMarkdown || !selectedFile) return;

        const blob = new Blob([conversionResultMarkdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        
        const downloadName = `${getBaseName()}.md`;

        const a = document.createElement("a");
        a.href = url;
        a.download = downloadName;
        document.body.appendChild(a);
        a.click();
        
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });

    // --- Download MD + Figures (ZIP) ---
    const downloadZipBtn = document.getElementById("download-zip-btn");

    function extractImageRefs(markdown) {
        const refs = [];
        const regex = /!\[([^\]]*)\]\(([^)]+)\)/g;
        let match;
        while ((match = regex.exec(markdown)) !== null) {
            refs.push({ alt: match[1], url: match[2].trim() });
        }
        return refs;
    }

    async function fetchImageAsBlob(url) {
        try {
            const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
            if (!resp.ok) return null;
            const blob = await resp.blob();
            return blob;
        } catch {
            return null;
        }
    }

    function dataUriToBlob(dataUri) {
        const commaIdx = dataUri.indexOf(',');
        if (commaIdx === -1) return null;
        const mimeMatch = dataUri.substring(0, commaIdx).match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
        const raw = atob(dataUri.substring(commaIdx + 1));
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }

    function getExtFromMime(mime) {
        const map = {
            'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
            'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
            'image/tiff': 'tiff', 'image/avif': 'avif'
        };
        return map[mime] || 'bin';
    }

    downloadZipBtn.addEventListener('click', async () => {
        if (!conversionResultMarkdown || !selectedFile) return;

        downloadZipBtn.disabled = true;
        downloadZipBtn.innerHTML = '<span>⏳ Packaging…</span>';

        try {
            if (!window.JSZip) throw new Error('JSZip library not loaded');

            const zip = new JSZip();
            const baseName = getBaseName();

            // Add the markdown file
            zip.file(`${baseName}.md`, conversionResultMarkdown);

            // Extract image references from markdown
            const imageRefs = extractImageRefs(conversionResultMarkdown);
            let figureCount = 0;

            if (imageRefs.length > 0) {
                const figuresFolder = zip.folder('figures');

                for (const ref of imageRefs) {
                    let blob = null;
                    let ext = 'png';

                    if (ref.url.startsWith('data:')) {
                        blob = dataUriToBlob(ref.url);
                        if (blob) ext = getExtFromMime(blob.type);
                    } else if (ref.url.startsWith('http://') || ref.url.startsWith('https://')) {
                        blob = await fetchImageAsBlob(ref.url);
                        if (blob) ext = getExtFromMime(blob.type);
                    }

                    if (blob) {
                        figureCount++;
                        const extName = `${baseName}_figure_${figureCount}.${ext}`;
                        figuresFolder.file(extName, blob.arrayBuffer ? await blob.arrayBuffer() : blob);
                    }
                }
            }

            if (figureCount === 0) {
                showToast('No figures found in markdown — downloading MD only.', 'info');
            }

            // Generate and download zip
            const zipBlob = await zip.generateAsync({ type: 'blob' });
            const zipUrl = URL.createObjectURL(zipBlob);
            const a = document.createElement('a');
            a.href = zipUrl;
            a.download = `${baseName}.zip`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(zipUrl);

            showToast(`Downloaded ${baseName}.zip${figureCount > 0 ? ` (${figureCount} figure${figureCount > 1 ? 's' : ''})` : ''}`, 'success');
        } catch (err) {
            showToast(`Zip download failed: ${err.message}`, 'error');
        } finally {
            downloadZipBtn.disabled = false;
            downloadZipBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>\n                            <span>MD + Figures</span>';
        }
    });

    // --- File Readers ---

    function readFileAsText(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsText(file);
        });
    }

    function readFileAsArrayBuffer(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(file);
        });
    }

    // --- Client-Side Parser Implementations ---

    // 1. Excel to Markdown table
    function convertWorksheetToMarkdownTable(worksheet) {
        if (!worksheet) return "";
        const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
        if (rows.length === 0) return "";
        
        let markdown = "";
        
        // Find maximum columns in any row to keep columns aligned
        const maxCols = Math.max(...rows.map(r => r.length));
        if (maxCols === 0) return "";

        // Header row (use row 0 or placeholder headers)
        const headerRow = rows[0] || [];
        const headers = Array.from({ length: maxCols }, (_, colIdx) => {
            const cell = headerRow[colIdx];
            return (cell !== undefined && cell !== null) ? String(cell).replace(/\|/g, '\\|').trim() : `Col ${colIdx + 1}`;
        });
        markdown += "| " + headers.join(" | ") + " |\n";
        
        // Separator row
        markdown += "| " + headers.map(() => "---").join(" | ") + " |\n";
        
        // Data rows
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i] || [];
            const rowCells = Array.from({ length: maxCols }, (_, colIdx) => {
                const cell = row[colIdx];
                return (cell !== undefined && cell !== null) ? String(cell).replace(/\|/g, '\\|').trim() : "";
            });
            markdown += "| " + rowCells.join(" | ") + " |\n";
        }
        
        return markdown;
    }

    function convertXlsx(arrayBuffer) {
        if (!window.XLSX) throw new Error("Excel parser library (SheetJS) is not loaded.");
        const workbook = XLSX.read(arrayBuffer, { type: "array" });
        let markdown = "";
        
        workbook.SheetNames.forEach(sheetName => {
            const worksheet = workbook.Sheets[sheetName];
            markdown += `## Sheet: ${sheetName}\n\n`;
            markdown += convertWorksheetToMarkdownTable(worksheet);
            markdown += "\n\n";
        });
        
        return markdown.trim();
    }

    // 2. CSV to Markdown table
    function convertCsvText(text) {
        if (!window.XLSX) throw new Error("Excel/CSV parser library (SheetJS) is not loaded.");
        const workbook = XLSX.read(text, { type: "string" });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        return convertWorksheetToMarkdownTable(worksheet);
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

    async function convertPptx(arrayBuffer) {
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

    // ----- Try PDF.js worker fallbacks -----
    async function tryFallbackWorkers() {
        for (let i = 1; i < PDFJS_WORKER_URLS.length; i++) {
            const url = PDFJS_WORKER_URLS[i];
            try {
                const resp = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
                if (resp.ok) {
                    pdfjsLib.GlobalWorkerOptions.workerSrc = url;
                    return null;
                }
            } catch (_) {
                // try next
            }
        }
        return new Error("PDF.js worker could not be loaded from any source. Check network connectivity or upload pdf.worker.min.js to your server.");
    }

    // ----- Main PDF converter -----

    async function convertPdf(arrayBuffer, onProgress) {
        if (!window.pdfjsLib) throw new Error("PDF parser library (PDF.js) is not loaded. Please check your internet connection and reload.");

        if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
            pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URLS[0];
        }

        const uint8 = new Uint8Array(arrayBuffer);
        let loadingTask;
        try {
            loadingTask = pdfjsLib.getDocument({ data: uint8 });
        } catch (workerErr) {
            const fallbackErr = await tryFallbackWorkers();
            if (fallbackErr) throw fallbackErr;
            loadingTask = pdfjsLib.getDocument({ data: uint8 });
        }
        const pdf = await loadingTask.promise;
        let markdown = "";

        const enableTableAnalysis = tableAnalysisCheckbox
            ? tableAnalysisCheckbox.checked : true;

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
            if (onProgress) onProgress(pageNum, pdf.numPages);
            const page = await pdf.getPage(pageNum);
            const textContent = await page.getTextContent();
            // Filter out empty / whitespace-only items
            const items = textContent.items.filter(it => it.str && it.str.trim());

            // --- Group items into visual lines ---
            const lineClusters = clusterItemsByY(items);

            if (!enableTableAnalysis) {
                // Simple extraction — no table logic
                let pageText = "";
                lineClusters.forEach(cluster => {
                    cluster.sort((a, b) => a.transform[4] - b.transform[4]);
                    pageText += cluster.map(it => it.str).join(" ") + "\n";
                });
                markdown += `<!-- page ${pageNum} -->\n\n` + pageText.trim() + "\n\n";
                continue;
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
                    const mapping = matchCellsToColumns(nextLine, columns);

                    if (mapping === null) break;     // doesn't fit

                    // Determine: new row or continuation of previous row?
                    const hasFirstCol = mapping.some(m => m.colIdx === 0);
                    const lastRow = tableRows[tableRows.length - 1];

                    if (hasFirstCol) {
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

                // Only treat as a table if we collected ≥ 2 data rows (header + ≥ 1 body)
                if (tableRows.length >= 2) {
                    pageText += formatMarkdownTable(tableRows, colCount) + "\n";
                } else {
                    // Single row — output as plain text
                    pageText += line.map(c => c.text).join("  ") + "\n";
                }

                idx = end;
            }

            markdown += `<!-- page ${pageNum} -->\n\n` + pageText.trim() + "\n\n";
        }

        return markdown.trim();
    }

    // 7. OpenAI-based Image Description
    async function convertImageViaLLM(file) {
        const apiKey = llmApiKey.value.trim();
        const model = document.getElementById("llm-model").value.trim() || "gpt-4o";
        const customPrompt = document.getElementById("llm-prompt").value.trim() || "Describe this image in detail. Focus on text, tables, and visual layout, formatting the description in clear Markdown.";
        
        if (!apiKey) throw new Error("OpenAI API Key is required to describe images.");
        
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

        const response = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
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
        return data.choices[0].message.content;
    }

    // 8. OpenAI-based Audio Transcription
    async function convertAudioViaLLM(file) {
        const apiKey = llmApiKey.value.trim();
        if (!apiKey) throw new Error("OpenAI API Key is required to transcribe audio.");
        
        const formData = new FormData();
        formData.append("file", file);
        formData.append("model", "whisper-1");
        formData.append("response_format", "text");

        const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
            method: "POST",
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
    async function convertViaAzureDocIntel(file) {
        const endpoint = docintelEndpoint.value.trim().replace(/\/$/, "");
        const apiKey = document.getElementById("docintel-credential").value.trim();
        
        if (!endpoint || !apiKey) {
            throw new Error("Azure Document Intelligence Endpoint and API Key are required.");
        }

        const arrayBuffer = await readFileAsArrayBuffer(file);
        const apiVersion = "2024-11-30";
        const modelId = "prebuilt-layout";
        
        const analyzeUrl = `${endpoint}/documentintelligence/documentModels/${modelId}:analyze?api-version=${apiVersion}&outputContentFormat=markdown`;
        
        const response = await fetch(analyzeUrl, {
            method: "POST",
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
            await new Promise(resolve => setTimeout(resolve, 2500));
            
            const pollResponse = await fetch(operationUrl, {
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
    async function convertViaAzureContentUnderstanding(file) {
        const endpoint = cuEndpoint.value.trim().replace(/\/$/, "");
        const apiKey = document.getElementById("cu-credential").value.trim();
        const analyzerId = document.getElementById("cu-analyzer-id").value.trim() || "prebuilt-documentSearch";
        
        if (!endpoint || !apiKey) {
            throw new Error("Azure Content Understanding Endpoint and API Key are required.");
        }

        const arrayBuffer = await readFileAsArrayBuffer(file);
        const apiVersion = "2024-12-01-preview";
        
        const analyzeUrl = `${endpoint}/contentunderstanding/analyzers/${analyzerId}:analyze?api-version=${apiVersion}`;
        
        const response = await fetch(analyzeUrl, {
            method: "POST",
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
            await new Promise(resolve => setTimeout(resolve, 2500));
            
            const pollResponse = await fetch(operationUrl, {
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
    async function convertFile(file) {
        // 1. Azure Content Understanding (if enabled)
        if (cuEnabledCheckbox.checked) {
            return await convertViaAzureContentUnderstanding(file);
        }
        
        // 2. Azure Document Intelligence (if enabled)
        if (docintelEnabledCheckbox.checked) {
            return await convertViaAzureDocIntel(file);
        }
        
        const ext = file.name.split('.').pop().toLowerCase();
        
        // 3. Local Text & Code Formats
        if (['txt', 'md', 'html', 'csv', 'json', 'xml'].includes(ext)) {
            const text = await readFileAsText(file);
            if (ext === 'html') {
                if (!turndownService) throw new Error("HTML to Markdown library is not loaded.");
                return turndownService.turndown(text);
            } else if (ext === 'csv') {
                return convertCsvText(text);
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
            if (!window.mammoth) throw new Error("Word document parser (Mammoth) is not loaded.");
            if (!turndownService) throw new Error("HTML to Markdown library is not loaded.");
            const arrayBuffer = await readFileAsArrayBuffer(file);
            const result = await mammoth.convertToHtml({ arrayBuffer: arrayBuffer });
            return turndownService.turndown(result.value);
        }
        
        // 5. Excel (.xlsx, .xls)
        if (['xlsx', 'xls'].includes(ext)) {
            const arrayBuffer = await readFileAsArrayBuffer(file);
            return convertXlsx(arrayBuffer);
        }
        
        // 6. PowerPoint (.pptx)
        if (ext === 'pptx') {
            const arrayBuffer = await readFileAsArrayBuffer(file);
            return await convertPptx(arrayBuffer);
        }
        
        // 7. PDF (.pdf)
        if (ext === 'pdf') {
            const arrayBuffer = await readFileAsArrayBuffer(file);
            return await convertPdf(arrayBuffer, (page, total) => {
                const progressText = document.getElementById('loading-progress-text');
                const progressBarWrap = document.getElementById('progress-bar-wrap');
                const progressBar = document.getElementById('progress-bar');
                if (progressText) progressText.textContent = `Processing page ${page} of ${total}…`;
                if (progressBarWrap) progressBarWrap.style.display = 'block';
                if (progressBar) progressBar.style.width = `${Math.round((page / total) * 100)}%`;
            });
        }
        
        // 8. Images
        if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
            if (llmEnabledCheckbox.checked) {
                return await convertImageViaLLM(file);
            } else {
                throw new Error("Images require enabling the LLM option and providing an OpenAI API key.");
            }
        }
        
        // 9. Audio
        if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext)) {
            if (llmEnabledCheckbox.checked) {
                return await convertAudioViaLLM(file);
            } else {
                throw new Error("Audio transcription requires enabling the LLM option and providing an OpenAI API key.");
            }
        }
        
        throw new Error(`Unsupported file type: .${ext}`);
    }

    // --- Form Conversion Trigger ---
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!selectedFile) return;

        // Reset Results Panel State
        idleState.style.display = "none";
        errorState.style.display = "none";
        tabRendered.style.display = "none";
        tabRaw.style.display = "none";
        loadingState.style.display = "flex";
        
        copyBtn.disabled = true;
        downloadBtn.disabled = true;
        if (downloadZipBtn) downloadZipBtn.disabled = true;
        convertBtn.disabled = true;

        try {
            // Run client-side conversion
            const markdown = await convertFile(selectedFile);
            
            loadingState.style.display = "none";
            conversionResultMarkdown = markdown;
            
            // Render HTML preview
            if (window.marked) {
                renderedContent.innerHTML = marked.parse(markdown);
            } else {
                renderedContent.textContent = markdown;
            }

            // Populate raw preview and trigger highlights
            rawContent.textContent = markdown;
            if (window.hljs) {
                hljs.highlightElement(rawContent);
            }

            // Display results
            switchTab(activeTab);
            
            copyBtn.disabled = false;
            downloadBtn.disabled = false;
            if (downloadZipBtn) downloadZipBtn.disabled = false;
        } catch (err) {
            console.error("Conversion Error:", err);
            loadingState.style.display = "none";
            errorMsg.textContent = err.message || "An error occurred during file conversion.";
            errorState.style.display = "flex";
            conversionResultMarkdown = "";
        } finally {
            convertBtn.disabled = false;
        }
    });

    // =========================================================
    // MODE NAVIGATION
    // =========================================================

    const modeTabs = document.querySelectorAll('.mode-tab');
    const modePanels = {
        'convert':   document.getElementById('panel-convert'),
        'law':       document.getElementById('panel-law'),
        'filebase':  document.getElementById('panel-filebase'),
        'law+filebase': document.getElementById('panel-combo'),
    };

    function switchMode(mode) {
        modeTabs.forEach(t => t.classList.toggle('active', t.dataset.mode === mode));
        Object.entries(modePanels).forEach(([key, panel]) => {
            if (panel) panel.style.display = (key === mode) ? '' : 'none';
        });
    }

    modeTabs.forEach(tab => {
        tab.addEventListener('click', () => switchMode(tab.dataset.mode));
    });

    // =========================================================
    // TOAST UTILITY
    // =========================================================

    function showToast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        if (!container) return;
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        container.appendChild(toast);
        setTimeout(() => toast.classList.add('toast-visible'), 10);
        setTimeout(() => {
            toast.classList.remove('toast-visible');
            setTimeout(() => toast.remove(), 400);
        }, 3500);
    }

    // =========================================================
    // MD-LAW — Parse zakon.rada.gov.ua
    // =========================================================

    // Use same origin if served directly by the backend (e.g. port 3000),
    // otherwise fall back to localhost:3000 where server.js listens.
    const BACKEND_BASE = (window.location.port === '3000' || window.location.port === '')
        ? window.location.origin
        : 'http://localhost:3000';
    let lawMarkdownResult = '';

    const lawUrlInput   = document.getElementById('law-url-input');
    const lawPasteBtn   = document.getElementById('law-paste-btn');
    const lawParseBtn   = document.getElementById('law-parse-btn');
    const lawResultCard = document.getElementById('law-result-card');
    const lawResultTitle = document.getElementById('law-result-title');
    const lawResultMeta  = document.getElementById('law-result-meta');
    const lawCopyMdBtn   = document.getElementById('law-copy-md-btn');
    const lawDownloadMdBtn = document.getElementById('law-download-md-btn');

    function isValidRadaUrl(url) {
        try {
            const u = new URL(url);
            return u.hostname.includes('zakon.rada.gov.ua') && u.pathname.includes('/laws/show/');
        } catch { return false; }
    }

    if (lawUrlInput) {
        lawUrlInput.addEventListener('input', () => {
            if (lawParseBtn) lawParseBtn.disabled = !isValidRadaUrl(lawUrlInput.value.trim());
        });
    }

    if (lawPasteBtn) {
        lawPasteBtn.addEventListener('click', async () => {
            try {
                const text = await navigator.clipboard.readText();
                lawUrlInput.value = text.trim();
                lawUrlInput.dispatchEvent(new Event('input'));
            } catch { showToast('Cannot read clipboard', 'error'); }
        });
    }

    // ── Client-side law parser (fallback when backend is unavailable) ──────────
    // Tries several CORS proxies in sequence with per-proxy timeouts so the
    // button never gets stuck spinning forever.
    async function parseLawClientSide(inputUrl) {
        const baseUrl = inputUrl.replace(/#.*$/, '').replace(/\/print$/, '');
        const printUrl = baseUrl + '/print';

        showToast('No backend — fetching via proxy…', 'info');

        // Helper: fetch with timeout
        async function fetchWithTimeout(url, options, ms) {
            const ctrl = new AbortController();
            const id = setTimeout(() => ctrl.abort(), ms);
            try {
                const r = await fetch(url, { ...options, signal: ctrl.signal });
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
                showToast(`Trying proxy: ${proxy.name}…`, 'info');
                html = await proxy.fetch();
                console.log(`[Law] Proxy ${proxy.name} succeeded (${html.length} bytes)`);
                break;
            } catch (e) {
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

        // Convert to Markdown using TurndownService (already loaded on the page)
        let markdownBody = '';
        if (turndownService) {
            markdownBody = turndownService.turndown(contentEl.innerHTML);
        } else {
            markdownBody = contentEl.innerText || '';
        }

        // Extract doc number from URL
        const urlMatch = inputUrl.match(/\/laws\/show\/([^/#?]+)/);
        const docNumber = urlMatch ? decodeURIComponent(urlMatch[1]) : '';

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
        md = md.replace(/\n{4,}/g, '\n\n\n').replace(/[ \t]+$/gm, '').trim();

        const filename = (docNumber ? docNumber.replace(/[\\/:*?"<>|]/g, '_') : 'law_' + Date.now()) + '.md';
        return { title, markdown: md, filename, docNumber };
    }

    // ── Main parseLaw: tries backend, falls back to client-side ──────────────
    async function parseLaw(url) {
        // Try the Node.js backend first (works when server.js is running)
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 6000); // 6 s to detect offline backend
            const resp = await fetch(`${BACKEND_BASE}/api/law/parse`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url }),
                signal: controller.signal
            });
            clearTimeout(timeout);
            // 404 / 502 / 503 mean the API endpoint simply doesn't exist on this server
            // (static-only hosting) — treat the same as "backend offline" → use fallback
            if (!resp.ok) {
                if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
                    console.warn(`[Law] Backend returned ${resp.status} — using client-side fallback`);
                    return parseLawClientSide(url);
                }
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `Server error ${resp.status}`);
            }
            return resp.json();
        } catch (backendErr) {
            // Network-level failure (server offline, CORS block, timeout) → use fallback
            if (backendErr.name === 'AbortError' ||
                backendErr.message.toLowerCase().includes('fetch') ||
                backendErr.message.toLowerCase().includes('failed') ||
                backendErr.message.toLowerCase().includes('networkerror') ||
                backendErr.message.toLowerCase().includes('network')) {
                console.warn('[Law] Backend unavailable, using client-side fallback:', backendErr.message);
                return parseLawClientSide(url);
            }
            throw backendErr; // Re-throw genuine server errors (e.g. 400 Bad Request)
        }
    }

    if (lawParseBtn) {
        lawParseBtn.addEventListener('click', async () => {
            const url = lawUrlInput.value.trim();
            if (!isValidRadaUrl(url)) return;

            lawParseBtn.disabled = true;
            lawParseBtn.innerHTML = '<span class="btn-content"><span>⏳ Parsing...</span></span>';

            try {
                const result = await parseLaw(url);
                lawMarkdownResult = result.markdown || '';

                // Show parsed law in preview pane
                conversionResultMarkdown = lawMarkdownResult;
                if (window.marked) renderedContent.innerHTML = marked.parse(lawMarkdownResult);
                else renderedContent.textContent = lawMarkdownResult;
                rawContent.textContent = lawMarkdownResult;
                if (window.hljs) hljs.highlightElement(rawContent);

                idleState.style.display = 'none';
                errorState.style.display = 'none';
                loadingState.style.display = 'none';
                switchTab('rendered');
                copyBtn.disabled = false;
                downloadBtn.disabled = false;
                if (downloadZipBtn) downloadZipBtn.disabled = false;

                if (lawResultCard)  lawResultCard.style.display = '';
                if (lawResultTitle) lawResultTitle.textContent = result.title || 'Parsed';
                if (lawResultMeta)  lawResultMeta.textContent  = `${result.chars || 0} chars · ${result.lines || 0} lines`;

                showToast('Law parsed successfully!', 'success');
            } catch (err) {
                showToast(`Parse failed: ${err.message}`, 'error');
            } finally {
                lawParseBtn.disabled = false;
                lawParseBtn.innerHTML = '<span class="btn-content"><span>⚖️ Parse Law</span></span>';
            }
        });
    }

    if (lawCopyMdBtn) {
        lawCopyMdBtn.addEventListener('click', () => {
            if (!lawMarkdownResult) return;
            navigator.clipboard.writeText(lawMarkdownResult)
                .then(() => showToast('Copied to clipboard!', 'success'))
                .catch(() => showToast('Copy failed', 'error'));
        });
    }

    if (lawDownloadMdBtn) {
        lawDownloadMdBtn.addEventListener('click', () => {
            if (!lawMarkdownResult) return;
            const blob = new Blob([lawMarkdownResult], { type: 'text/markdown;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'law.md';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        });
    }

    // =========================================================
    // MD-FILE-BASE — File Browser & Save
    // =========================================================

    // State
    let fbCurrentPath = null;

    async function fbLoadDrives(listingEl, breadcrumbEl) {
        try {
            const resp = await fetch(`${BACKEND_BASE}/api/fs/drives`);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            renderFbListing(data.drives, listingEl, breadcrumbEl);
            if (breadcrumbEl) breadcrumbEl.innerHTML = '<span class="fb-crumb">My Computer</span>';
        } catch (err) {
            showToast(`Cannot load drives: ${err.message}`, 'error');
        }
    }

    async function fbNavigate(dirPath, listingEl, breadcrumbEl) {
        try {
            const resp = await fetch(`${BACKEND_BASE}/api/fs/browse?path=${encodeURIComponent(dirPath)}`);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            const resolvedPath = data.path;
            // Map server format to display format
            const entries = (data.items || []).map(it => ({
                name: it.name,
                path: it.path,
                type: it.isDirectory ? 'directory' : 'file'
            }));
            fbCurrentPath = resolvedPath;
            renderFbListing(entries, listingEl, breadcrumbEl);
            renderBreadcrumb(resolvedPath, listingEl, breadcrumbEl);

            // Enable save button if we have a current path
            const saveBtn = listingEl === document.getElementById('fb-listing')
                ? document.getElementById('fb-save-btn')
                : null;
            if (saveBtn) saveBtn.disabled = false;
        } catch (err) {
            showToast(`Cannot browse: ${err.message}`, 'error');
        }
    }

    function renderBreadcrumb(path, listingEl, breadcrumbEl) {
        if (!breadcrumbEl) return;
        const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
        let html = '';
        let accumulated = '';
        parts.forEach((part, i) => {
            accumulated += (accumulated ? '/' : '') + part;
            const p = accumulated;
            if (i < parts.length - 1) {
                html += `<span class="fb-crumb fb-crumb-link" data-path="${p}">${part}</span><span class="fb-sep">›</span>`;
            } else {
                html += `<span class="fb-crumb fb-crumb-active">${part}</span>`;
            }
        });
        breadcrumbEl.innerHTML = html;
        breadcrumbEl.querySelectorAll('.fb-crumb-link').forEach(el => {
            el.addEventListener('click', () => fbNavigate(el.dataset.path, listingEl, breadcrumbEl));
        });
    }

    function renderFbListing(entries, listingEl, breadcrumbEl) {
        if (!listingEl) return;
        if (!entries || entries.length === 0) {
            listingEl.innerHTML = '<div class="fb-empty-state"><span>📂</span><p>Empty folder</p></div>';
            return;
        }
        const html = entries.map(e => {
            const icon = e.type === 'drive' ? '💻' : (e.type === 'directory' ? '📁' : '📄');
            return `<div class="fb-item fb-item-${e.type}" data-path="${e.path}" data-type="${e.type}">
                <span class="fb-item-icon">${icon}</span>
                <span class="fb-item-name">${e.name}</span>
            </div>`;
        }).join('');
        listingEl.innerHTML = html;
        listingEl.querySelectorAll('.fb-item').forEach(el => {
            el.addEventListener('click', () => {
                if (el.dataset.type === 'file') return;
                fbNavigate(el.dataset.path, listingEl, breadcrumbEl);
            });
        });
    }

    // Wire up standalone MD-File-Base panel
    const fbDrivesBtn = document.getElementById('fb-drives-btn');
    const fbListing   = document.getElementById('fb-listing');
    const fbBreadcrumb = document.getElementById('fb-breadcrumb');
    const fbSaveBtn   = document.getElementById('fb-save-btn');
    const fbFilename  = document.getElementById('fb-filename');
    const fbOverwrite = document.getElementById('fb-overwrite');

    if (fbDrivesBtn) {
        fbDrivesBtn.addEventListener('click', () => fbLoadDrives(fbListing, fbBreadcrumb));
    }

    if (fbSaveBtn) {
        fbSaveBtn.addEventListener('click', async () => {
            if (!fbCurrentPath) { showToast('Select a folder first', 'error'); return; }
            if (!conversionResultMarkdown) { showToast('No markdown content to save', 'error'); return; }
            const filename = (fbFilename && fbFilename.value.trim()) || 'document.md';
            const overwrite = fbOverwrite ? fbOverwrite.checked : true;
            try {
                const resp = await fetch(`${BACKEND_BASE}/api/fs/save`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dirPath: fbCurrentPath, filename, content: conversionResultMarkdown, overwrite })
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
                showToast(`Saved to ${data.path}`, 'success');
            } catch (err) {
                showToast(`Save failed: ${err.message}`, 'error');
            }
        });
    }

    // =========================================================
    // COMBINED MODE (Law + File-Base)
    // =========================================================

    let comboMarkdown = '';
    let comboCurrentPath = null;

    const comboDrivesBtn  = document.getElementById('combo-drives-btn');
    const comboListing    = document.getElementById('combo-listing');
    const comboBreadcrumb = document.getElementById('combo-breadcrumb');
    const comboLawUrl     = document.getElementById('combo-law-url');
    const comboPasteBtn   = document.getElementById('combo-paste-btn');
    const comboParseBtn   = document.getElementById('combo-parse-btn');
    const comboLawResult  = document.getElementById('combo-law-result');
    const comboLawTitle   = document.getElementById('combo-law-title');
    const comboSaveBtn    = document.getElementById('combo-save-btn');
    const comboFilename   = document.getElementById('combo-filename');
    const comboOverwrite  = document.getElementById('combo-overwrite');

    if (comboLawUrl) {
        comboLawUrl.addEventListener('input', () => {
            if (comboParseBtn) comboParseBtn.disabled = !isValidRadaUrl(comboLawUrl.value.trim());
        });
    }

    if (comboPasteBtn) {
        comboPasteBtn.addEventListener('click', async () => {
            try {
                const text = await navigator.clipboard.readText();
                comboLawUrl.value = text.trim();
                comboLawUrl.dispatchEvent(new Event('input'));
            } catch { showToast('Cannot read clipboard', 'error'); }
        });
    }

    if (comboDrivesBtn) {
        comboDrivesBtn.addEventListener('click', () => {
            fbLoadDrives(comboListing, comboBreadcrumb).then(() => { comboCurrentPath = null; });
        });
    }

    // Override fbNavigate to also track comboCurrentPath for combo listing
    if (comboListing) {
        comboListing.addEventListener('click', () => {}); // placeholder — actual navigation via renderFbListing
    }

    // Patch fbNavigate to update comboCurrentPath when combo listing is used
    const _origFbNavigate = fbNavigate;
    async function comboFbNavigate(dirPath) {
        try {
            const resp = await fetch(`${BACKEND_BASE}/api/fs/browse?path=${encodeURIComponent(dirPath)}`);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            const resolvedPath = data.path;
            const entries = (data.items || []).map(it => ({
                name: it.name,
                path: it.path,
                type: it.isDirectory ? 'directory' : 'file'
            }));
            comboCurrentPath = resolvedPath;
            renderFbListing(entries, comboListing, comboBreadcrumb);
            renderBreadcrumb(resolvedPath, comboListing, comboBreadcrumb);
            if (comboSaveBtn) comboSaveBtn.disabled = !(comboMarkdown && comboCurrentPath);
        } catch (err) {
            showToast(`Cannot browse: ${err.message}`, 'error');
        }
    }

    // Re-wire combo drives button to use comboFbNavigate
    if (comboDrivesBtn) {
        comboDrivesBtn.replaceWith(comboDrivesBtn.cloneNode(true)); // remove old listener
        const newDrivesBtn = document.getElementById('combo-drives-btn');
        if (newDrivesBtn) {
            newDrivesBtn.addEventListener('click', async () => {
                try {
                    const resp = await fetch(`${BACKEND_BASE}/api/fs/drives`);
                    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    const data = await resp.json();
                    renderFbListing(data.drives, comboListing, comboBreadcrumb);
                    if (comboBreadcrumb) comboBreadcrumb.innerHTML = '<span class="fb-crumb">My Computer</span>';
                    comboCurrentPath = null;
                } catch (err) {
                    showToast(`Cannot load drives: ${err.message}`, 'error');
                }
            });
        }
    }

    // Re-wire renderFbListing to use comboFbNavigate for combo panel items
    const _origRenderFbListing = renderFbListing;
    // Monkey-patch: combo listing items navigate via comboFbNavigate
    if (comboListing) {
        comboListing.addEventListener('click', (e) => {
            const item = e.target.closest('.fb-item');
            if (!item || item.dataset.type === 'file') return;
            comboFbNavigate(item.dataset.path);
        });
    }

    if (comboParseBtn) {
        comboParseBtn.addEventListener('click', async () => {
            const url = comboLawUrl ? comboLawUrl.value.trim() : '';
            if (!isValidRadaUrl(url)) return;

            comboParseBtn.disabled = true;
            comboParseBtn.innerHTML = '<span>⏳ Parsing...</span>';

            try {
                const result = await parseLaw(url);
                comboMarkdown = result.markdown || '';

                conversionResultMarkdown = comboMarkdown;
                if (window.marked) renderedContent.innerHTML = marked.parse(comboMarkdown);
                else renderedContent.textContent = comboMarkdown;
                rawContent.textContent = comboMarkdown;
                if (window.hljs) hljs.highlightElement(rawContent);

                idleState.style.display = 'none';
                errorState.style.display = 'none';
                loadingState.style.display = 'none';
                switchTab('rendered');
                copyBtn.disabled = false;
                downloadBtn.disabled = false;
                if (downloadZipBtn) downloadZipBtn.disabled = false;

                if (comboLawResult) comboLawResult.style.display = '';
                if (comboLawTitle) comboLawTitle.textContent = result.title || 'Parsed';

                // Auto-fill filename from title
                if (comboFilename && result.title) {
                    comboFilename.value = result.title.replace(/[<>:"/\\|?*]/g, '').trim().substring(0, 60) + '.md';
                }

                if (comboSaveBtn) comboSaveBtn.disabled = !comboCurrentPath;
                showToast('Law parsed! Now select a folder and save.', 'success');
            } catch (err) {
                showToast(`Parse failed: ${err.message}`, 'error');
            } finally {
                comboParseBtn.disabled = false;
                comboParseBtn.innerHTML = '<span>⚖️ Parse Law</span>';
            }
        });
    }

    if (comboSaveBtn) {
        comboSaveBtn.addEventListener('click', async () => {
            if (!comboMarkdown) { showToast('Parse a law first', 'error'); return; }
            if (!comboCurrentPath) { showToast('Select a folder first', 'error'); return; }
            const filename = (comboFilename && comboFilename.value.trim()) || 'law.md';
            const overwrite = comboOverwrite ? comboOverwrite.checked : true;
            try {
                const resp = await fetch(`${BACKEND_BASE}/api/fs/save`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ dirPath: comboCurrentPath, filename, content: comboMarkdown, overwrite })
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
                showToast(`Saved to ${data.path}`, 'success');
            } catch (err) {
                showToast(`Save failed: ${err.message}`, 'error');
            }
        });
    }

});
