const MAX_BATCH_FILES = 20;

function batchMarkdownFileNames(files) {
    const usedNames = new Set();
    return files.map(file => {
        const stem = file.name.replace(/\.[^.]+$/, '')
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
            .replace(/^\.+|[. ]+$/g, '').trim().slice(0, 200) || 'document';
        let name = `${stem}.md`;
        let suffix = 2;
        while (usedNames.has(name.normalize('NFC').toLowerCase())) {
            name = `${stem} (${suffix++}).md`;
        }
        usedNames.add(name.normalize('NFC').toLowerCase());
        return name;
    });
}

function initializeBatchConversion({ convertDocument, postProcess, formatBytes }) {
    const { isBlankMarkdown, fileExtension } = DocumentConverters;
    const form = document.getElementById('batch-form');
    if (!form) return;

    const dropZone = document.getElementById('batch-drop-zone');
    const fileInput = document.getElementById('batch-file-input');
    const uploadMessage = document.getElementById('batch-upload-message');
    const convertBtn = document.getElementById('batch-convert-btn');
    const clearBtn = document.getElementById('batch-clear-btn');
    const downloadBtn = document.getElementById('batch-download-btn');
    const downloadLabel = document.getElementById('batch-download-label');
    const fileCount = document.getElementById('batch-file-count');
    const fileList = document.getElementById('batch-file-list');
    const emptyState = document.getElementById('batch-empty-state');
    const progressText = document.getElementById('batch-progress-text');
    const progress = document.getElementById('batch-progress');
    const passwordInput = document.getElementById('batch-pdf-password');
    const cancelBtn = document.getElementById('batch-cancel-btn');
    const retryBtn = document.getElementById('batch-retry-btn');
    const saveBtn = document.getElementById('batch-save-folder-btn');
    const includeFiguresInput = document.getElementById('batch-include-figures');
    let entries = [];
    let nextId = 1;
    let isProcessing = false;
    let isPackaging = false;
    let controller = null;
    const outputChanged = () => entries.some(entry => entry.state === 'done' && entry.options?.includeFigures !== includeFiguresInput.checked);

    function updateControls() {
        const busy = isProcessing || isPackaging;
        const converted = entries.filter(entry => entry.state === 'done').length;
        form.querySelectorAll('input').forEach(input => { input.disabled = busy; });
        document.getElementById('batch-browse-btn').disabled = busy;
        dropZone.setAttribute('aria-disabled', String(busy));
        convertBtn.disabled = busy || !entries.length;
        convertBtn.querySelector('span').textContent = isProcessing
            ? 'Converting documents…'
            : outputChanged() ? 'Reconvert all files'
            : entries.some(entry => entry.state === 'queued' || entry.state === 'cancelled') ? 'Convert pending files'
            : entries.length ? 'Reconvert all files' : 'Convert files';
        cancelBtn.hidden = !isProcessing;
        cancelBtn.disabled = !!controller?.signal.aborted;
        cancelBtn.textContent = controller?.signal.aborted ? 'Cancelling…' : 'Cancel';
        retryBtn.hidden = !entries.some(entry => entry.state === 'error');
        retryBtn.disabled = busy || outputChanged();
        clearBtn.disabled = busy || !entries.length;
        downloadBtn.disabled = busy || !converted || outputChanged();
        saveBtn.disabled = busy || !converted || outputChanged() || !window.showSaveFilePicker;
        saveBtn.title = window.showSaveFilePicker ? 'Choose a folder and save the ZIP' : 'Use Download ZIP in this browser';
        downloadLabel.textContent = isPackaging ? 'Preparing ZIP…'
            : converted ? `Download ZIP (${converted} Markdown file${converted === 1 ? '' : 's'})` : 'Download Markdown ZIP';
        fileCount.textContent = `${entries.length} / ${MAX_BATCH_FILES} files`;
        document.getElementById('batch-selection-count').textContent = fileCount.textContent;
        fileList.querySelectorAll('button').forEach(button => { button.disabled = busy; });
        emptyState.hidden = entries.length > 0;
    }

    function updateSummary() {
        const converted = entries.filter(entry => entry.state === 'done').length;
        const failed = entries.filter(entry => entry.state === 'error').length;
        const queued = entries.filter(entry => entry.state === 'queued' || entry.state === 'cancelled').length;
        if (outputChanged()) {
            progressText.textContent = 'The figure option changed. Reconvert all files to apply it before exporting.';
        } else if (!entries.length) {
            progressText.textContent = 'Add PDF or Word files to get started.';
        } else if (!converted && !failed) {
            progressText.textContent = `${entries.length} file${entries.length === 1 ? '' : 's'} ready to convert.`;
        } else {
            progressText.textContent = `${converted} converted · ${failed} failed${queued ? ` · ${queued} waiting` : ''}.`
                + (converted ? ' Your Markdown ZIP is ready to download.' : ' Check the errors below and try again.');
        }
    }

    function renderQueue() {
        const openPreviews = new Set(Array.from(fileList.querySelectorAll('details[open]')).map(el => el.closest('li').dataset.entryId));
        const names = batchMarkdownFileNames(entries.map(entry => entry.file));
        const rows = entries.map((entry, index) => {
            entry.outputName = names[index];
            const row = document.createElement('li');
            row.className = 'batch-file-row';
            row.dataset.entryId = String(entry.id);

            const header = document.createElement('div');
            header.className = 'batch-file-header';
            const details = document.createElement('div');
            details.className = 'batch-file-details';
            const name = document.createElement('span');
            name.className = 'batch-file-name';
            name.textContent = entry.file.name;
            const meta = document.createElement('span');
            meta.className = 'batch-file-meta';
            meta.textContent = `${formatBytes(entry.file.size)} → ${entry.outputName}`;
            details.append(name, meta);

            const status = document.createElement('span');
            status.className = 'batch-status';
            status.dataset.state = entry.state;
            status.textContent = { queued: 'Waiting', cancelled: 'Cancelled', processing: 'Converting…', done: 'Converted', error: 'Failed' }[entry.state];
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'btn-icon';
            removeBtn.textContent = '×';
            removeBtn.setAttribute('aria-label', `Remove ${entry.file.name}`);
            removeBtn.addEventListener('click', () => {
                if (isProcessing || isPackaging) return;
                entries = entries.filter(item => item.id !== entry.id);
                uploadMessage.hidden = true;
                progress.hidden = true;
                if (!entries.length) passwordInput.value = '';
                renderQueue();
                updateSummary();
            });
            header.append(details, status, removeBtn);
            row.appendChild(header);

            if (entry.state === 'error') {
                const error = document.createElement('p');
                error.className = 'batch-file-error';
                error.textContent = entry.error;
                row.appendChild(error);
            }
            if (entry.state === 'done') {
                const preview = document.createElement('details');
                preview.className = 'batch-file-preview';
                const summary = document.createElement('summary');
                summary.textContent = 'Preview Markdown';
                const content = document.createElement('pre');
                preview.open = openPreviews.has(String(entry.id));
                if (preview.open) content.textContent = entry.markdown;
                preview.addEventListener('toggle', () => { content.textContent = preview.open ? entry.markdown : ''; });
                preview.append(summary, content);
                row.appendChild(preview);
            }
            return row;
        });
        fileList.replaceChildren(...rows);
        updateControls();
    }

    function addFiles(files) {
        if (isProcessing || isPackaging) return;
        const messages = [];
        let unsupported = 0;
        let duplicates = 0;
        let overflow = 0;
        const fileKey = file => JSON.stringify([file.name, file.size, file.lastModified]);
        const existing = new Set(entries.map(entry => fileKey(entry.file)));
        for (const file of Array.from(files)) {
            if (!/\.(pdf|docx)$/i.test(file.name)) {
                unsupported++;
                continue;
            }
            const key = fileKey(file);
            if (existing.has(key)) {
                duplicates++;
                continue;
            }
            if (entries.length >= MAX_BATCH_FILES) {
                overflow++;
                continue;
            }
            existing.add(key);
            entries.push({ id: nextId++, file, state: 'queued', markdown: '', error: '' });
        }
        if (unsupported) messages.push(`${unsupported} unsupported file${unsupported === 1 ? '' : 's'} skipped. Choose PDF or Word (.docx); save older .doc files as .docx first.`);
        if (duplicates) messages.push(`${duplicates} already selected file${duplicates === 1 ? '' : 's'} skipped.`);
        if (overflow) messages.push(`A batch can contain up to ${MAX_BATCH_FILES} files. ${overflow} extra file${overflow === 1 ? '' : 's'} skipped.`);
        uploadMessage.textContent = messages.join(' ');
        uploadMessage.hidden = !messages.length;
        fileInput.value = '';
        progress.hidden = true;
        renderQueue();
        updateSummary();
    }

    dropZone.addEventListener('click', event => {
        if (event.target !== fileInput && !isProcessing && !isPackaging) fileInput.click();
    });
    dropZone.addEventListener('keydown', event => {
        if (event.target !== dropZone) return;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!isProcessing && !isPackaging) fileInput.click();
        }
    });
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, event => {
            event.preventDefault();
            event.stopPropagation();
            const highlight = !isProcessing && !isPackaging && (eventName === 'dragenter' || eventName === 'dragover');
            dropZone.classList.toggle('drag-over', highlight);
            if (eventName === 'drop') addFiles(event.dataTransfer.files);
        });
    });
    fileInput.addEventListener('change', () => addFiles(fileInput.files));
    includeFiguresInput.addEventListener('change', () => { updateControls(); updateSummary(); });
    clearBtn.addEventListener('click', () => {
        if (isProcessing || isPackaging) return;
        entries = [];
        fileInput.value = '';
        passwordInput.value = '';
        uploadMessage.hidden = true;
        progress.hidden = true;
        progress.value = 0;
        renderQueue();
        updateSummary();
    });

    async function runBatch(retryFailed = false) {
        if (!entries.length || isProcessing || isPackaging) return;
        const pending = entries.filter(entry => entry.state === 'queued' || entry.state === 'cancelled');
        const targets = retryFailed ? entries.filter(entry => entry.state === 'error') : outputChanged() ? [...entries] : pending.length ? pending : [...entries];
        if (!targets.length) return;
        controller = new AbortController();
        const options = {
            tableAnalysis: document.getElementById('batch-table-analysis').checked,
            normalizeParagraphs: document.getElementById('batch-normalize-paragraphs').checked,
            detectSeparators: document.getElementById('batch-detect-separators').checked,
            removeArtifacts: document.getElementById('batch-remove-artifacts').checked,
            keepPageSeparators: document.getElementById('batch-keep-page-separators').checked,
            password: passwordInput.value,
            signal: controller.signal,
            includeFigures: includeFiguresInput.checked,
        };
        isProcessing = true;
        progress.hidden = false;
        progress.value = 0;
        renderQueue();
        try {
            // Process sequentially so only one PDF document is in memory at a time.
            for (let index = 0; index < targets.length; index++) {
                if (controller.signal.aborted) break;
                const entry = targets[index];
                entry.state = 'processing';
                entry.error = '';
                progressText.textContent = `Converting file ${index + 1} of ${targets.length}: ${entry.file.name}`;
                renderQueue();
                try {
                    const raw = await convertDocument(entry.file, options, (page, total) => {
                        progress.value = ((index + page / total) / targets.length) * 100;
                        progressText.textContent = `File ${index + 1} of ${targets.length}: ${entry.file.name} · page ${page} of ${total}`;
                    });
                    controller.signal.throwIfAborted();
                    if (isBlankMarkdown(String(raw || '').replace(/<!--\s*page\s+\d+\s*-->/g, ''))) {
                        throw new Error(fileExtension(entry.file) === 'pdf'
                            ? 'No text could be extracted. Scanned PDFs need OCR before conversion.'
                            : 'No text could be extracted from this document.');
                    }
                    entry.markdown = postProcess(raw, options);
                    if (isBlankMarkdown(entry.markdown)) throw new Error('No Markdown content was produced.');
                    entry.state = 'done';
                    const { password, signal, ...savedOptions } = options;
                    entry.options = savedOptions;
                } catch (error) {
                    if (controller.signal.aborted) {
                        entry.state = 'cancelled';
                        break;
                    }
                    entry.state = 'error';
                    entry.error = error.name === 'TimeoutError' ? 'Processing took too long. Try again or use a smaller document.'
                        : error.message || 'This document could not be converted.';
                    if (fileExtension(entry.file) === 'docx' && /zip|central directory|main document|could not find part/i.test(entry.error)) {
                        entry.error = 'This Word document could not be read. It may be damaged. Open it in Word, save it as .docx, and try again.';
                    } else if (fileExtension(entry.file) === 'pdf' && (error.name === 'InvalidPDFException' || /invalid PDF structure/i.test(entry.error))) {
                        entry.error = 'This PDF could not be read. It may be damaged. Save a new copy and try again.';
                    }
                }
                progress.value = ((index + 1) / targets.length) * 100;
                renderQueue();
                // Give the browser a turn to paint results before starting the next file.
                await new Promise(resolve => setTimeout(resolve, 0));
            }
        } finally {
            isProcessing = false;
            passwordInput.value = '';
            const cancelled = controller.signal.aborted;
            controller = null;
            renderQueue();
            updateSummary();
            if (cancelled) progressText.textContent = 'Conversion cancelled. Completed Markdown files are kept. ' + progressText.textContent;
        }
    }
    form.addEventListener('submit', event => { event.preventDefault(); runBatch(); });
    retryBtn.addEventListener('click', () => runBatch(true));
    cancelBtn.addEventListener('click', () => { controller?.abort(); updateControls(); });

    async function exportBatch(save = false) {
        const converted = entries.filter(entry => entry.state === 'done');
        if (!converted.length || isProcessing || isPackaging || outputChanged()) return;
        const withFigures = includeFiguresInput.checked;
        isPackaging = true;
        updateControls();
        try {
            const handle = save ? await showSaveFilePicker({
                suggestedName: 'markdown-documents.zip',
                types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }],
            }) : null;
            if (!window.JSZip) throw new Error('The ZIP library could not load. Check your connection and reload.');
            const zip = new JSZip();
            const notices = [];
            for (const entry of converted) {
                await ResultExports.addDocumentToZip(zip, { filename: entry.outputName, markdown: entry.markdown, sourceName: entry.file.name }, {
                    folder: withFigures ? entry.outputName.replace(/\.md$/i, '') : '', includeFigures: withFigures,
                    onNotice: message => notices.push(message),
                });
            }
            const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
            if (handle) {
                const writable = await handle.createWritable();
                try { await writable.write(blob); await writable.close(); }
                catch (error) { await writable.abort().catch(() => {}); throw error; }
            } else ResultExports.downloadBlob(blob, 'markdown-documents.zip');
            if (notices.length) progressText.textContent = notices.join(' ');
        } catch (error) {
            if (error.name !== 'AbortError') progressText.textContent = `ZIP export failed: ${error.message || 'Please try again.'}`;
        } finally {
            isPackaging = false;
            updateControls();
        }
    }
    downloadBtn.addEventListener('click', () => exportBatch());
    saveBtn.addEventListener('click', () => exportBatch(true));

    renderQueue();
}
