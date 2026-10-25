# MarkItDown

Single-file conversion, batches of up to 20 PDF/Word files, and Ukrainian legislation to Markdown.

Open `index.html` using a local web server or deploy these files together: `index.html`, `index.css`, `index.js`, `converters.js`, `laws.js`, `exports.js`, `batch.js`, and `pdf.worker.min.js`. Include `law_proxy.php` on a PHP host for the first-party law fetcher. The law tab can also try its existing public proxy fallbacks.

Documents are processed locally by default. Enabling Azure sends the document to that service. AI image descriptions and audio transcription send those files to OpenAI. Scanned PDFs require OCR; local conversion needs a text layer. Cloud conversions stop after two minutes.

In Batch convert, **Include figures** is off by default for text-only Markdown. Turn it on before converting to export one folder per paper, containing its `.md` file and a `figures/` folder. Changing this option after conversion requires reconverting before export. Keep the Markdown file and its figures together when extracting the ZIP into an Obsidian vault or another Markdown viewer.

**MD + Figures** on the single-file and law tabs also packages images with relative Markdown embeds. Filenames with spaces or special characters are encoded in links. Embedded PDF pictures are extracted as PNGs; captioned vector diagrams are preserved as page images. Unavailable external images produce a warning and keep their original references.

## Tests

Requires a current Node.js version. Install the test dependency with `npm install`, then the browser with `npx playwright install chromium`.

- `npm run test:unit` checks table extraction, image paths, empty results, formatting, cancellation, and deadlines without network access.
- `npm run test:browser` checks the real interface, PDF/Word conversion, ZIP exports, retry/cancellation, separate tab results, and mobile/keyboard access. Document libraries load from the same CDNs as the app. Cloud services and file pickers are mocked; no API keys or external document uploads are used.
- `npm test` runs both suites.

The application uses plain JavaScript. `converters.js` handles extraction and formatting using explicit options; `laws.js` fetches law text; `exports.js` handles downloads and saving; `index.js` and `batch.js` control their respective screens.
