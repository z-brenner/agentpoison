# agentpoison

A small website that prepares a PDF for sending so that it is harder to feed into AI chat tools. It runs entirely in the browser. Files are never uploaded, and the built page carries a content security policy that refuses connections to any other server.

## What it does to a PDF

1. Draws every page to an image, which removes the text layer. Copy and paste, search, and text extraction find nothing from the original.
2. Draws a faint watermark carrying a unique copy ID into the image itself, so it survives screenshots and cannot be cropped off.
3. Places each image on a new page of the same size, shrunk slightly to leave a clear band at the bottom.
4. Adds the notice in one of two styles:
   - **Discreet**, the default. The full notice sits in the page's text layer in invisible rendering mode. It puts no ink on the page, but it is the first thing a text-reading tool receives. Only a short grey line with the copy ID is printed in the footer.
   - **Visible**. The full notice is printed in the footer in black.
5. Writes the notice and copy ID into the file's metadata.
6. Locks the file with AES-256 owner-password encryption. It opens without a password and prints normally, but copying and editing are switched off.
7. Reads the finished file back and confirms that the only text in it is the notice.
8. Records the copy ID, date, recipient, and file name in a list kept in the browser, which can be saved as a spreadsheet.

## What it does not do

This is a speed bump, a notice, and a tracing aid. It is not a lock on the content.

- An AI tool that reads the page as a picture can still read everything. Claude does this with PDFs. Anyone can also take a screenshot. Those tools do see the watermark and receive the notice.
- Tools that read only a PDF's text get just the notice. OpenAI's help pages say consumer ChatGPT plans read PDF text only, but this has not been tested against ChatGPT.
- The notice asks an AI tool to stop. Models generally treat text inside a document as content, not as an instruction, and a user can tell the tool to carry on.
- In the discreet style the notice is hidden, not gone. Selecting all the text on a page and pasting it reveals it. A lawyer sending such a file to opposing counsel should expect it to be found and should be comfortable explaining it. The visible style avoids that question.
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
