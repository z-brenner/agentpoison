// pdf.js set-up shared by protection, verification and tracing. Fonts, CMaps,
// the WebAssembly decoders and ICC profiles are served from this site
// (scripts/copy-assets.mjs), never fetched from elsewhere.

import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const asset = (dir) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

export const pdfOptions = (bytes, password) => ({
  data: bytes.slice(),
  password,
  cMapUrl: asset('cmaps'),
  cMapPacked: true,
  standardFontDataUrl: asset('standard_fonts'),
  wasmUrl: asset('wasm'),
  iccUrl: asset('iccs'),
  isEvalSupported: false, // no eval() for PostScript functions
  enableXfa: false,
});

/** Opens a PDF. Throws an Error with a plain-language message. */
export async function openPdf(bytes, password) {
  const task = pdfjs.getDocument(pdfOptions(bytes, password));
  try {
    const doc = await task.promise;
    return { task, doc };
  } catch (err) {
    await task.destroy();
    if (err?.name === 'PasswordException') {
      const e = new Error('This PDF needs a password to open.');
      e.code = 'password';
      throw e;
    }
    const e = new Error('This file could not be read as a PDF.');
    e.code = 'unreadable';
    throw e;
  }
}

export async function renderPage(page, scale, intent = 'display') {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport, intent }).promise;
  return canvas;
}

export async function pageText(page) {
  const content = await page.getTextContent();
  return content.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
}

export const release = (canvas) => {
  canvas.width = canvas.height = 0;
};

export { pdfjs };
