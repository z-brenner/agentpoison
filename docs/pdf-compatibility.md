# PDF compatibility

What each output opens in, what it keeps, and what was tested. The app produces one kind of output, the protected copy ("keep text"). The flattened and Cryptographic columns describe library options the app offered before version 0.3 and no longer does; they are kept because the measurements still describe that code. "Tested" means measured in this repository by automated tests or `bench/evaluate.py`. "Documented" means from the vendor's documentation, not tested here. Numbers are in `docs/benchmark-results.md`.

## Engines and readers

| Engine (products using it) | Protected copy (the app) | Flattened copy (library only) | Cryptographic: wrapper (library only) | Cryptographic: encrypted document (library only) |
|---|---|---|---|---|
| PDFium (Chrome, Edge, many Android viewers) | Opens; text, tags, copy ID: **tested** | Opens: **tested** | Opens, cover page: **tested** | Refused ("Unsupported security scheme"): **tested** |
| PDF.js (Firefox, many web viewers) | **Tested** | **Tested** | **Tested** | Refused ("unknown encryption method"): **tested** |
| Poppler (`pdftotext`, Evince, Okular) | **Tested** | **Tested** | **Tested** | Refused: **tested** |
| MuPDF (`mutool`, PyMuPDF, SumatraPDF) | **Tested** | **Tested** | **Tested** | Refused: **tested** |
| qpdf (structure check) | `--check` clean: **tested** | **Tested** | **Tested** | Refused: **tested** |
| pypdf, pdfplumber (Python pipelines) | **Tested** | **Tested** | **Tested** | Refused: **tested** |
| pyHanko | n/a | n/a | n/a | Decrypts with the recipient key: **tested** |
| Adobe Acrobat / Reader | Expected to open (ordinary PDF 1.7 or 2.0 objects): **not tested** | Not tested | Not tested | Documented: opens with the recipient's digital ID (AES-256 from v9; EC from XI). **Not tested** |
| Apple Preview / iOS (PDFKit) | Not tested | Not tested | Not tested | No public-key support found in documentation; expected to show nothing or an error. **Not tested** |
| Foxit, PDF-XChange | Not tested | Not tested | Not tested | Documented as supporting certificate security. **Not tested** |

Chrome, Edge and Firefox were not run as complete products. Their PDF engines (PDFium and PDF.js) were tested directly. The app itself runs in Chromium in the end-to-end tests and uses PDF.js for its own checks.

## What each output keeps

| Feature | Protected copy (the app) | Flattened (library only) | Cryptographic, after decryption (library only) |
|---|---|---|---|
| Page size, count, order, rotation, crop box | Kept (tested, including 90/180/270° rotation with a crop box) | Kept | Kept |
| Appearance | Kept. The copy-ID cells lower white by 1–3 levels out of 255. PSNR against the original is reported per fixture | Re-rendered as JPEG; softer at high zoom | As Standard |
| Text: select, search, copy | Kept | **Lost** (only the notice is text) | Kept, subject to the copy permission |
| Tags, reading order, `/Lang` (accessibility) | Kept (PDF/UA fixture tested) | **Lost** | Kept |
| Internal links, bookmarks | Kept | Lost | Kept |
| Web links (http, https, mailto) | Kept; they act only when clicked | Lost | Kept |
| Scripts, automatic actions, launch or submit actions, non-web links, media, attachments | **Removed** | Removed | Removed. The signed original may ride along inside the encryption |
| Form fields | Kept as fields (not re-tested for every field type) | Flattened into the picture | Kept |
| Digital signatures | **Invalidated**, after the app asks. See below | Invalidated | The signed original is attached unchanged inside the encryption; its signature validates (tested) |
| PDF/A claim | Not carried: TDMRep metadata is not PDF/A-valid | Not carried | Not carried (PDF/A forbids encryption) |
| PDF/UA | Tags kept; the overlay is an `/Artifact` | Lost | Kept |
| Printing | Normal | Normal | Normal, unless the sender turned printing off (advisory) |
| File size | A fixed 25–35 KB per document on the fixtures (+62 KB on the dense exhibit): one page of copy-ID cells per page size, plus the notice and metadata. That is 1.25–1.77× on these 35–250 KB files, and little on large ones | 4–46× on text documents (JPEG pages); 1.2× on a scan | 1.06–2.74× the original on the fixtures (the encrypted copy plus the cover document) |

## Signed PDFs

The app detects signature fields and certification signatures on input and stops to ask before marking such a file:

- **The app's protected copy:** the copy is written from a re-saved document, so its signatures no longer validate (pyHanko: `intact: false`, measured on the signed fixture). The dialog and report say this. Keep and send the signed original separately if the signature matters.
- **Cryptographic (library only):** the untouched original is attached inside the encrypted payload (`AFRelationship /Source`). The recipient gets a byte-identical copy whose signature validates (measured).

## Encrypted inputs

Password-protected inputs are refused, because the app won't strip someone else's encryption. Encrypt-for-recipients inputs (PubSec) can't be opened by the app at all.

## Court filing and productions

- **Do not file any AgentPoison output.** File the original. (CM/ECF also rejects encrypted PDFs and PDFs with attachments, which only the library's Cryptographic option produced.)
- **Flattened copies** fail text-searchability rules and are unsuitable for ESI productions under FRCP 34(b)(2)(E)(ii).
- **The app's protected copies** are ordinary searchable PDFs, but they carry an invisible notice and a copy ID. File the original.

Citations are in `docs/security-model.md`.

## Manual checks not done here

These need a person with the product. They are listed in `docs/benchmark-results.md` as "not tested":

- Acrobat on Windows and macOS: opening a Standard copy; opening the wrapper and whether it goes straight to the payload; decrypting with a `.p12` and with a Windows-store certificate; printing.
- Preview on macOS and iOS; Edge and Chrome on Android; Files on iOS.
- Printing to paper and scanning back, for copy-ID recovery.
- Screen readers (NVDA, JAWS, VoiceOver) on a Standard copy of the PDF/UA fixture.
