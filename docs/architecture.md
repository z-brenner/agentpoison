# Architecture

AgentPoison is a static web page. All document processing runs in the user's browser tab. There is no server component: the build in `dist/` can be served from any static host or from `npm run preview` on the user's own machine. The page carries a content security policy that refuses connections to any other origin (see `docs/security-model.md`).

## Flow of one document

The app has one way of protecting a file: drop it in, get the protected copy. It always keeps the text and structure, adds the copy ID and the notice, and runs the full set of checks. `src/protect.js` still accepts flattened pages (the right-hand branch of step 3); the app does not offer it. Certificate encryption was removed in version 0.3; it is in the git history at commit 6d5fd43.

```
            drop PDF
               │
     ┌─────────▼──────────┐   inspectPdf (src/pdf/inspect.js)
     │ 1. Inspect input   │   version, pages, encryption, signatures, tags,
     └─────────┬──────────┘   PDF/A, PDF/UA, forms, attachments, scripts
               │
     ┌─────────▼──────────┐   preflight (src/protect-core.js)
     │ 2. Preflight       │   refuses encrypted input for keep-text;
     └─────────┬──────────┘   asks before touching a signed PDF
               │
     ┌─────────▼──────────────────────────────────────────────┐
     │ 3. Mark the copy                                         │
     │   keep text (the app)       │   flatten (not in the app)  │
     │   markOriginal:             │   flatten (src/protect.js):│
     │   strip scripts/actions/    │   render each page (pdf.js)│
     │   links/stray attachments,  │   embed copy ID in pixels  │
     │   vector copy-ID overlay,   │   (watermark-core v2),     │
     │   invisible notice text     │   JPEG page + invisible    │
     │   (src/pdf/overlay.js)      │   notice                   │
     │   XMP + Info rights (xmp.js), TDMRep reservation         │
     └─────────┬──────────────────────────────────────────────┘
               │
     ┌─────────▼──────────┐   verifyCopy (src/verify.js)
     │ 4. Verify          │   safety scan, re-parse with pdf-lib and pdf.js,
     └─────────┬──────────┘   page count and size, notice, text kept, tags,
               │              copy ID read back, also after JPEG,
               │              as a screenshot and in grayscale;
               │              appearance comparison with the original
     ┌─────────▼──────────┐   buildReport / reportHtml / reportJson
     │ 5. Report + ledger │   (src/report.js); appendRecord (src/ledger.js)
     └─────────┬──────────┘   hash-chained, in IndexedDB (src/register-store.js)
               │
            download
```

A failed check blocks the download. A "review" result allows it, with the warnings shown in plain language.

A batch runs this flow once per file and recipient: recipients are separated by semicolons, and each gets their own copy with its own copy ID and register entry (`src/batch.js`). One copy downloads as a PDF; several download as one stored ZIP file (`src/zip.js`).

## Modules

| Module | Role | Runs in |
|---|---|---|
| `src/main.js` | Interface: drop zone (files and folders), optional names and recipients, results with previews and Share, signed-file dialog, register with backup and restore, tracing and typed look-up, file-handler launches. Calls `protect` with one fixed configuration | Browser |
| `src/batch.js` | Splitting recipients; per-recipient file names | Both |
| `src/zip.js` | Minimal ZIP writer (stored entries, UTF-8 names) for batch downloads | Both |
| `src/copy-id.js` | Copy-ID check character (Luhn mod 16), display form, finding IDs in text, parsing typed IDs | Both |
| `src/register-store.js` | Where the register is kept: IndexedDB, persistent-storage request, backup file (Chrome, Edge), migration from localStorage | Browser |
| `src/trace-report.js` | Tracing report (JSON and standalone HTML): method, false-match bound, register entry, limits | Both |
| `src/sw-template.js` | Service worker for the installed, offline app; filled in at build time by `vite.config.js` | Browser |
| `src/protect.js` | Orchestration, `traceFile`; also flattening and the legacy lock, which the app does not use | Browser (needs canvas) |
| `src/protect-core.js` | Environment-neutral pipeline: preflight, active-content stripping, unreachable-object pruning, `markOriginal` | Browser and Node (tests) |
| `src/verify.js` | Post-processing checks | Browser |
| `src/report.js` | Per-document report (HTML with its own CSP, and JSON), limitation texts, status labels | Both |
| `src/ledger.js` | Hash-chained register of issued copies, CSV/JSON export, chain head, restoring a backup | Both |
| `src/pdf/inspect.js` | Facts about a PDF without rendering it; output safety scan | Both |
| `src/pdf/overlay.js` | Vector copy-ID pattern and invisible notice over existing pages | Both |
| `src/pdf/xmp.js` | XMP packet: Dublin Core rights, XMP Rights Management, W3C TDMRep | Both |
| `src/watermark-core.js` | Copy-ID watermark on RGBA buffers: embed, blind and ledger-assisted detection, known-grid pooling, false-match bounds | Both |
| `src/watermark.js` | Canvas adapter | Browser |
| `src/pdfjs.js` | pdf.js loader with eval and XFA disabled | Browser |

"Both" modules are pure JavaScript over `Uint8Array` and Web Crypto. They are tested directly in Node (`npm test`) against independent tools: OpenSSL, pyHanko, qpdf, Poppler and PDFium.

## Reading a copy ID

The ID is 40 random bits plus a 16-bit CRC, written as a repeating grid of faint quarter-inch cells (`src/watermark-core.js`). An ID is drawn again if another alignment or the half turn of its pattern also passes the CRC (`blindTwins`), since a blind read could not tell the two apart; about 1 random ID in 300 is redrawn. In text (the notice) it is written with a check character, `7F3A9C21E0-5`. A text reading whose check character does not match is reported as garbled and never matched. The reader tries, in order: the notice text, the document metadata, then the pattern in the page pictures.

Two tile layouts exist. "pairs" (3.5 × 2 in, each bit a pair of cells, one darker) is what the app writes. "cells" (2 × 1.75 in, each bit one cell) was tested for 0.4 and is neither written nor searched by default: it was weaker, and searching a layout no copy uses only adds chances for a false match (`docs/error-rates.md`). The reader searches `READ_LAYOUTS` (`['pairs']`); the bench passes `layouts` to test cells.

A pattern reading is accepted by these rules, each of which came from a failure the benchmark found (`docs/benchmark-results.md`):

- **Register matching.** When the register of issued IDs is available, the reader scores every issued ID directly against the soft evidence (how strongly each cell votes) at every grid position, instead of decoding bits first. This works on crops smaller than one tile, where bits are missing. A match is accepted when its false-match bound is at most 1 in 1,000. The bound is the exact tail probability that a random 56-bit codeword scores as well (40 positions solved exactly over the code's generator rows, the rest counted against the match), times every position, orientation and layout searched, times the number of IDs in the register. It assumes only that copy IDs are random, which they are (`crypto.getRandomValues`), and holds whatever the picture shows. Two different issued IDs passing gives no answer.
- **Blind readings need more signal.** A blind reading rests on the CRC alone, so each grid and alignment tried passes by chance with probability 2^-16. Its bound is the number of trials / 2^16, and a full search tries a few thousand. Blind readings of unregistered IDs need signal-to-noise 2.5.
- **Orientation is checked, not assumed.** The page turned half a turn is always read too. The search stops early only on a strong reading (signal-to-noise 8, or a register bound below 10^-6); otherwise every orientation and layout is read.
- **Ambiguity gives no answer.** If a rival ID reads at least half as well, nothing is returned.

The app shows a blind reading of an ID that is not in this browser's register as a possible copy, with its false-match bound. A match is evidence of which issued copy a picture came from. It is not proof of an upload. The tracing report (`src/trace-report.js`) states all of this for a third party.

## Dependencies shipped to the browser

| Package | Version | Licence | Use |
|---|---|---|---|
| `@cantoo/pdf-lib` | 2.11.x | MIT | Reading and writing PDF objects. A maintained fork of pdf-lib that adds encryption support (used only for the optional legacy lock) |
| `pdfjs-dist` | 6.5.x | Apache-2.0 | Rendering pages and extracting text for verification and tracing. Its fonts, character maps and image decoders are copied into the site by `scripts/copy-assets.mjs`. Its QuickJS engine for in-PDF JavaScript is deliberately not copied |
| `@fontsource-variable/schibsted-grotesk`, `@fontsource/libre-caslon-display` | 5.x | OFL-1.1 | Interface typefaces, self-hosted |

There are no analytics, no error reporting and no fonts or scripts from a CDN.

## Development-only tools (not shipped)

| Tool | Licence | Use |
|---|---|---|
| Vite | MIT | Build |
| Playwright + Chromium | Apache-2.0 | End-to-end tests and `bench/run-app.mjs` |
| pyHanko | MIT | Decryption oracle, signature validation |
| pypdf, pdfplumber, pypdfium2 | BSD-3 / MIT / Apache-2.0 / BSD-3 | Bench extractors and renders |
| PyMuPDF, pymupdf4llm, mutool | AGPL-3.0 | Bench extractors only. They are run as separate programs and are never linked into or distributed with the app |
| Poppler (`pdftotext`), qpdf, Tesseract, OpenSSL | GPL-2/3, Apache-2.0, Apache-2.0, Apache-2.0 | Bench and test oracles, run as separate programs |

`tools/harden.py` is the original PyMuPDF command-line script. It is kept as a legacy tool, is AGPL-dependent through PyMuPDF, and is not part of the web app.

## Storage on the user's machine

| Where | Key | Contents | Cleared by |
|---|---|---|---|
| IndexedDB `agentpoison`, store `kv` | `ledger` | Register of issued copies: copy ID, time, mode, sender, recipient, file names, page count, SHA-256 of input and output, chain hashes (older entries may also hold certificate fingerprints) | "Clear list" in the register |
| | `meta` | When the register was last backed up, and the chain head at that time | "Clear list" |
| | `mirror` | Chrome and Edge only: the handle of the backup file the user chose. The browser asks again for permission to write it after a restart | "Clear list" or "Stop updating it" |
| `localStorage` | `agentpoison.firm` | The optional name or firm | Browser site-data controls |
| | `agentpoison.ledger2` | The register in versions 0.2 and 0.3. Moved to IndexedDB on first load of 0.4, and removed once the move is read back. Also the fallback if IndexedDB is unavailable | Moved automatically; "Clear list" |
| | `agentpoison.ledger` (legacy) | Pre-0.2 register. Copied once into the chained register, with each record marked `migrated`, and kept until the user clears the register | "Clear list" |
| | `agentpoison.certificates`, `.mode`, `.pages`, `.dpi`, `.watermark`, `.lockFile`, `.noticeWording`, `.allowPrint`, `.allowCopy` | Settings from versions before 0.3; no longer read | Browser site-data controls |
| Cache Storage | `agentpoison-<hash>` | The installed app's own files (HTML, scripts, fonts, pdf.js assets), stored by the service worker. No documents | Replaced by the next version; browser site-data controls |

On the first protect, the app asks the browser for persistent storage (`navigator.storage.persist()`), so the register is not removed automatically when the disk runs low. Nothing stops a user clearing it, and Safari removes the data of sites that are only visited in a browser tab and not used for seven days. That is why the page counts copies that are not in a backup and offers one; in Chrome and Edge the user can instead choose a backup file that is rewritten after every copy. A backup is restored only when its hash chain verifies and the list in the browser is empty or an earlier state of the same chain. Two lists that went separate ways are refused, not merged.

Document contents are never stored. The register keeps hashes and names, not text.
