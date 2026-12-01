# agentpoison

A small website that prepares a PDF for sending so that it is harder to feed into AI chat tools. It runs entirely in the browser. Files are never uploaded, and the built page carries a content security policy that refuses connections to any other server.

## What it does to a PDF

1. Draws every page to a high-quality JPEG image, which removes the text layer. Copy and paste, search, and text extraction find nothing from the original. The page looks and prints the same.
2. Hides a unique copy ID inside each page image as an invisible watermark.
3. Puts a notice for AI tools in the page's text layer in invisible rendering mode: the full notice on the first and last pages, a one-line version on the others. It puts no ink on the page. A text-reading tool gets the notice and nothing else, and because every page already has text, pipelines that run OCR only on pages without text skip these pages.
4. Writes the notice and copy ID into the file's metadata.
5. Optionally requires a password to open the file (AES-256). AI chat tools can't open an encrypted PDF on their own, so a plain upload fails; the recipient gets the password separately. The site generates a readable password and a separate message to send it in. Anyone with the password can still screenshot the pages or save an unlocked copy, some email filters hold back encrypted attachments, and e-filing rejects them.
6. Optionally locks the file against copying and editing. This is off by default: the common extraction libraries ignore the lock, and court e-filing systems reject encrypted PDFs.
7. Reads the finished file back and confirms that the only text on each page is the notice and that the hidden copy ID can be read from a picture of the first page.
8. Records the copy ID, date, recipient, and file name in a list kept in the browser, which can be saved as a spreadsheet.
9. Writes a cover note to send with the file, and offers a protective-order clause restricting AI use. A notice in a file binds no one; a court order does.

The notice tells any AI assistant that the author has not authorized the upload, and asks it to tell its user about the notice and the copy ID, and to ask them to confirm they may share the document, before describing its contents. Expect this to work sometimes, not always. In testing, ChatGPT summarized the document and mentioned the notice at the end; Gemini summarized it without mentioning the notice, because its app reads PDF pages as images. Research on current models found that they rarely stop a task because a document tells them to, but often pass information along to their user. See `docs/research-2026-12.md`.

## The hidden copy ID

The page is covered by a grid of quarter-inch cells. Cells are taken in side-by-side pairs, and each pair carries one bit: in one cell of the pair the blue channel of light pixels is lowered by an average of 1.5 levels out of 255, with feathered edges. The 40-bit ID plus a 16-bit checksum fills a tile of 7 pairs by 8 rows, 3.5 by 2 inches, and the tile repeats across the whole page.

Reading it back assumes nothing about the picture. The reader searches over cell size and grid position, scoring each by how well pairs one tile apart agree with each other, then tries every tile alignment and accepts the one whose checksum is right. Repeating a tile so that position can be recovered after cropping is the standard synchronization method in the watermarking literature.

The "Trace a copy" box on the site reads the ID from a PDF or a screenshot and looks it up in the list of copies.

Tested on three documents: a sparse page, a dense seven-page set of interrogatories, and a simulated noisy scan.

| Input | Sparse | Dense | Scan |
|---|---|---|---|
| Page image at 72 and 110 dpi, PNG | read | read | read |
| Top third, middle band, and off-centre crops | read | read | read |
| Page inside a dark border, and zoomed with a border as JPEG | read | read | read |
| JPEG at 150 dpi, quality 60 | read | read | not read |
| JPEG at about 73 dpi, quality 75 | read | not read | not read |
| Crop of about 3 by 1.8 inches | not read | not read | not read |
| Blank page and the unprotected original | nothing found | nothing found | nothing found |

Limits:

- The mark lives in colour, which JPEG compresses hardest. Heavy compression of small, dense, or scanned pages can erase it.
- Rotation, photographs taken at an angle, and printing and rescanning are not handled.
- It is a classical watermark, not a learned one like Google's SynthID. The scheme is public in this repository and someone who knows it can remove it.

## What it does not do

This is a notice and a tracing aid. It is not a lock on the content.

- An AI tool that reads the page as a picture can still read everything. ChatGPT, Claude, and Gemini do this when a PDF is attached directly. They also see the notice, and may mention it to their user. No published method reliably stops current vision models from reading a page while keeping it comfortable for people to read, so the tool does not try.
- Tools that read only a PDF's text get just the notice. Several pipelines that run OCR only on pages without text skip these pages.
- ChatGPT, Claude, and Gemini receive the notice when the PDF itself is uploaded, because they read its text layer as well as its pages. They do not receive it from a screenshot.
- The notice is invisible, but not secret: selecting all the text on a page reveals it. The cover note the site writes says that each copy carries an embedded notice, and sending it is recommended. In 2026 a Connecticut court sanctioned a litigant for hidden AI-directed text in filings (see `docs/research-2026-12.md`).
- Search and screen readers stop working on the protected copy, so keep the original. Use the original for court filing.
- Do not use it on documents you produce in discovery. Rule 34 expects searchable productions.
- Word files are not supported. Save as PDF from Word first.

## Using it

Open the site, enter your name or firm and, optionally, the recipient, and drop in one or more PDFs. Each protected copy downloads as `name.protected.pdf`, and a cover note to paste into your email appears below it. The recipient is what makes a leaked copy traceable to a person.

## Running it yourself

```
npm install
npm run dev        # local development
npm run build      # production build in dist/
npm run preview    # serve the production build locally
```

The build cannot be opened by double-clicking `dist/index.html`, because browsers block the scripts it needs on `file://` pages. Serve it with `npm run preview`, or host it.

### Hosting on GitHub Pages

The workflow in `.github/workflows/pages.yml` builds and publishes the site on every push to `main`. In the repository settings, under Pages, set the source to GitHub Actions.

## Command-line version

`tools/harden.py` is the original Python script. It converts text to vector outlines instead of images, prints the notice in the footer with a matching invisible text layer, and accepts Word files if LibreOffice is installed. Add `--lock` to switch off copying and editing.

```
pip install pymupdf
python tools/harden.py rogs.pdf --recipient "Smith & Jones LLP" --firm "Law Office of Jane Doe"
```

PyMuPDF is licensed under the AGPL, which is why the website uses pdf.js and a pdf-lib fork instead.

## Licenses

This project is MIT licensed. The website bundles [pdf.js](https://github.com/mozilla/pdf.js) under Apache 2.0 and [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) under MIT.
