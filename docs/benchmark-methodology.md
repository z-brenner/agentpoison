# AgentPoison Bench: methodology

The bench measures what the app produces, with tools that are independent of the app. It runs on synthetic documents only. Automated measurements and manual checks are kept apart, and nothing is reported for a product or service that wasn't actually run.

## Fixtures

`bench/fixtures/generate.py` builds twelve synthetic legal documents with Typst, Pillow, pyHanko and OpenSSL. Output is deterministic: randomness is seeded and dates are fixed. Every party, case and figure in them is fictional. The generated files are committed in `bench/fixtures/pdf/` with a `manifest.json`.

| Fixture | What it exercises |
|---|---|
| `interrogatories.pdf` | Caption, definitions, numbered requests, answer lines; tagged |
| `requests-for-production.pdf`, `requests-for-admission.pdf` | Discovery requests; tagged |
| `contract.pdf` | Two-column 10 pt agreement; tagged |
| `letter.pdf` | Letterhead with colour, meet-and-confer letter; tagged |
| `dense-exhibit.pdf` | 180-row exception log at 7.5 pt; tagged |
| `financial-tables.pdf` | Shaded numeric tables |
| `multilingual.pdf` | English, Spanish, Russian, Chinese, Arabic (right-to-left), Greek |
| `scanned.pdf` | Noisy, slightly skewed 200 dpi greyscale scan, no text layer |
| `signature-image.pdf` | Drawn signatures (images), no digital signature |
| `digitally-signed.pdf` | Signature page signed with pyHanko and a test certificate |
| `accessible-pdfua.pdf` | The interrogatories exported by Typst as PDF/UA-1: structure tree, `/Lang`, PDF/UA claim |

## Step 1: drive the real app (`bench/run-app.mjs`)

The production build (`dist/`) is served on 127.0.0.1 and driven in Playwright's Chromium, exactly as a user would use it:

1. Fill in sender and recipient.
2. Pick the mode and the pages option.
3. For Cryptographic mode, import a test RSA certificate.
4. Drop each fixture and save the download, the app's JSON report and, for Cryptographic mode, the encrypted document by itself.

There are four configurations:

- Standard, keep text
- Verified, keep text
- Verified, flattened
- Cryptographic, keep text

That gives 48 runs. Each run records the wall time from drop to finished result, minus any time a dialog waited for a click. Every network request the page makes is recorded. The results go to `bench/results/app-runs.json`. Outputs go to `bench/out/`, which is not committed because it is regenerated on every run.

## Step 2: evaluate independently (`bench/evaluate.py`)

For each fixture, the original and each output are put through the following.

**Text extraction**, with eight tools:

- pypdf
- pdfplumber
- `pdftotext` (Poppler)
- `mutool draw -F txt` (MuPDF)
- PyMuPDF
- pypdfium2 (PDFium)
- PDF.js (`bench/pdfjs-text.mjs`)
- pymupdf4llm, which converts PDFs to Markdown for language models

Each extraction yields:

- **Word recovery:** the share of the original's word occurrences, as a multiset of lower-case words of 2+ characters, found in the extracted text. The reference is `pdftotext` on the original. For the scanned fixture, which has no text layer, the reference is Tesseract OCR of the original's page 1.
- **Phrase recovery:** the share of the original's distinct 6-word sequences found in the extracted text. This separates real content from common words that also appear on a cover page or in the notice.
- **Notice:** whether the AI notice and the copy ID come through.

**OCR:** Tesseract 5 (English model, one thread) on page 1 rendered at 200 dpi. This stands in for what a vision pipeline or a screenshot sees.

**Structure:**

- `qpdf --check`
- page count
- tagging: `/StructTreeRoot` and `/MarkInfo /Marked true`
- attachments and their relationships
- size relative to the original

**Fidelity:** every page is rendered with PDFium at 100 dpi, and the PSNR against the original's render is computed. 99 dB means identical.

**Copy ID:** read from the same renders in two ways:

- all pages pooled, given the page geometry, matching against a register of the true ID plus 999 random decoys (`detectKnownGrid`);
- page 1 alone, with no register and no geometry (`detectRGBA`).

The same two reads on the unmarked originals count false positives.

**Cryptographic mode:**

- What the eight extractors and OCR get from the wrapper, which is the file actually sent.
- Whether each engine refuses the encrypted document, with its error message.
- Decryption with pyHanko and the recipient's private key, followed by the full extraction and fidelity suite on the decrypted file (the recipient's view).
- For the signed fixture: whether the signed original inside is byte-identical, and pyHanko's validation of its signature.

The results go to `bench/results/evaluation.json`, and `bench/summarize.py` prints the tables used in `docs/benchmark-results.md`.

## Step 3: watermark robustness (`bench/watermark/run.py`)

Page 1 of six fixtures is rendered at 200 dpi and marked three ways:

- image watermark v1 (blue only);
- image watermark v2 (colour and brightness);
- the vector overlay, rendered by PDFium.

Twenty conditions are then applied:

- the 200 dpi PNG itself;
- screenshots at 110 and 72 dpi;
- JPEG at 150 dpi, quality 90, 75, 60, 50 and 40, and at 100 dpi, quality 75;
- crops: the top third, and windows of 4×3, 3×2 and 2.5×1.5 inches;
- greyscale, with and without JPEG;
- rotation by 90° and 180°;
- skews of 1.5°, and of 3° with JPEG;
- a simulated print and scan: 300 dpi, blur, brightness and contrast shifts, noise, slight rotation, back to 150 dpi, JPEG quality 85.

Each is read blind and with the 1000-ID register.

**Visibility:** CIEDE2000 colour difference between the marked and unmarked page, over the pixels the mark changed.

**False positives:** every page of every unmarked fixture, under six attacks, plus 20 synthetic textures (gradients, noise, stripes, checkerboards), read blind and with the register. The largest grid signal-to-noise ratio on unmarked input is recorded, to calibrate the SNR gate.

The results go to `bench/results/watermark.json`.

## How to read the numbers

- **Recovery is exposure, not protection.** Standard and Verified copies keep the text on purpose, so near-100% recovery is the intended result. Only the encrypted document's figures speak to confidentiality.
- **"Read" for the copy ID means the correct ID, not just any ID.** A wrong ID is reported as such. Earlier runs found some; they and the fixes are described in `docs/benchmark-results.md`.
- **A blind false-match bound is computed for every reading:** the number of trials divided by 2^16. A register-assisted bound is the number of trials × the number of IDs in the register × V(56,3) / 2^56, where V(56,3) = 29,317 is the number of 56-bit words within Hamming distance 3. Observing 0 false positives in n trials gives a 95% upper bound of about 3/n on the per-trial rate (the rule of three). It does not prove the rate is zero.
- **PSNR above about 40 dB** is generally invisible on text pages. The flattened copies' 21–28 dB comes mostly from re-rasterising text: anti-aliasing and JPEG ringing at glyph edges. It is visible as softness at high zoom, not at reading size. The app's own appearance check flags it.
- **Timing** is from one machine (a 4-core cloud container) and is indicative only.

## What is not measured

These are listed as manual checks in `docs/benchmark-results.md`, all marked **not tested**:

- Acrobat, Preview, Edge, Chrome or Firefox as complete products;
- iOS and Android;
- physical printing;
- screen readers;
- any commercial AI service: ChatGPT, Claude, Gemini, Copilot.

The bench never reports how an AI product responds, because no AI service was called. Earlier, informal tests of AI products are described in `docs/research-2026-12.md`, with their dates and limits.

## Reproducing

```bash
npm ci && npm run build
```

```bash
node bench/run-app.mjs          # step 1: 48 runs, about 2 minutes
```

```bash
python3 bench/evaluate.py       # step 2: needs poppler-utils, mupdf-tools, qpdf, tesseract-ocr
```

```bash
python3 bench/watermark/run.py  # step 3: CPU-heavy, about 30 minutes on 4 cores
```

```bash
python3 bench/summarize.py      # tables
```

The Python packages are pypdf, pdfplumber, pypdfium2, pymupdf, pymupdf4llm, pyhanko, numpy and Pillow, plus typst to regenerate fixtures. PyMuPDF and pymupdf4llm are AGPL-licensed. They are used here only as independent measuring tools and are not part of the app.
