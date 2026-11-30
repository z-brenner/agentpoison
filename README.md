# agentpoison

A small website that prepares a PDF for sending so that it is harder to feed into AI chat tools. It runs entirely in the browser. Files are never uploaded, and the built page carries a content security policy that refuses connections to any other server.

## What it does to a PDF

1. Draws every page to an image, which removes the text layer. Copy and paste, search, and text extraction find nothing from the original.
2. Places each image on a new page of the same size, shrunk about four percent to leave a clear band at the bottom.
3. Prints a notice and a unique copy ID in that band as real, visible text. A tool that extracts text from the file gets the notice and nothing else.
4. Writes the notice and copy ID into the file's metadata.
5. Records the copy ID, date, recipient, and file name in a list kept in the browser, which can be saved as a spreadsheet. If a copy leaks, the ID in its footer shows who received it.

## What it does not do

This is a speed bump and a notice, not a lock.

- An AI tool that reads the page as a picture can still read everything. Claude does this with PDFs. Anyone can also take a screenshot.
- Tools that read only a PDF's text get just the notice. OpenAI's help pages say consumer ChatGPT plans read PDF text only, but this has not been tested against ChatGPT.
- The notice asks an AI tool to stop. A user can tell the tool to carry on.
- Search and screen readers stop working on the protected copy, so keep the original.
- Word files are not supported. Save as PDF from Word first.

## Using it

Open the site, enter your name or firm and the recipient, and drop in one or more PDFs. Each protected copy downloads as `name.protected.pdf`. Open it and check every page before sending.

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

`tools/harden.py` is the original Python script. It converts text to vector outlines instead of images, accepts Word files if LibreOffice is installed, and adds owner-password encryption.

```
pip install pymupdf
python tools/harden.py rogs.pdf --recipient "Smith & Jones LLP" --firm "Law Office of Jane Doe"
```

PyMuPDF is licensed under the AGPL, which is why the website uses pdf.js and pdf-lib instead.

## Licenses

This project is MIT licensed. The website bundles [pdf.js](https://github.com/mozilla/pdf.js) under Apache 2.0 and [pdf-lib](https://github.com/Hopding/pdf-lib) under MIT.
