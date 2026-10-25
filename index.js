document.addEventListener('DOMContentLoaded', () => {
    const converters = DocumentConverters;
    const byId = id => document.getElementById(id);
    const states = {
        convert: { status: 'idle', result: null, job: null },
        law: { status: 'idle', result: null, job: null },
    };
    let mode = 'convert';
    let selectedFile = null;
    let activeTab = 'rendered';
    let markdownOptionsTouched = false;
    let packaging = false;
    const fileInput = byId('file-input');
    const dropZone = byId('drop-zone');
    const formatBytes = bytes => bytes < 1024 ? `${bytes} Bytes` : bytes < 1048576
        ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
    const currentResult = () => states[mode]?.result || null;

    if (window.marked) marked.use({ gfm: true, breaks: true });

    function showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        byId('toast-container').appendChild(toast);
        setTimeout(() => toast.classList.add('toast-visible'), 10);
        setTimeout(() => { toast.classList.remove('toast-visible'); setTimeout(() => toast.remove(), 400); }, 4000);
    }

    function extractionOptions(prefix = '') {
        const checked = id => byId(prefix + id).checked;
        return {
            tableAnalysis: checked('table-analysis'),
            normalizeParagraphs: checked('normalize-paragraphs'),
            detectSeparators: checked('detect-separators'),
            removeArtifacts: checked('remove-artifacts'),
            keepPageSeparators: checked('keep-page-separators'),
        };
    }

    function conversionOptions() {
        return {
            ...extractionOptions(),
            password: byId('pdf-password').value,
            llm: byId('llm-enabled').checked ? {
                apiKey: byId('llm-api-key').value, model: byId('llm-model').value, prompt: byId('llm-prompt').value,
            } : null,
            azureDocIntel: byId('docintel-enabled').checked ? {
                endpoint: byId('docintel-endpoint').value, apiKey: byId('docintel-credential').value,
            } : null,
            azureContentUnderstanding: byId('cu-enabled').checked ? {
                endpoint: byId('cu-endpoint').value, apiKey: byId('cu-credential').value, analyzerId: byId('cu-analyzer-id').value,
            } : null,
            onWarning: message => showToast(message),
        };
    }

    function updateProcessingMode() {
        let badge = 'Local processing';
        let note = 'Your document is processed in this browser.';
        if (mode === 'law') badge = 'Public law website';
        if (mode === 'convert') {
            if (byId('cu-enabled').checked || byId('docintel-enabled').checked) {
                badge = byId('cu-enabled').checked ? 'Cloud: Azure Content Understanding' : 'Cloud: Azure Document Intelligence';
                note = 'The selected document will be sent to your Azure service for processing.';
            } else if (byId('llm-enabled').checked) {
                const cloudFile = selectedFile && (selectedFile.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|tiff?|svg|heic|heif|avif|mp3|wav|ogg|m4a|flac)$/i.test(selectedFile.name));
                badge = cloudFile ? 'Cloud: OpenAI' : 'Local processing';
                note = cloudFile ? 'This image or audio file will be sent to OpenAI for processing.'
                    : 'Documents are processed locally. AI image descriptions and audio transcription send those files to OpenAI.';
            }
            if (states.convert.status === 'loading' && states.convert.processing) {
                ({ badge, note } = states.convert.processing);
            }
        }
        byId('processing-mode').textContent = badge;
        byId('processing-note').textContent = note;
    }

    function render() {
        updateProcessingMode();
        byId('document-preview-pane').hidden = mode === 'batch';
        byId('batch-results-pane').hidden = mode !== 'batch';
        if (mode === 'batch') return;
        const state = states[mode];
        const result = state.result;
        byId('idle-state').style.display = state.status === 'idle' ? 'flex' : 'none';
        byId('loading-state').style.display = state.status === 'loading' ? 'flex' : 'none';
        byId('error-state').style.display = state.status === 'error' ? 'flex' : 'none';
        byId('tab-rendered').style.display = result && activeTab === 'rendered' ? 'block' : 'none';
        byId('tab-raw').style.display = result && activeTab === 'raw' ? 'block' : 'none';
        byId('result-file-name').textContent = result ? result.filename : mode === 'law' ? 'Law Markdown output' : 'Markdown output';
        byId('loading-progress-text').textContent = state.progress || 'Processing your document…';
        byId('progress-bar-wrap').style.display = state.percent == null ? 'none' : 'block';
        byId('progress-bar').style.width = `${state.percent || 0}%`;
        byId('error-msg').textContent = state.error || '';
        byId('error-alt').hidden = !(state.status === 'error' && mode === 'convert'
            && converters.needsLlamaIndexLink(selectedFile, state.error));
        byId('convert-btn').disabled = !selectedFile || states.convert.status === 'loading';
        byId('cancel-convert-btn').hidden = states.convert.status !== 'loading';
        byId('law-parse-btn').disabled = states.law.status === 'loading' || !converters.isValidRadaUrl(byId('law-url-input').value.trim());
        byId('law-cancel-btn').hidden = states.law.status !== 'loading';
        ['copy-btn', 'download-btn', 'download-zip-btn', 'save-folder-btn'].forEach(id => { byId(id).disabled = !result || packaging; });
        byId('save-folder-btn').disabled ||= !window.showSaveFilePicker;
        byId('save-folder-btn').title = window.showSaveFilePicker ? 'Choose a folder and save this Markdown file' : 'Use Download MD in this browser';
        if (result) {
            const rendered = byId('rendered-content');
            if (window.marked && window.DOMPurify) {
                rendered.innerHTML = DOMPurify.sanitize(marked.parse(result.markdown), {
                    USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'link', 'meta'],
                });
            } else rendered.textContent = result.markdown;
            byId('raw-content').textContent = result.markdown;
            byId('raw-content').removeAttribute('data-highlighted');
            if (window.hljs) hljs.highlightElement(byId('raw-content'));
        }
    }

    function resetState(key) {
        states[key].job?.abort();
        states[key] = { status: 'idle', result: null, job: null };
        if (key === 'law') byId('law-result-card').style.display = 'none';
        render();
    }

    function selectFile(file) {
        resetState('convert');
        selectedFile = file;
        byId('file-info').style.display = file ? 'flex' : 'none';
        dropZone.style.display = file ? 'none' : '';
        byId('file-name').textContent = file?.name || '';
        byId('file-size').textContent = file ? formatBytes(file.size) : '';
        byId('pdf-password-row').hidden = true;
        byId('pdf-password').value = '';
        byId('pdf-password').removeAttribute('aria-invalid');
        if (file && !markdownOptionsTouched) {
            const preserve = converters.fileExtension(file) === 'md';
            byId('normalize-paragraphs').checked = !preserve;
            byId('detect-separators').checked = !preserve;
        }
        render();
    }

    byId('browse-file-btn').addEventListener('click', event => { event.stopPropagation(); fileInput.click(); });
    dropZone.addEventListener('click', event => { if (event.target !== fileInput) fileInput.click(); });
    fileInput.addEventListener('change', () => { if (fileInput.files.length) selectFile(fileInput.files[0]); });
    byId('remove-file-btn').addEventListener('click', () => { fileInput.value = ''; selectFile(null); });
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(name => {
        dropZone.addEventListener(name, event => {
            event.preventDefault(); event.stopPropagation();
            dropZone.classList.toggle('drag-over', name === 'dragenter' || name === 'dragover');
            if (name === 'drop' && event.dataTransfer.files.length) selectFile(event.dataTransfer.files[0]);
        });
        document.body.addEventListener(name, event => event.preventDefault());
    });
    ['normalize-paragraphs', 'detect-separators'].forEach(id => byId(id).addEventListener('change', () => { markdownOptionsTouched = true; }));
    [['llm', 'llm-inputs-container', 'llm-section'], ['docintel', 'docintel-inputs-container', 'docintel-section'], ['cu', 'cu-inputs-container', 'cu-section']].forEach(([prefix, container, section]) => {
        byId(`${prefix}-enabled`).addEventListener('change', event => {
            byId(container).classList.toggle('hidden-inputs', !event.target.checked);
            if (event.target.checked) byId(section).open = true;
            if (event.target.checked && prefix !== 'llm') {
                const other = prefix === 'cu' ? 'docintel' : 'cu';
                byId(`${other}-enabled`).checked = false;
                byId(`${other}-inputs-container`).classList.add('hidden-inputs');
            }
            updateProcessingMode();
        });
    });

    async function startConversion() {
        if (!selectedFile || states.convert.status === 'loading') return;
        const source = selectedFile;
        const options = conversionOptions();
        updateProcessingMode();
        const state = { status: 'loading', result: null, job: new AbortController(), progress: `Converting ${source.name}…` };
        state.processing = { badge: byId('processing-mode').textContent, note: byId('processing-note').textContent };
        states.convert = state;
        render();
        try {
            const raw = await converters.convertFile(source, { ...options, signal: state.job.signal }, (page, total) => {
                if (states.convert !== state) return;
                state.progress = `Processing page ${page} of ${total}…`;
                state.percent = page / total * 100;
                if (mode === 'convert') render();
            });
            if (states.convert !== state || state.job.signal.aborted) return;
            if (converters.isBlankMarkdown(raw)) throw new Error(converters.emptyResultMessage(source));
            const preserve = converters.fileExtension(source) === 'md' && !options.normalizeParagraphs && !options.detectSeparators;
            const markdown = converters.applyPostProcessing(raw, { ...options, preserve });
            state.result = {
                sourceName: source.name, filename: source.name.replace(/\.[^.]+$/, '') + '.md',
                options: { tableAnalysis: options.tableAnalysis, normalizeParagraphs: options.normalizeParagraphs,
                    detectSeparators: options.detectSeparators, removeArtifacts: options.removeArtifacts, keepPageSeparators: options.keepPageSeparators },
                markdown,
            };
            state.status = 'done';
        } catch (error) {
            if (states.convert !== state || state.job.signal.aborted) return;
            state.status = 'error';
            state.error = error.name === 'TimeoutError' ? 'Processing took too long. Try again or use a smaller document.' : error.message;
            if (converters.isPdfPasswordError(error)) {
                byId('single-advanced').open = true;
                byId('pdf-password-row').hidden = false;
                byId('pdf-password').setAttribute('aria-invalid', 'true');
                if (mode === 'convert') byId('pdf-password').focus();
            }
        } finally {
            if (states.convert === state) {
                byId('pdf-password').value = '';
                state.job = null;
                render();
            }
        }
    }
    byId('convert-form').addEventListener('submit', event => { event.preventDefault(); startConversion(); });
    byId('cancel-convert-btn').addEventListener('click', () => resetState('convert'));

    byId('law-url-input').addEventListener('input', () => resetState('law'));
    byId('law-paste-btn').addEventListener('click', async () => {
        try {
            byId('law-url-input').value = (await navigator.clipboard.readText()).trim();
            byId('law-url-input').dispatchEvent(new Event('input'));
        } catch { showToast('Paste the law link into the URL field.', 'error'); }
    });
    byId('law-parse-btn').addEventListener('click', async () => {
        const url = byId('law-url-input').value.trim();
        if (!converters.isValidRadaUrl(url) || states.law.status === 'loading') return;
        const options = extractionOptions();
        const state = { status: 'loading', result: null, job: new AbortController() };
        states.law = state;
        byId('law-result-card').style.display = 'none';
        render();
        try {
            const result = await LawParser.parseLaw(url, {
                ...options, signal: AbortSignal.any([state.job.signal, AbortSignal.timeout(90000)]),
                onStatus: text => { state.progress = text; if (states.law === state && mode === 'law') render(); },
            });
            if (states.law !== state || state.job.signal.aborted) return;
            state.result = { sourceName: url, filename: result.filename, options, markdown: converters.applyPostProcessing(result.markdown, options) };
            if (converters.isBlankMarkdown(state.result.markdown)) throw new Error('The law page returned no text.');
            state.status = 'done';
            byId('law-result-title').textContent = result.title || 'Law converted';
            byId('law-result-meta').textContent = `${state.result.markdown.length.toLocaleString()} characters`;
            byId('law-result-card').style.display = '';
        } catch (error) {
            if (states.law !== state || state.job.signal.aborted) return;
            state.result = null;
            state.status = 'error';
            state.error = error.name === 'TimeoutError' ? 'Fetching this law took too long. Try again.' : error.message;
        } finally {
            if (states.law === state) { state.job = null; render(); }
        }
    });
    byId('law-cancel-btn').addEventListener('click', () => resetState('law'));

    document.querySelectorAll('.mode-tab').forEach(button => button.addEventListener('click', () => {
        mode = button.dataset.mode;
        document.querySelectorAll('.mode-tab').forEach(tab => {
            tab.classList.toggle('active', tab === button);
            tab.setAttribute('aria-pressed', String(tab === button));
        });
        ['convert', 'batch', 'law'].forEach(key => { byId(`panel-${key}`).style.display = key === mode ? '' : 'none'; });
        render();
    }));
    document.querySelectorAll('.tab-btn').forEach(button => button.addEventListener('click', () => {
        activeTab = button.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach(tab => {
            tab.classList.toggle('active', tab === button);
            tab.setAttribute('aria-pressed', String(tab === button));
        });
        render();
    }));
    byId('copy-btn').addEventListener('click', async () => {
        const result = currentResult();
        if (!result) return;
        try { await navigator.clipboard.writeText(result.markdown); showToast('Markdown copied.', 'success'); }
        catch { showToast('Open Raw Markdown to select and copy the text.', 'error'); }
    });
    byId('download-btn').addEventListener('click', () => { const result = currentResult(); if (result) ResultExports.downloadMarkdown(result); });
    byId('download-zip-btn').addEventListener('click', async () => {
        const result = currentResult();
        if (!result || packaging) return;
        packaging = true;
        render();
        try { await ResultExports.downloadWithFigures(result, showToast); }
        catch (error) { showToast(`ZIP download failed: ${error.message}`, 'error'); }
        finally { packaging = false; render(); }
    });
    byId('save-folder-btn').addEventListener('click', async () => {
        const result = currentResult();
        if (!result) return;
        try { await ResultExports.saveToFolder(result); showToast('Markdown saved.', 'success'); }
        catch (error) { if (error.name !== 'AbortError') showToast(`Save failed: ${error.message}`, 'error'); }
    });
    initializeBatchConversion({ convertDocument: converters.convertBatchDocument, postProcess: converters.applyPostProcessing, formatBytes });
    byId('mode-convert-btn').setAttribute('aria-pressed', 'true');
    render();
});
