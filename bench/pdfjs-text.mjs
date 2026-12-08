// Text extraction with PDF.js (the engine in Firefox and many web viewers),
// for bench/evaluate.py.  node bench/pdfjs-text.mjs file.pdf
// Prints JSON {ok, pages, text} or {ok:false, error}.
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const file = process.argv[2];
try {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), isEvalSupported: false, enableXfa: false, verbosity: 0 }).promise;
  const parts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    parts.push(tc.items.map((it) => (it.str ?? '') + (it.hasEOL ? '\n' : ' ')).join(''));
  }
  process.stdout.write(JSON.stringify({ ok: true, pages: doc.numPages, text: parts.join('\n') }));
  await doc.cleanup?.();
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: `${err?.name ?? 'Error'}: ${err?.message ?? err}`.slice(0, 200) }));
}
