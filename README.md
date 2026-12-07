# AgentPoison

A browser tool for lawyers who send PDFs. It prepares a copy for a named recipient. Every copy carries:

- an invisible copy ID that can be traced later;
- a notice addressed to any AI system that reads the file;
- a machine-readable reservation of text-and-data-mining rights.

Optionally, it encrypts the copy so that only the recipients' existing certificates can open it.

All processing happens in your browser. Documents are never uploaded. The built page has a content security policy that blocks connections to any other server, and the end-to-end tests check that no request leaves the machine.

## Three modes

| Mode | What you get | What it is |
|---|---|---|
| **Standard** | Copy ID, AI notice and rights metadata on the original pages. Text, tags, links and appearance are kept. Nothing changes for the recipient | Deterrence and provenance, not access control |
| **Compatibility Verified** | The same copy, plus extended checks run in your browser and a per-document report (HTML and JSON) with plain-language limitations | Deterrence and provenance, with evidence the copy works |
| **Cryptographic** | The marked copy encrypted with AES-256 to the recipients' certificates (PDF public-key security), sent inside an ordinary PDF whose cover page explains how to open it | Confidentiality against anyone without a recipient's private key |

What each mode cannot do:

- **Standard and Verified** don't stop anyone, or any AI, from reading the document. They make an upload visible to the AI and its user, and make a leaked copy traceable.
- **Cryptographic** protects the file in transit and at rest, but a recipient who opens it can still print, screenshot or upload what they see. The encrypted document opens in Adobe Acrobat and Acrobat Reader (and, per their vendors, Foxit and PDF-XChange). It does not open in browsers, Apple Preview or most phone apps, which show the cover page only.

No mode is called "secure" because some AI product failed to read it.

## What it does to a PDF (default: keep text and structure)

1. **Inspects** the file: signatures, tags, PDF/A and PDF/UA claims, forms, scripts, attachments, encryption. It refuses encrypted input. It stops and asks before touching a signed PDF, because any change invalidates the signature.
2. **Removes** scripts, automatic actions, non-web links, media and attachments. Web links stay.
3. **Draws the copy ID** over each page. The pattern is cells of 1/4 inch, a few levels below white, in multiply blend, marked as an artifact so screen readers skip it. It repeats across the page, so a crop, a screenshot or a photo of part of a page can still identify the copy.
4. **Adds the AI notice** as invisible text: the full notice on the first and last pages, a short one between. Text extractors and AI tools that read the text layer receive it. It puts no ink on the page.
5. **Writes rights metadata**: XMP Dublin Core rights, XMP Rights Management and the W3C TDMRep reservation (`tdm:reservation 1`).
6. **Verifies** the result. Standard mode does a short check. Verified mode adds re-encode, screenshot and greyscale reads of the copy ID and an appearance comparison. A failed check blocks the download.
7. **Records** the copy in a hash-chained register kept in your browser ("Your copies"). It holds the copy ID, date, mode, recipient, file names, SHA-256 of input and output, and certificate fingerprints, and exports to CSV and JSON.

"Flatten to pictures", under Advanced settings, instead turns each page into an image with the copy ID in its pixels. Text extraction then returns only the notice. OCR and vision models still read the pages, and accessibility and search are lost, so it is off by default.

"Found one of your copies somewhere?" reads the copy ID from a PDF, a page image or a screenshot and looks it up in the register. A match is evidence that a file derives from a particular issued copy. It is not proof of who shared it, or that it was uploaded anywhere.

## What the benchmark found

The AgentPoison Bench (`bench/`) drives the built app over twelve synthetic legal documents in every mode, then measures the outputs with eight independent PDF tools, OCR and pyHanko. The full tables are in [`docs/benchmark-results.md`](docs/benchmark-results.md). In short:

- Standard and Verified copies keep the text: every extractor recovers what it recovered from the original. Seven of the eight extractors also return the notice and copy ID. pymupdf4llm, a converter built to feed PDFs to language models, drops invisible text, so the notice doesn't reach pipelines that use it.
- The Cryptographic mode's encrypted document was refused by all eight engines, decrypted by pyHanko with the recipient's key, and carried a byte-identical signed original whose signature still validates. The wrapper exposes only its cover page.
- The copy ID was read from every output in every mode, from the PDF and from page 1 alone, and never from an unmarked original. Under heavy JPEG compression, small crops and greyscale it often isn't read. The bench also caught the detector returning a wrong ID in rare cases (a turned page, a destroyed mark); that was fixed and is described in the results.
- Keep-text copies differ from the original only by the faint copy-ID tint: 46–47 dB PSNR in PDFium on every page.
- No request left the machine in 48 runs.

Things that were **not tested**: Acrobat, Preview, Edge, Chrome, Firefox and phones as products, physical printing, screen readers, and any commercial AI service. These are listed in the results as manual checks.

## Using it

1. Open the site.
2. Enter your name or firm and the recipient.
3. Choose a mode. For Cryptographic, add the recipient's certificate: a `.cer` or `.p7b` they send you, or simply a signed email from them saved as `.eml`. Never import a private key; the app refuses `.p12` and `.pfx` files.
4. Drop in PDFs. Each copy downloads as `name.protected.pdf`, or `name.encrypted.pdf` for Cryptographic mode.

Before relying on these copies, read the limitations shown with each result and in [`docs/security-model.md`](docs/security-model.md). In particular:

- **Never file a protected copy with a court.** CM/ECF rejects encrypted PDFs and PDFs with attachments. File the original.
- **Don't use flattened copies for productions or anything with accessibility obligations.**
- **Tell recipients** that copies carry a notice and a copy ID. Disclosure strengthens the deterrent and answers any claim of concealment.

## Running it yourself

```bash
npm install
```

```bash
npm run dev        # local development
```

```bash
npm run build      # production build in dist/ (with the offline CSP)
```

```bash
npm run preview    # serve the production build locally
```

Serve the build; don't open `dist/index.html` from disk, because browsers block its scripts on `file://`. `.github/workflows/pages.yml` publishes it to GitHub Pages on pushes to `main`.

## Tests

```bash
npm test           # unit and integration tests, checked against OpenSSL, pyHanko, qpdf, Poppler, PDFium, MuPDF
```

```bash
npm run test:e2e   # the built app in Chromium (needs Playwright and a build)
```

Tests that need an external tool skip if it is missing. CI (`.github/workflows/ci.yml`) installs them all, so nothing skips there. The benchmark is described in [`docs/benchmark-methodology.md`](docs/benchmark-methodology.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Cryptographic protection](docs/cryptographic-protection.md)
- [PDF compatibility](docs/pdf-compatibility.md)
- [Security, privacy and legal model](docs/security-model.md)
- [Research findings and verdicts per technique](docs/research-findings.md)
- [Benchmark methodology](docs/benchmark-methodology.md) and [results](docs/benchmark-results.md)
- Earlier research: [AI behaviour and legal guardrails](docs/research-2026-12.md), [friction and deterrence](docs/research-2026-12-friction.md), [open-source projects](docs/research-2026-12-github.md)

## Command-line version (legacy)

`tools/harden.py` is the original Python script, built on PyMuPDF (AGPL). It converts text to vector outlines, prints the notice in the footer with a matching invisible text layer, and accepts Word files if LibreOffice is installed. It is not maintained alongside the web app and has none of the modes, verification or encryption described above.

```bash
pip install pymupdf
```

```bash
python tools/harden.py rogs.pdf --recipient "Smith & Jones LLP" --firm "Law Office of Jane Doe"
```

## Licence

MIT. See `LICENSE`.
