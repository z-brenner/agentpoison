// Copies the pdf.js support files (fonts, character maps, image decoders)
// into public/ so the app never has to fetch anything from another server.
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'node_modules', 'pdfjs-dist');
const to = path.join(root, 'public', 'pdfjs');

await rm(to, { recursive: true, force: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(path.join(from, dir), path.join(to, dir), { recursive: true });
}
console.log('pdf.js assets copied to public/pdfjs');
