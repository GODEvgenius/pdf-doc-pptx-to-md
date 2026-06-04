document.addEventListener("DOMContentLoaded", () => {
    // Configure PDF.js worker
    if (window.pdfjsLib) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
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

    // Configure Marked.js
    if (window.marked) {
        marked.setOptions({
            gfm: true,
            breaks: true,
            headerIds: true,
            mangle: false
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

    downloadBtn.addEventListener('click', () => {
        if (!conversionResultMarkdown || !selectedFile) return;

        const blob = new Blob([conversionResultMarkdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        
        const lastDot = selectedFile.name.lastIndexOf(".");
        const baseName = lastDot !== -1 ? selectedFile.name.substring(0, lastDot) : selectedFile.name;
        const downloadName = `${baseName}.md`;

        const a = document.createElement("a");
        a.href = url;
        a.download = downloadName;
        document.body.appendChild(a);
        a.click();
        
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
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

    // ----- Main PDF converter -----

    async function convertPdf(arrayBuffer) {
        if (!window.pdfjsLib) throw new Error("PDF parser library (PDF.js) is not loaded.");
        const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
        const pdf = await loadingTask.promise;
        let markdown = "";

        const enableTableAnalysis = tableAnalysisCheckbox
            ? tableAnalysisCheckbox.checked : true;

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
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
            return await convertPdf(arrayBuffer);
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
});
