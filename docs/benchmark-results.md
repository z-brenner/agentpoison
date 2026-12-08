# AgentPoison Bench: results

Measured on 2026-12-07 on a 4-core Linux container, with the code in this repository at the commit that added this file. How each number is produced is in [`benchmark-methodology.md`](benchmark-methodology.md). The raw data is in `bench/results/`: `evaluation.json`, `app-runs.json` and `watermark.json`. The tables below are printed by `bench/summarize.py`.

Everything here is automated and was run. The last section lists the checks that need a person, a device or an account, all marked **not tested**. Nothing in this file reports how a commercial AI service responds, because none was called.

## Summary

| Question | Answer, as measured |
|---|---|
| Do Standard and Verified copies keep the text? | Yes. Every extractor recovers the same share of words as from the original. |
| Does the AI notice reach a text extractor? | 7 of 8 extractors return it on 12/12 fixtures. pymupdf4llm, built to feed PDFs to language models, drops invisible text and returns it on 1/12. |
| Do copies look the same? | Keep-text copies: 46.2–47.2 dB PSNR against the original in PDFium, at every page. The only change is the copy-ID tint, 1–3 levels out of 255. Flattened copies: 20.9–27.7 dB, softer text at high zoom. |
| Are tags and structure kept? | Keep-text copies keep the structure tree on every tagged fixture and pass `qpdf --check`. Flattened copies lose tags, as documented. |
| Does the Cryptographic copy keep the content from tools without the key? | All eight engines refused the encrypted document on 12/12 fixtures. The wrapper exposes only its cover page: 0% of the document's 6-word phrases. |
| Can the recipient open it? | pyHanko decrypted 12/12 with the recipient's key, and the decrypted copy extracts exactly like a Standard copy. Acrobat and other readers were **not tested** (see the last section). |
| What happens to a digitally signed PDF? | Cryptographic mode encrypts the signed original byte for byte, and its signature still validates after decryption. Standard and Verified copies break the signature, which is why the app asks first. |
| Can the copy ID be read back? | From every output in every mode, from all pages with the register and from page 1 alone. Never from an unmarked original. Limits under compression, cropping and greyscale are in the watermark section. |
| Did anything leave the machine? | No request to anything but the local test server in 48 app runs. |
| How long does it take? | Median 0.5 s per document for Standard and about 4 s with the verification checks, on this machine. |

## Problems the bench found, and what was done

Running the bench found four defects. They were fixed and the bench was run again; the numbers below are from the final run.

1. **A wrong copy ID, twice.** The first full watermark run gave one wrong ID in 720 marked reads, both blind and with the register: the vector mark on `letter.pdf`, page turned 180°, read as a different ID at distance 0. A stress run of 450 rotated reads then found a second case, a weak chance match (signal-to-noise 1.63) on a page turned 90°. In both, the detector returned the first reading that passed the CRC before it had tried the right orientation, and with a register it preferred that unregistered reading. The detector now always reads the half-turned picture as a check, stops early only on a strong reading, and gives no answer when two different IDs read equally well. Readings of registered IDs win over blind readings of IDs nobody issued. After the fix: 450 of 450 rotated reads correct in the stress run.
2. **A chance match on a destroyed mark.** The rerun gave one more wrong ID: image mark v2 under JPEG quality 40, where the real mark is gone, produced a chance CRC match at signal-to-noise 1.83. A blind reading is a 56-bit word checked only by a 16-bit CRC, and a full search tries a few thousand grids and alignments, so this is the expected failure of a blind read. Blind readings of IDs not in the register now need signal-to-noise 2.5. About 5% of correct blind reads in the benchmark were weaker; those are still matched with the register. The cost shows in the table below: blind reads of a 4×3-inch crop, which sit at signal-to-noise 1.7–2.4, are no longer accepted (v1 and v2: 6/6 before, 0/6 now), while reads with the register still succeed 6/6. The final run gave no wrong ID in 720 marked reads. The false-match bound printed with every reading is unchanged, and the app shows an unregistered reading as "possible copy … or a false reading".
3. **Valid copies refused on some systems.** On the CI runner, Verified and Cryptographic copies of keep-text documents failed the app's "pages look the same" check (24–28 dB) and were not saved. pdf.js drew the original's text with the system's subpixel (LCD) antialiasing and the copy's with greyscale. Any machine with subpixel text, such as Windows with ClearType, would have hit this, and flattened copies would have carried colour fringes. The app now renders with greyscale text everywhere, and CI forces subpixel text so this stays tested.
4. **Glyphs shifted in PDFium.** Drawing the copy-ID cells as many small tiles made PDFium, the engine in Chrome and Edge, re-rasterise glyphs crossing tile edges a fraction of a pixel off: 37–45 dB instead of 47, with up to 0.2% of pixels changed by more than 24 levels. It is invisible at reading size, but it is a real change. The cells of a page are now one path, shared by all pages of the same size, and a regression test renders with PDFium.

## Measurements

Evaluation run 2026-12-07T23:49:26Z, 12 fixtures, renders at 100 dpi, ledger of the true ID + 999 decoys.

Tools: pypdf 6.17.0, pdfplumber 0.11.10, pypdfium2 5.14.0, pymupdf 2.2, pymupdf4llm 2.2, pdftotext pdftotext version 24.02.0, mutool mutool version 1.23.10, qpdf qpdf version 11.9.0, tesseract tesseract 5.3.4, pyhanko 0.38.2, pdfjs-dist 6.5.438

### Word recovery by extractor (min–max across fixtures; scanned fixture excluded from text extractors)

| Extractor | Original | Standard | Verified | Verified, flattened | Cryptographic (wrapper) | Cryptographic, after the recipient decrypts |
|---|---|---|---|---|---|---|
| pypdf | 95%–100% | 95%–100% | 95%–100% | 0%–14% | 0%–23% | 95%–100% |
| pdfplumber | 81%–100% | 81%–100% | 81%–100% | 0%–14% | 0%–23% | 81%–100% |
| pdftotext | 100% | 100% | 100% | 0%–14% | 0%–23% | 100% |
| mutool | 86%–100% | 86%–100% | 86%–100% | 0%–14% | 0%–23% | 86%–100% |
| pymupdf | 95%–100% | 95%–100% | 95%–100% | 0%–14% | 0%–23% | 95%–100% |
| pdfium | 100% | 100% | 100% | 0%–14% | 0%–23% | 100% |
| pdfjs | 100% | 100% | 100% | 0%–14% | 0%–23% | 100% |
| pymupdf4llm | 93%–100% | 92%–100% | 92%–100% | 0%–14% | 0%–23% | 92%–100% |
| ocr-page1 | 52%–100% | 52%–100% | 52%–100% | 51%–100% | 0%–23% | n/a |

### Phrase recovery by extractor (share of the original's 6-word phrases found; min–max)

Word recovery counts words wherever they appear, so the protection notice and a cover page score a few percent even when none of the document's text is present. Phrase recovery does not.

| Extractor | Original | Standard | Verified | Verified, flattened | Cryptographic (wrapper) |
|---|---|---|---|---|---|
| pypdf | 44%–100% | 44%–100% | 44%–100% | 0% | 0% |
| pdfplumber | 71%–100% | 71%–100% | 71%–100% | 0% | 0% |
| pdftotext | 100% | 76%–100% | 76%–100% | 0% | 0% |
| mutool | 44%–100% | 44%–100% | 44%–100% | 0% | 0% |
| pymupdf | 44%–100% | 44%–100% | 44%–100% | 0% | 0% |
| pdfium | 44%–100% | 44%–100% | 44%–100% | 0% | 0% |
| pdfjs | 44%–100% | 44%–100% | 44%–100% | 0% | 0% |
| pymupdf4llm | 38%–100% | 38%–100% | 37%–100% | 0% | 0% |
| ocr-page1 | 100% | 45%–100% | 50%–100% | 39%–100% | 0% |

### Notice and copy ID in the extracted text (fixtures where present / total)

| Extractor | Standard | Verified | Verified, flattened | Cryptographic (wrapper) |
|---|---|---|---|---|
| pypdf | 12/12 | 12/12 | 12/12 | 12/12 |
| pdfplumber | 12/12 | 12/12 | 12/12 | 12/12 |
| pdftotext | 12/12 | 12/12 | 12/12 | 12/12 |
| mutool | 12/12 | 12/12 | 12/12 | 12/12 |
| pymupdf | 12/12 | 12/12 | 12/12 | 12/12 |
| pdfium | 12/12 | 12/12 | 12/12 | 12/12 |
| pdfjs | 12/12 | 12/12 | 12/12 | 12/12 |
| pymupdf4llm | 1/12 | 1/12 | 12/12 | 12/12 |

### Per fixture: fidelity, size, structure, copy ID

| Fixture | Mode | App result | App time | Size × | PSNR min (dB) | qpdf | Tagged | Copy ID, all pages + ledger | Copy ID, page 1 blind |
|---|---|---|---|---|---|---|---|---|---|
| accessible-pdfua.pdf | Standard | ready | 1.0 s | 1.72 | 46.79 | ok | True | read | read |
| accessible-pdfua.pdf | Verified | ready | 3.7 s | 1.72 | 46.79 | ok | True | read | read |
| accessible-pdfua.pdf | Verified, flattened | review | 4.0 s | 15.1 | 23.3 | ok | False | read | read |
| accessible-pdfua.pdf | Cryptographic (wrapper) | ready | 4.0 s | 2.1 | 46.79 | ok | True | read | read |
| contract.pdf | Standard | ready | 0.7 s | 1.65 | 47.17 | ok | True | read | read |
| contract.pdf | Verified | review | 3.9 s | 1.65 | 47.17 | ok | True | read | read |
| contract.pdf | Verified, flattened | review | 4.2 s | 46.34 | 20.89 | ok | False | read | read |
| contract.pdf | Cryptographic (wrapper) | review | 4.0 s | 1.96 | 47.17 | ok | True | read | read |
| dense-exhibit.pdf | Standard | ready | 1.2 s | 1.25 | 47.14 | ok | True | read | read |
| dense-exhibit.pdf | Verified | review | 4.2 s | 1.25 | 47.14 | ok | True | read | read |
| dense-exhibit.pdf | Verified, flattened | review | 3.9 s | 6.47 | 21.31 | ok | False | read | read |
| dense-exhibit.pdf | Cryptographic (wrapper) | review | 5.0 s | 1.57 | 47.15 | ok | True | read | read |
| digitally-signed.pdf | Standard | ready | 0.5 s | 1.58 | 46.2 | ok | True | read | read |
| digitally-signed.pdf | Verified | ready | 3.4 s | 1.58 | 46.2 | ok | True | read | read |
| digitally-signed.pdf | Verified, flattened | review | 3.5 s | 4.05 | 27.67 | ok | False | read | read |
| digitally-signed.pdf | Cryptographic (wrapper) | ready | 4.1 s | 2.74 | 46.2 | ok | True | read | read |
| financial-tables.pdf | Standard | ready | 0.6 s | 1.49 | 47.06 | ok | True | read | read |
| financial-tables.pdf | Verified | review | 3.6 s | 1.49 | 47.06 | ok | True | read | read |
| financial-tables.pdf | Verified, flattened | review | 3.8 s | 9.06 | 22.1 | ok | False | read | read |
| financial-tables.pdf | Cryptographic (wrapper) | review | 3.9 s | 1.85 | 47.05 | ok | True | read | read |
| interrogatories.pdf | Standard | ready | 0.7 s | 1.6 | 46.49 | ok | True | read | read |
| interrogatories.pdf | Verified | ready | 3.6 s | 1.6 | 46.48 | ok | True | read | read |
| interrogatories.pdf | Verified, flattened | review | 4.1 s | 18.26 | 23.3 | ok | False | read | read |
| interrogatories.pdf | Cryptographic (wrapper) | ready | 4.2 s | 1.92 | 46.48 | ok | True | read | read |
| letter.pdf | Standard | ready | 0.6 s | 1.73 | 47.02 | ok | True | read | read |
| letter.pdf | Verified | ready | 3.2 s | 1.73 | 47.02 | ok | True | read | read |
| letter.pdf | Verified, flattened | review | 4.0 s | 14.51 | 21.55 | ok | False | read | read |
| letter.pdf | Cryptographic (wrapper) | ready | 4.0 s | 2.1 | 47.02 | ok | True | read | read |
| multilingual.pdf | Standard | ready | 0.5 s | 1.52 | 46.58 | ok | True | read | read |
| multilingual.pdf | Verified | ready | 3.7 s | 1.52 | 46.58 | ok | True | read | read |
| multilingual.pdf | Verified, flattened | review | 3.7 s | 4.01 | 26.17 | ok | False | read | read |
| multilingual.pdf | Cryptographic (wrapper) | ready | 3.7 s | 1.79 | 46.57 | ok | True | read | read |
| requests-for-admission.pdf | Standard | ready | 0.5 s | 1.74 | 46.85 | ok | True | read | read |
| requests-for-admission.pdf | Verified | ready | 3.8 s | 1.74 | 46.85 | ok | True | read | read |
| requests-for-admission.pdf | Verified, flattened | review | 4.2 s | 20.71 | 22.36 | ok | False | read | read |
| requests-for-admission.pdf | Cryptographic (wrapper) | ready | 4.3 s | 2.15 | 46.85 | ok | True | read | read |
| requests-for-production.pdf | Standard | ready | 0.5 s | 1.74 | 46.84 | ok | True | read | read |
| requests-for-production.pdf | Verified | ready | 3.5 s | 1.74 | 46.84 | ok | True | read | read |
| requests-for-production.pdf | Verified, flattened | review | 4.2 s | 20.2 | 22.38 | ok | False | read | read |
| requests-for-production.pdf | Cryptographic (wrapper) | ready | 3.8 s | 2.15 | 46.84 | ok | True | read | read |
| scanned.pdf | Standard | ready | 0.5 s | 1.04 | 47.07 | ok | False | read | read |
| scanned.pdf | Verified | ready | 3.7 s | 1.04 | 47.07 | ok | False | read | read |
| scanned.pdf | Verified, flattened | ready | 4.2 s | 1.17 | 48.9 | ok | False | read | read |
| scanned.pdf | Cryptographic (wrapper) | ready | 4.1 s | 1.06 | 47.07 | ok | False | read | read |
| signature-image.pdf | Standard | ready | 0.5 s | 1.77 | 46.2 | ok | True | read | read |
| signature-image.pdf | Verified | ready | 3.6 s | 1.77 | 46.2 | ok | True | read | read |
| signature-image.pdf | Verified, flattened | review | 3.9 s | 4.92 | 27.67 | ok | False | read | read |
| signature-image.pdf | Cryptographic (wrapper) | ready | 3.9 s | 2.18 | 46.2 | ok | True | read | read |

### Unmarked originals (false positives)

- Ledger-assisted reads on 12 unmarked originals: 0 returned an ID.
- Blind reads of page 1 on 12 unmarked originals: 0 returned an ID. Largest grid SNR seen: 8.9.

### Cryptographic mode

- Payload refused by every engine: 12/12 fixtures (engines: pypdf, pdfplumber, pdftotext, mutool, pymupdf, pdfium, pdfjs, pymupdf4llm).
  - pypdf: `only Standard PDF encryption handler is available`
  - pdfplumber: `Unknown filter: param={'Filter': /'Adobe.PubSec', 'SubFilter': /'adbe.pkcs7.s5', 'V': 5, 'Length': 256, 'StmF': /'DefaultCryptFilter', 'StrF': /'DefaultCryptFil`
  - pdftotext: `Syntax Error: Couldn't find the 'Adobe.PubSec' security handler`
  - mutool: `error: cannot draw 'bench/out/crypto-keep/accessible-pdfua.payload.pdf'`
  - pymupdf: `Failed to open file 'bench/out/crypto-keep/accessible-pdfua.payload.pdf' as type pdf.`
  - pdfium: `Failed to load document (PDFium: Unsupported security scheme error).`
  - pdfjs: `UnknownErrorException: unknown encryption method`
  - pymupdf4llm: `Failed to open file 'bench/out/crypto-keep/accessible-pdfua.payload.pdf' as type pdf.`
- Decrypted by pyHanko with the recipient key: 12/12; handler /Adobe.PubSec /adbe.pkcs7.s5.
- Signed original inside the payload: byte-identical = True; signature [{'field': 'Signature1', 'intact': True, 'valid': True, 'coverage': 'ENTIRE_FILE', 'trusted': False}]
- Standard copy of digitally-signed.pdf: signatures [{'field': 'Signature1', 'intact': False, 'valid': True, 'coverage': 'UNCLEAR', 'trusted': False}]
- Verified copy of digitally-signed.pdf: signatures [{'field': 'Signature1', 'intact': False, 'valid': True, 'coverage': 'UNCLEAR', 'trusted': False}]

### App timing (Chromium, this machine)

| Mode | Median | Max |
|---|---|---|
| Standard | 0.5 s | 1.2 s |
| Verified | 3.7 s | 4.2 s |
| Verified, flattened | 4.0 s | 4.2 s |
| Cryptographic (wrapper) | 4.0 s | 5.0 s |

Requests to anything other than the local test server during all 48 runs: 0.

### Watermark robustness: page 1 of 6 fixtures at 200 dpi, correct reads / wrong IDs (register of 1000 IDs)

| Condition | v1, blind | v1, ledger | v2, blind | v2, ledger | vector, blind | vector, ledger |
|---|---|---|---|---|---|---|
| png-200dpi | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| screenshot-110dpi | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| screenshot-72dpi | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| jpeg-q90-150dpi | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| jpeg-q75-150dpi | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| jpeg-q60-150dpi | 6/6 | 6/6 | 5/6 | 6/6 | 6/6 | 6/6 |
| jpeg-q50-150dpi | 0/6 | 0/6 | 2/6 | 2/6 | 3/6 | 3/6 |
| jpeg-q40-150dpi | 0/6 | 0/6 | 0/6 | 0/6 | 4/6 | 5/6 |
| jpeg-q75-100dpi | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| crop-top-third | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| crop-4x3in | 0/6 | 6/6 | 0/6 | 6/6 | 5/6 | 6/6 |
| crop-3x2in | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| crop-2.5x1.5in | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 |
| grayscale-150dpi | 0/6 | 0/6 | 2/6 | 3/6 | 3/6 | 4/6 |
| grayscale-jpeg-q75 | 0/6 | 0/6 | 2/6 | 3/6 | 3/6 | 4/6 |
| rotate-90 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| rotate-180 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| skew-1.5deg | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| skew-3deg-jpeg75 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| print-scan-sim | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |

Wrong IDs in all 720 marked reads: 0.

Unmarked input: 340 reads, 0 blind and 0 register false matches. Grid SNR on unmarked input: median 2.485, max 26.128. SNR of correct reads: min 1.68, median 13.35.

| Mark | Pixels changed | Mean ΔE00 | 99th pct ΔE00 | Max ΔE00 |
|---|---|---|---|---|
| v1 | 33%–34% | 0.718–0.729 | 1.062–1.079 | 1.111 |
| v2 | 35%–36% | 0.704–0.718 | 1.087–1.104 | 1.147 |
| vector | 35% | 1.032–1.072 | 1.098–1.147 | 29.115 |

Known-grid reads of whole documents: interrogatories.pdf: correct (SNR 43); dense-exhibit.pdf: correct (SNR 23)

Blind detection time per page: median 1017 ms, 90th percentile 3605 ms, max 5810 ms.

### Notes on the tables

- **Word recovery** for the flattened and wrapper outputs is not zero because the notice and the cover page share common words with the documents. Phrase recovery, which counts the original's 6-word sequences, is 0% for both.
- **Phrase recovery below 100% on keep-text copies** is the extractor, not the copy: the same tools score the same on the originals (pypdf 44% on the two-column contract, for example). The exception is pdftotext on `dense-exhibit.pdf`, 100% on the original and 76% on the copy, where the notice text lands inside the 7.5 pt table's reading order and breaks some 6-word sequences. Every word is still recovered.
- **OCR phrase recovery** compares OCR of the copy with OCR of the original. On `multilingual.pdf`, where the English model misreads the Chinese, Russian, Arabic and Greek text, small differences change the misreadings, hence 45%. Word recovery by OCR is the same for originals and copies.
- **pymupdf4llm returns the notice on 1/12 keep-text copies** because it drops invisible text. On flattened copies and wrappers it returns the notice or cover text. On the scanned original, which has no text layer, it ran OCR itself (its log reports Tesseract); the extractor rows above exclude that fixture.
- **"review" in the app result column** is the app's own verdict. For keep-text copies it comes from the copy-ID robustness checks (page 1 alone after greyscale or at screen size, on dense pages). For flattened copies it comes from the appearance check (softer text). No check failed.
- **Size.** Keep-text copies add a fixed 25–35 KB per document (one page of copy-ID cells per page size, the notice and metadata), +62 KB on the dense exhibit. Flattened copies are 4–46× larger on text documents.
- **Signatures.** Standard and Verified copies of `digitally-signed.pdf` were made after confirming the app's warning; pyHanko reports the signature as no longer intact, as expected. In Cryptographic mode the signed original is encrypted unchanged.
- **Watermark crop limit.** The pattern repeats in tiles of 3.5 × 2 inches, about 2.4 × 5.5 tiles to a letter page. A 3×2-inch crop holds less than one whole tile and is not read. A 4×3-inch crop is read with the register, and blind only by the vector mark.
- **Greyscale** removes the colour component the marks rely on most. v1 (colour only) is never read after greyscale. v2 and the vector mark are read on the lighter pages and not on dense ones.
- **Vector mark visibility.** The tint changes 35% of pixels by a mean ΔE00 of 1.03–1.07, around the commonly quoted threshold of a just-noticeable difference, and it is faintly visible on close inspection at high zoom. The image marks are lower (0.70–0.73). The single large maximum (29) is 171 pixels (0.005%) of `interrogatories.pdf` page 1 at 200 dpi, where PDFium places a few glyph edges differently. It does not occur at 100, 150 or 300 dpi.
- **Timing** is from this 4-core container and indicative only. Detection times include the full four-orientation search on pages where no strong reading is found early.

## Manual checks: not tested

Nothing in this section has been run. Each check needs a person with the product, a device, or an account this project doesn't have. The status is recorded as **not tested** until someone runs it and writes down the version, date and result.

| Check | What to do | Status |
|---|---|---|
| Acrobat Reader, Windows | Open a Standard copy; print; check the notice is invisible and the pages unchanged | not tested |
| Acrobat Reader, Windows | Open a Cryptographic wrapper: does it go straight to the encrypted document? Decrypt with a `.p12` file and with a certificate in the Windows store | not tested |
| Acrobat Reader, macOS | Same as Windows, with a `.p12` file and the macOS keychain | not tested |
| Preview, macOS and iOS | Open a Standard copy and a wrapper (the wrapper should show its cover page and attachment) | not tested |
| Edge and Chrome as products, desktop and Android | Open a Standard copy; open a wrapper. The bench used PDF.js and PDFium as libraries, not the browsers | not tested |
| Firefox as a product | Same | not tested |
| Physical print and scan | Print a Standard copy on an office laser printer, scan at 300 dpi, read the copy ID in the app | not tested |
| Phone photo of a screen or print | Read the copy ID from a phone photograph | not tested |
| Screen readers (NVDA, JAWS, VoiceOver) | Read a Standard copy of `accessible-pdfua.pdf`; confirm the notice and the watermark are skipped and reading order is unchanged | not tested |
| ChatGPT, Claude, Gemini, Copilot | Upload a Standard copy and a wrapper; record what each says about the content and whether it mentions the notice | not tested |
| CM/ECF and state e-filing portals | Not to be tested with protected copies: file originals (see the security model) | n/a |

Earlier, informal tests of AI products are described in `docs/research-2026-12.md`, with dates and limits. They were run against an older version of the app and are not repeated here as results.
