# PDF compatibility

What each output opens in, what it keeps, and what was tested. The app produces one kind of output, the protected copy ("keep text"). The flattened column describes an option `src/protect.js` still has but the app doesn't offer. Certificate encryption was removed in version 0.3; its compatibility measurements are in the git history at commit 6d5fd43. "Tested" means measured in this repository by automated tests or `bench/evaluate.py`. "Documented" means from the vendor's documentation, not tested here. Numbers are in `docs/benchmark-results.md`.

## Engines and readers

| Engine (products using it) | Protected copy (the app) | Flattened copy (not in the app) |
|---|---|---|
| PDFium (Chrome, Edge, many Android viewers) | Opens; text, tags, copy ID: **tested** | Opens: **tested** |
| PDF.js (Firefox, many web viewers) | **Tested** | **Tested** |
| Poppler (`pdftotext`, Evince, Okular) | **Tested** | **Tested** |
| MuPDF (`mutool`, PyMuPDF, SumatraPDF) | **Tested** | **Tested** |
| qpdf (structure check) | `--check` clean: **tested** | **Tested** |
| pypdf, pdfplumber (Python pipelines) | **Tested** | **Tested** |
| Adobe Acrobat / Reader | Expected to open (ordinary PDF 1.7 or 2.0 objects): **not tested** | Not tested |
| Apple Preview / iOS (PDFKit) | Not tested | Not tested |

Chrome, Edge and Firefox were not run as complete products. Their PDF engines (PDFium and PDF.js) were tested directly. The app itself runs in Chromium in the end-to-end tests and uses PDF.js for its own checks.

## What each output keeps

| Feature | Protected copy (the app) | Flattened (not in the app) |
|---|---|---|
| Page size, count, order, rotation, crop box | Kept (tested, including 90/180/270° rotation with a crop box) | Kept |
| Appearance | Kept. The copy-ID cells lower white by 2–3 levels out of 255 (2, 2, 3 in red, green, blue; 1, 1, 3 before 0.5). PSNR against the original is reported per fixture | Re-rendered as JPEG; softer at high zoom |
| Text: select, search, copy | Kept | **Lost** (only the notice is text) |
| Tags, reading order, `/Lang` (accessibility) | Kept (PDF/UA fixture tested) | **Lost** |
| Internal links, bookmarks | Kept | Lost |
| Web links (http, https, mailto) | Kept; they act only when clicked | Lost |
| Scripts, automatic actions, launch or submit actions, non-web links, media, attachments | **Removed** | Removed |
| Form fields | Kept as fields (not re-tested for every field type) | Flattened into the picture |
| Digital signatures | **Invalidated**, after the app asks. See below | Invalidated |
| PDF/A claim | Not carried: TDMRep metadata is not PDF/A-valid | Not carried |
| PDF/UA | Tags kept; the overlay is an `/Artifact` | Lost |
| Printing | Normal | Normal |
| File size | A fixed 25–35 KB per document on the fixtures (+62 KB on the dense exhibit): one page of copy-ID cells per page size, plus the notice and metadata. That is 1.25–1.77× on these 35–250 KB files, and little on large ones | 4–46× on text documents (JPEG pages); 1.2× on a scan |

## Signed PDFs

The app detects signature fields and certification signatures on input and stops to ask before marking such a file:

- **The app's protected copy:** the copy is written from a re-saved document, so its signatures no longer validate (pyHanko: `intact: false`, measured on the signed fixture). The dialog and report say this. Keep and send the signed original separately if the signature matters.

## Encrypted inputs

Password-protected inputs are refused, because the app won't strip someone else's encryption. Certificate-encrypted inputs (PubSec) can't be opened by the app at all.

## Court filing and productions

- **Do not file any AgentPoison output.** File the original.
- **Flattened copies** fail text-searchability rules and are unsuitable for ESI productions under FRCP 34(b)(2)(E)(ii).
- **The app's protected copies** are ordinary searchable PDFs, but they carry an invisible notice and a copy ID. File the original.

Citations are in `docs/security-model.md`.

## Manual checks not done here

These need a person with the product. They are listed in `docs/benchmark-results.md` as "not tested":

- Acrobat on Windows and macOS: opening a protected copy; printing.
- Preview on macOS and iOS; Edge and Chrome on Android; Files on iOS.
- Printing to paper and scanning back, for copy-ID recovery.
- Screen readers (NVDA, JAWS, VoiceOver) on a protected copy of the PDF/UA fixture.
