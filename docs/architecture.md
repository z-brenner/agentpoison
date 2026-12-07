# Architecture

AgentPoison is a static web page. All document processing runs in the user's browser tab. There is no server component: the build in `dist/` can be served from any static host or from `npm run preview` on the user's own machine. The page carries a content security policy that refuses connections to any other origin (see `docs/security-model.md`).

## Flow of one document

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
     │   keep text (default)       │   flatten (advanced)       │
     │   markOriginal:             │   flatten (src/protect.js):│
     │   strip scripts/actions/    │   render each page (pdf.js)│
     │   links/stray attachments,  │   embed copy ID in pixels  │
     │   vector copy-ID overlay,   │   (watermark-core v2),     │
     │   invisible notice text     │   JPEG page + invisible    │
     │   (src/pdf/overlay.js)      │   notice                   │
     │   XMP + Info rights (xmp.js), TDMRep reservation         │
     └─────────┬──────────────────────────────────────────────┘
               │
     ┌─────────▼──────────┐   Cryptographic mode only:
     │ 4. Encrypt + wrap  │   packageForRecipients → pubsec.js (CMS, AES-256)
     └─────────┬──────────┘   → wrapper.js (cover page + encrypted payload)
               │
     ┌─────────▼──────────┐   verifyCopy / verifyWrapper (src/verify.js)
     │ 5. Verify          │   safety scan, re-parse with pdf-lib and pdf.js,
     └─────────┬──────────┘   page count and size, notice, text kept, tags,
               │              copy ID read back; Verified mode adds JPEG,
               │              screenshot and grayscale reads and an
               │              appearance comparison
     ┌─────────▼──────────┐   buildReport / reportHtml / reportJson
     │ 6. Report + ledger │   (src/report.js); appendRecord (src/ledger.js)
     └─────────┬──────────┘   hash-chained, in localStorage
               │
            download
```

A failed check blocks the download. A "review" result allows it, with the warnings shown in plain language.

## Modules

| Module | Role | Runs in |
|---|---|---|
| `src/main.js` | Interface: drop zone, modes, certificate panel, results with previews, signed-file dialog, register (ledger), tracing | Browser |
| `src/protect.js` | Mode orchestration, flattening, optional legacy lock, `traceFile` | Browser (needs canvas) |
| `src/protect-core.js` | Environment-neutral pipeline: preflight, active-content stripping, unreachable-object pruning, `markOriginal`, `packageForRecipients`, `checkEncrypted` | Browser and Node (tests) |
| `src/verify.js` | Post-processing checks | Browser |
| `src/report.js` | Per-document report (HTML with its own CSP, and JSON), limitation texts, status labels | Both |
| `src/ledger.js` | Hash-chained register of issued copies, CSV/JSON export | Both |
| `src/pdf/inspect.js` | Facts about a PDF without rendering it; output safety scan | Both |
| `src/pdf/overlay.js` | Vector copy-ID pattern and invisible notice over existing pages | Both |
| `src/pdf/xmp.js` | XMP packet: Dublin Core rights, XMP Rights Management, W3C TDMRep | Both |
| `src/pdf/pubsec.js` | ISO 32000-2 public-key security handler | Both |
| `src/pdf/wrapper.js` | ISO 32000-2 §7.6.7 unencrypted wrapper | Both |
| `src/crypto/der.js`, `x509.js`, `cms.js` | DER codec, certificate import and assessment, CMS EnvelopedData | Both (Web Crypto) |
| `src/watermark-core.js` | Copy-ID watermark on RGBA buffers: embed, blind and ledger-assisted detection, known-grid pooling, false-match bounds | Both |
| `src/watermark.js` | Canvas adapter | Browser |
| `src/pdfjs.js` | pdf.js loader with eval and XFA disabled | Browser |

"Both" modules are pure JavaScript over `Uint8Array` and Web Crypto. They are tested directly in Node (`npm test`) against independent tools: OpenSSL, pyHanko, qpdf, Poppler and PDFium.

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

| `localStorage` key | Contents | Cleared by |
|---|---|---|
| `agentpoison.ledger2` | Register of issued copies: copy ID, time, mode, sender, recipient, file names, page count, SHA-256 of input and output, certificate fingerprints, chain hashes | "Clear" in the register |
| `agentpoison.certificates` | Public recipient certificates the user imported | "Forget" on each certificate |
| `agentpoison.firm`, `.mode`, `.pages`, `.dpi`, `.watermark`, `.lockFile`, `.noticeWording`, `.allowPrint`, `.allowCopy` | Form values and advanced settings | Browser site-data controls |
| `agentpoison.ledger` (legacy) | Pre-0.2 register. Copied once into `ledger2`, with each record marked `migrated`. The old list is kept until the user clears the register, so a faulty migration loses nothing | "Clear" in the register |

Document contents are never stored. The register keeps hashes and names, not text.
