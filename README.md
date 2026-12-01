# agentpoison

A small website that prepares a PDF for sending so that it is harder to feed into AI chat tools. It runs entirely in the browser. Files are never uploaded, and the built page carries a content security policy that refuses connections to any other server.

## What it does to a PDF

1. Draws every page to an image, which removes the text layer. Copy and paste, search, and text extraction find nothing from the original.
2. Hides a unique copy ID inside each page image as an invisible watermark.
3. Places each image on a new page of the same size, shrunk about two percent to leave a thin band at the bottom.
4. Puts the full notice in the page's text layer in invisible rendering mode. It puts no ink on the page, but it is the first thing a text-reading tool receives. A short grey line with the copy ID is printed in the band.
5. Writes the notice and copy ID into the file's metadata.
6. Locks the file with AES-256 owner-password encryption. It opens without a password and prints normally, but copying and editing are switched off.
7. Reads the finished file back and confirms that the only text in it is the notice and that the hidden copy ID can be read from a picture of the first page.
8. Records the copy ID, date, recipient, and file name in a list kept in the browser, which can be saved as a spreadsheet.

## The hidden copy ID

The page is divided into a 24 by 28 grid. Cells are taken in side-by-side pairs, and each pair carries one bit: in one cell of the pair the blue channel of light pixels is lowered by an average of 1.5 levels out of 255, with feathered edges. The 40-bit ID plus a 16-bit checksum is written six times across the page. Reading it back compares the average tint of the two cells in each pair, which is why it survives resizing, screenshots, and JPEG compression.

The "Trace a copy" box on the site reads the ID from a PDF or from a picture of a whole page, and looks it up in the list of copies.

Limits, from testing on a sample page:

- It read back from page images at 72, 110, and 150 dots per inch, from JPEG at quality 60, and from a loosely cropped screenshot.
- It did not read back from the top third of a page, or from a screenshot with a wide border of other content around the page. Crop a screenshot to the page edges first.
- It is a classical watermark, not a learned one like Google's SynthID. It is hidden from the eye, but the scheme is public in this repository and someone who knows it can remove it. Printing and rescanning has not been tested.

## What it does not do

This is a speed bump, a notice, and a tracing aid. It is not a lock on the content.

- An AI tool that reads the page as a picture can still read everything. Claude does this with PDFs. Anyone can also take a screenshot. Those tools receive the hidden notice but do not perceive the watermark.
- Tools that read only a PDF's text get just the notice. OpenAI's help pages say consumer ChatGPT plans read PDF text only, but this has not been tested against ChatGPT.
- The notice asks an AI tool to stop. Models generally treat text inside a document as content, not as an instruction, and a user can tell the tool to carry on.
- The notice is hidden, not gone. Selecting all the text on a page and pasting it reveals it. A lawyer sending such a file to opposing counsel should expect it to be found and should be comfortable explaining it.
- Search and screen readers stop working on the protected copy, so keep the original.
- Word files are not supported. Save as PDF from Word first.

## Using it

Open the site, enter your name or firm and the recipient, and drop in one or more PDFs. The recipient is optional but is what makes a leaked copy traceable. Each protected copy downloads as `name.protected.pdf`, with a preview and the result of the automatic check shown on the page.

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

`tools/harden.py` is the original Python script. It converts text to vector outlines instead of images, and accepts Word files if LibreOffice is installed.

```
pip install pymupdf
python tools/harden.py rogs.pdf --recipient "Smith & Jones LLP" --firm "Law Office of Jane Doe"
```

PyMuPDF is licensed under the AGPL, which is why the website uses pdf.js and a pdf-lib fork instead.

## Licenses

This project is MIT licensed. The website bundles [pdf.js](https://github.com/mozilla/pdf.js) under Apache 2.0 and [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) under MIT.
