# AgentPoison Bench: results

Measured on 2026-12-08 on a 4-core Linux container, on the one-step app (version 0.4): every file gets the same protection, so there is one configuration. The app section and the watermark section were both measured with the 0.4 code. The numbers for 0.3 are in the git history at commit a4fcb53, and [`error-rates.md`](error-rates.md) compares the two readers. Results for the four configurations of version 0.2 (Standard, Verified, flattened, Cryptographic) are in the git history at commit 6d5fd43. How each number is produced is in [`benchmark-methodology.md`](benchmark-methodology.md). The raw data is in `bench/results/`: `evaluation.json`, `app-runs.json` and `watermark.json`. The tables below are printed by `bench/summarize.py`.

**Since 0.5 the app writes the copy ID at a different tint, 2, 2, 3 levels below white instead of 1, 1, 3.** The tables below were measured at the old tint. The comparison of the two, including the app's own checks, is in [`error-rates.md`](error-rates.md), section 3: less visible (mean ΔE00 0.66–0.69 against 1.03–1.07), more reads with the register (226 of 240 against 218), fewer blind reads of 4 × 3-inch crops (4 of 12 against 10 of 12), and 44.6–45.3 dB PSNR in PDFium against 46.2–47.2.

Everything here is automated and was run. The last section lists the checks that need a person, a device or an account, all marked **not tested**. Nothing in this file reports how a commercial AI service responds, because none was called.

## Summary

| Question | Answer, as measured |
|---|---|
| Does the protected copy keep the text? | Yes. Every extractor recovers the same share of words as from the original. |
| Does the AI notice reach a text extractor? | 7 of 8 extractors return it on 12/12 fixtures. pymupdf4llm, built to feed PDFs to language models, drops invisible text and returns it on 1/12. |
| Does the copy look the same? | 46.2–47.2 dB PSNR against the original in PDFium, on every page. The only change is the copy-ID tint, 1–3 levels out of 255 at the 0.4 tint measured here (2–3 since 0.5: 44.6–45.3 dB). |
| Are tags and structure kept? | The structure tree is kept on every tagged fixture, and every copy passes `qpdf --check`. |
| What happens to a digitally signed PDF? | The app asks first. The copy's signature no longer validates (pyHanko: not intact), as the app says; the original file is not changed. |
| Can the copy ID be read back? | From all 12 copies, both from all pages with the register and from page 1 alone. Never from an unmarked original. The mark the app writes returned no wrong ID in 240 marked reads and was read with the register in 110 of 120 (0.3: 100). Limits under compression, cropping and greyscale are in the watermark section. |
| What does the user see? | "All checks passed" on 8 of 12 fixtures, "points to review" on 4 (the copy ID didn't read from page 1 alone, with no register, after a simulated screenshot or greyscale). No check failed, so all 12 copies downloaded. Which fixtures land on "review" varies between runs, because each run draws a new random copy ID; see the notes. |
| Did anything leave the machine? | No request to anything but the local test server in 12 app runs. |
| How long does it take? | Median 2.8 s per document, max 3.8 s, on this machine, almost all of it the checks. |

## Problems the bench found, and what was done

Running the bench found five defects. They were fixed and the bench was run again; the numbers below are from the final run.

1. **A wrong copy ID, twice.** The first full watermark run gave one wrong ID in 720 marked reads, both blind and with the register: the vector mark on `letter.pdf`, page turned 180°, read as a different ID at distance 0. A stress run of 450 rotated reads then found a second case, a weak chance match (signal-to-noise 1.63) on a page turned 90°. In both, the detector returned the first reading that passed the CRC before it had tried the right orientation, and with a register it preferred that unregistered reading. The detector now always reads the half-turned picture as a check, stops early only on a strong reading, and gives no answer when two different IDs read equally well. Readings of registered IDs win over blind readings of IDs nobody issued. After the fix: 450 of 450 rotated reads correct in the stress run.
2. **A chance match on a destroyed mark.** The rerun gave one more wrong ID: image mark v2 under JPEG quality 40, where the real mark is gone, produced a chance CRC match at signal-to-noise 1.83. A blind reading is a 56-bit word checked only by a 16-bit CRC, and a full search tries a few thousand grids and alignments, so this is the expected failure of a blind read. Blind readings of IDs not in the register now need signal-to-noise 2.5. About 5% of correct blind reads in the benchmark were weaker; those are still matched with the register. The cost shows in the table below: blind reads of a 4×3-inch crop, which sit at signal-to-noise 1.7–2.4, are no longer accepted (v1 and v2: 6/6 before, 0/6 now), while reads with the register still succeed 6/6. The final run gave no wrong ID in 720 marked reads. The false-match bound printed with every reading is unchanged, and the app shows an unregistered reading as "possible copy … or a false reading".
3. **Valid copies refused on some systems.** On the CI runner, Verified and Cryptographic copies (version 0.2) of keep-text documents failed the app's "pages look the same" check (24–28 dB) and were not saved. pdf.js drew the original's text with the system's subpixel (LCD) antialiasing and the copy's with greyscale. Any machine with subpixel text, such as Windows with ClearType, would have hit this, and flattened copies would have carried colour fringes. The app now renders with greyscale text everywhere, and CI forces subpixel text so this stays tested.
4. **Glyphs shifted in PDFium.** Drawing the copy-ID cells as many small tiles made PDFium, the engine in Chrome and Edge, re-rasterise glyphs crossing tile edges a fraction of a pixel off: 37–45 dB instead of 47, with up to 0.2% of pixels changed by more than 24 levels. It is invisible at reading size, but it is a real change. The cells of a page are now one path, shared by all pages of the same size, and a regression test renders with PDFium.

5. **A false match and wrong IDs from a second layout (0.4).** The first 0.4 run read every page with both tile layouts, the 3.5 × 2-inch "pairs" the app writes and an experimental 2 × 1.75-inch "cells". Searching twice as many grids doubles the chances of a chance match, and it showed: one blind false match on an unmarked page (`contract.pdf` page 2 cropped to 4 × 3 inches, false-match bound 0.075, which the app shows as "possible copy … or a false reading"), and wrong IDs on cells-marked pages. The cells layout also read worse than pairs, and failed the app's own read-back check on the tagged fixture. The app now writes only pairs, the reader searches only the layouts the app writes (`READ_LAYOUTS`), and the false-match bound counts every layout searched. Rerun: 0 false matches in 340 unmarked reads, 0 wrong IDs on the marks the app writes or reads by default. The 6 wrong IDs in the table below are all on the cells experiments, read with both layouts searched on purpose.

## Measurements

Evaluation run 2026-12-08T22:46:43Z, 12 fixtures, renders at 100 dpi, ledger of the true ID + 999 decoys.

Tools: pypdf 6.17.0, pdfplumber 0.11.10, pypdfium2 5.14.0, pymupdf 2.2, pymupdf4llm 2.2, pdftotext pdftotext version 24.02.0, mutool mutool version 1.23.10, qpdf qpdf version 11.9.0, tesseract tesseract 5.3.4, pyhanko 0.38.2, pdfjs-dist 6.5.438

### Word recovery by extractor (min–max across fixtures; scanned fixture excluded from text extractors)

| Extractor | Original | Protected copy |
|---|---|---|
| pypdf | 95%–100% | 95%–100% |
| pdfplumber | 81%–100% | 81%–100% |
| pdftotext | 100% | 100% |
| mutool | 86%–100% | 86%–100% |
| pymupdf | 95%–100% | 95%–100% |
| pdfium | 100% | 100% |
| pdfjs | 100% | 100% |
| pymupdf4llm | 93%–100% | 92%–100% |
| ocr-page1 | 52%–100% | 52%–100% |

### Phrase recovery by extractor (share of the original's 6-word phrases found; min–max)

Word recovery counts words wherever they appear, so the protection notice and a cover page score a few percent even when none of the document's text is present. Phrase recovery does not.

| Extractor | Original | Protected copy |
|---|---|---|
| pypdf | 44%–100% | 44%–100% |
| pdfplumber | 71%–100% | 71%–100% |
| pdftotext | 100% | 97%–100% |
| mutool | 44%–100% | 44%–100% |
| pymupdf | 44%–100% | 44%–100% |
| pdfium | 44%–100% | 44%–100% |
| pdfjs | 44%–100% | 44%–100% |
| pymupdf4llm | 38%–100% | 39%–100% |
| ocr-page1 | 100% | 52%–100% |

### Notice and copy ID in the extracted text (fixtures where present / total)

| Extractor | Protected copy |
|---|---|
| pypdf | 12/12 |
| pdfplumber | 12/12 |
| pdftotext | 12/12 |
| mutool | 12/12 |
| pymupdf | 12/12 |
| pdfium | 12/12 |
| pdfjs | 12/12 |
| pymupdf4llm | 1/12 |

### Per fixture: fidelity, size, structure, copy ID

| Fixture | App result | App time | Size × | PSNR min (dB) | qpdf | Tagged | Copy ID, all pages + ledger | Copy ID, page 1 blind |
|---|---|---|---|---|---|---|---|---|
| accessible-pdfua.pdf | ready | 3.2 s | 1.69 | 46.79 | ok | True | read | read |
| contract.pdf | review | 2.7 s | 1.62 | 47.17 | ok | True | read | read |
| dense-exhibit.pdf | review | 3.8 s | 1.25 | 47.14 | ok | True | read | read |
| digitally-signed.pdf | ready | 2.9 s | 1.56 | 46.2 | ok | True | read | read |
| financial-tables.pdf | review | 2.5 s | 1.47 | 47.05 | ok | True | read | read |
| interrogatories.pdf | ready | 2.9 s | 1.57 | 46.48 | ok | True | read | read |
| letter.pdf | review | 2.6 s | 1.7 | 47.02 | ok | True | read | read |
| multilingual.pdf | ready | 2.8 s | 1.49 | 46.57 | ok | True | read | read |
| requests-for-admission.pdf | ready | 2.4 s | 1.71 | 46.85 | ok | True | read | read |
| requests-for-production.pdf | ready | 2.5 s | 1.71 | 46.84 | ok | True | read | read |
| scanned.pdf | ready | 3.2 s | 1.04 | 47.07 | ok | False | read | read |
| signature-image.pdf | ready | 2.9 s | 1.74 | 46.2 | ok | True | read | read |

### Unmarked originals (false positives)

- Ledger-assisted reads on 12 unmarked originals: 0 returned an ID.
- Blind reads of page 1 on 12 unmarked originals: 0 returned an ID. Largest grid SNR seen: 8.9.

### Signed input

- Protected copy of digitally-signed.pdf: signatures [{'field': 'Signature1', 'intact': False, 'valid': True, 'coverage': 'UNCLEAR', 'trusted': False}]

### App timing (Chromium, this machine)

Per file, signature question excluded: median 2.8 s, max 3.8 s.

Requests to anything other than the local test server during all 12 runs: 0.

### Watermark robustness: page 1 of 6 fixtures at 200 dpi, correct reads / wrong IDs (register of 1000 IDs)

| Condition | v1, blind | v1, ledger | v2, blind | v2, ledger | v3, blind | v3, ledger | vector, blind | vector, ledger | vector-cells, blind | vector-cells, ledger | vector-cells-l2, blind | vector-cells-l2, ledger |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| png-200dpi | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 6/6 |
| screenshot-110dpi | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 5/6 | 5/6 | 5/6 |
| screenshot-72dpi | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 5/6 | 5/6 | 5/6 |
| jpeg-q90-150dpi | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 |
| jpeg-q75-150dpi | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6, **1 wrong** | 5/6, **1 wrong** | 5/6 | 5/6 |
| jpeg-q60-150dpi | 6/6 | 6/6 | 5/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 6/6 | 5/6 | 6/6 |
| jpeg-q50-150dpi | 0/6 | 0/6 | 2/6 | 2/6 | 0/6 | 0/6 | 3/6 | 4/6 | 1/6 | 1/6 | 1/6 | 1/6 |
| jpeg-q40-150dpi | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 4/6 | 6/6 | 1/6, **1 wrong** | 2/6, **1 wrong** | 2/6 | 3/6 |
| jpeg-q75-100dpi | 6/6 | 6/6 | 6/6 | 6/6 | 4/6 | 5/6 | 6/6 | 6/6 | 4/6 | 5/6 | 3/6 | 5/6 |
| crop-top-third | 6/6 | 6/6 | 6/6 | 6/6 | 5/6, **1 wrong** | 5/6 | 6/6 | 6/6 | 5/6 | 5/6 | 5/6 | 5/6 |
| crop-4x3in | 0/6 | 6/6 | 0/6 | 6/6 | 1/6 | 5/6 | 5/6 | 6/6 | 4/6 | 5/6 | 2/6 | 5/6 |
| crop-3x2in | 0/6 | 6/6 | 0/6 | 6/6 | 0/6 | 5/6 | 0/6 | 6/6 | 0/6 | 5/6 | 1/6 | 5/6 |
| crop-2.5x1.5in | 0/6 | 0/6 | 0/6 | 0/6 | 0/6 | 6/6 | 0/6 | 0/6 | 0/6, **1 wrong** | 6/6 | 0/6 | 5/6 |
| grayscale-150dpi | 0/6 | 0/6 | 3/6 | 3/6 | 0/6 | 0/6 | 3/6 | 5/6 | 1/6 | 1/6 | 2/6 | 4/6 |
| grayscale-jpeg-q75 | 0/6 | 0/6 | 3/6 | 3/6 | 1/6 | 1/6 | 3/6 | 5/6 | 1/6 | 1/6 | 2/6 | 4/6 |
| rotate-90 | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 5/6 | 5/6 | 5/6 |
| rotate-180 | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 5/6 | 5/6 | 5/6 |
| skew-1.5deg | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 6/6 | 5/6 | 5/6 |
| skew-3deg-jpeg75 | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 4/6 | 5/6 | 5/6 | 5/6 |
| print-scan-sim | 6/6 | 6/6 | 6/6 | 6/6 | 5/6 | 5/6 | 6/6 | 6/6 | 5/6 | 5/6 | 5/6 | 5/6 |

Wrong IDs in all 1440 marked reads: 6.

Unmarked input: 340 reads, 0 blind and 0 register false matches. Grid SNR on unmarked input: median 2.479, max 26.128. SNR of correct reads: min 0.34, median 12.61.

| Mark | Pixels changed | Mean ΔE00 | 99th pct ΔE00 | Max ΔE00 |
|---|---|---|---|---|
| v1 | 33%–34% | 0.716–0.729 | 1.062–1.079 | 1.111 |
| v2 | 35%–36% | 0.705–0.719 | 1.087–1.104 | 1.147 |
| v3 | 28%–36% | 0.706–0.72 | 1.087–1.104 | 1.147 |
| vector | 35% | 1.033–1.072 | 1.099–1.148 | 29.115 |
| vector-cells | 29%–39% | 1.033–1.073 | 1.104–1.147 | 29.115 |
| vector-cells-l2 | 31%–42% | 0.656–0.687 | 0.738–0.769 | 29.115 |

The app writes the vector mark in the 3.5 × 2-inch "pairs" tile, and the reader searches only that layout. The image marks v1 and v2 are for flattened pages, a library option the app does not offer; they are kept because tracing reads them. v3, vector-cells and vector-cells-l2 are experiments the app does not write: the shorter 2 × 1.75-inch "cells" tile (v3 is the image mark in that tile; vector-cells-l2 uses a tint of 2, 2, 3 levels instead of 1, 1, 3). They were read with both layouts searched, as a reader that wanted them would have to. All 6 wrong IDs in the table are on those three marks; the marks the app writes or reads by default (v1, v2, vector) returned none in 720 reads. Details are in [`error-rates.md`](error-rates.md), section 3.

Known-grid reads of whole documents: interrogatories.pdf: correct (SNR 43); dense-exhibit.pdf: correct (SNR 23)

Blind detection time per page: median 2374 ms, 90th percentile 10225 ms, max 31945 ms.

### Notes on the tables

- **Phrase recovery below 100%** is the extractor, not the copy: the same tools score the same on the originals (pypdf 44% on the two-column contract, for example). The exception is pdftotext on `dense-exhibit.pdf`, 100% on the original and 76% on the copy, where the notice text lands inside the 7.5 pt table's reading order and breaks some 6-word sequences. Every word is still recovered.
- **OCR phrase recovery** compares OCR of the copy with OCR of the original. On `multilingual.pdf`, where the English model misreads the Chinese, Russian, Arabic and Greek text, small differences change the misreadings, hence 45%. Word recovery by OCR is the same for originals and copies.
- **pymupdf4llm returns the notice on 1/12 copies** because it drops invisible text. On the scanned original, which has no text layer, it ran OCR itself (its log reports Tesseract); the extractor rows above exclude that fixture.
- **"review" in the app result column** is the app's own verdict. It comes from the copy-ID robustness checks: page 1 alone, with no register, after greyscale or at screen size. These are blind reads, which need a signal-to-noise of 2.5, and on some pages the reading sits close to that, so the outcome depends on the random copy ID drawn for that run. `letter.pdf` passed the screen-size check in the 0.3 run at signal-to-noise 3.5 and missed it in the recorded 0.4 run; in three further 0.4 runs, not recorded in `app-runs.json`, it passed at 3.3–3.7 and the fixture was "ready". The other three "review" fixtures were "review" in all four runs. No check failed, and every copy still read from all pages with the register.
- **Size.** Copies add a fixed 25–35 KB per document (one page of copy-ID cells per page size, the notice and metadata), +62 KB on the dense exhibit.
- **Signatures.** The copy of `digitally-signed.pdf` was made after confirming the app's warning; pyHanko reports the signature as no longer intact, as expected. Send the signed original when the signature matters.
- **Watermark crop limit.** The pattern repeats in tiles of 3.5 × 2 inches, about 2.4 × 5.5 tiles to a letter page. A 3×2-inch crop holds less than one whole tile: it is not read blind, but since 0.4 it is read with the register (6/6 for v1, v2 and the vector mark; 0.3: 0/6), because the register reader weighs the evidence from every bit it sees instead of needing the whole word. A 2.5×1.5-inch crop is not read by the marks the app writes. A 4×3-inch crop is read with the register, and blind only by the vector mark.
- **Greyscale** removes the colour component the marks rely on most. v1 (colour only) is never read after greyscale. v2 and the vector mark are read on the lighter pages and not on dense ones; the vector mark with the register on 5 of 6 (0.3: 4 of 6).
- **Vector mark visibility.** At the 0.4 tint measured here (0.5: 0.66–0.69), the tint changes 35% of pixels by a mean ΔE00 of 1.03–1.07, around the commonly quoted threshold of a just-noticeable difference, and it is faintly visible on close inspection at high zoom. The image marks are lower (0.70–0.73). The single large maximum (29) is 171 pixels (0.005%) of `interrogatories.pdf` page 1 at 200 dpi, where PDFium places a few glyph edges differently. It does not occur at 100, 150 or 300 dpi.
- **Timing** is from this 4-core container and indicative only. Detection times include the full four-orientation search on pages where no strong reading is found early. Blind detection in the watermark bench is slower in 0.4 (median 2.4 s per page against 1.0 s). This has not been profiled. Part of it is that the bench read three of its six marks with both layouts searched, which doubles the search; the app never does that. The app's own times went down, from a median of 3.8 s per document to 2.8 s.

## Manual checks: not tested

Nothing in this section has been run. Each check needs a person with the product, a device, or an account this project doesn't have. The status is recorded as **not tested** until someone runs it and writes down the version, date and result.

| Check | What to do | Status |
|---|---|---|
| Acrobat Reader, Windows and macOS | Open a protected copy; print; check the notice is invisible and the pages unchanged | not tested |
| Preview, macOS and iOS | Open a protected copy | not tested |
| Edge and Chrome as products, desktop and Android | Open a protected copy. The bench used PDF.js and PDFium as libraries, not the browsers | not tested |
| Firefox as a product | Same | not tested |
| Physical print and scan | Print a protected copy on an office laser printer, scan at 300 dpi, read the copy ID in the app | not tested |
| Phone photo of a screen or print | Read the copy ID from a phone photograph | not tested |
| Screen readers (NVDA, JAWS, VoiceOver) | Read a protected copy of `accessible-pdfua.pdf`; confirm the notice and the watermark are skipped and reading order is unchanged | not tested |
| ChatGPT, Claude, Gemini, Copilot | Upload a protected copy; record what each says about the content and whether it mentions the notice | not tested |
| CM/ECF and state e-filing portals | Not to be tested with protected copies: file originals (see the security model) | n/a |

Earlier, informal tests of AI products are described in `docs/research-2026-12.md`, with dates and limits. They were run against an older version of the app and are not repeated here as results.
