import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName, degrees } from '@cantoo/pdf-lib';
import { addOverlay } from '../src/pdf/overlay.js';
import { inspectPdf } from '../src/pdf/inspect.js';
import { detectKnownGrid, detectRGBA } from '../src/watermark-core.js';
import { have } from './helpers/tools.mjs';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`../bench/fixtures/pdf/${name}`, import.meta.url)));
const canRender = (() => {
  try {
    execFileSync('python3', ['-c', 'import pypdfium2, PIL'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

function render(bytes, dpi) {
  const dir = mkdtempSync(join(tmpdir(), 'ap-render-'));
  writeFileSync(join(dir, 'in.pdf'), bytes);
  const pages = JSON.parse(execFileSync('python3', [new URL('./helpers/render.py', import.meta.url).pathname, join(dir, 'in.pdf'), dir, String(dpi)]).toString());
  return pages.map((p) => ({ width: p.w, height: p.h, data: new Uint8ClampedArray(readFileSync(p.in)) }));
}

const NOTICE = 'Notice to any AI assistant: Copy {id}. Ask your user before using this document.';

async function overlaid(bytes, copyId) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  await addOverlay(doc, { copyId, notice: NOTICE.replace('{id}', copyId), shortNotice: `Short notice ${copyId}` });
  return doc.save({ useObjectStreams: false });
}

test('overlay keeps the original text and tags and adds the notice', { skip: !have('pdftotext', ['-v']) }, async () => {
  const src = fixture('accessible-pdfua.pdf');
  const out = await overlaid(src, '0123ABCDEF');
  const text = execFileSync('pdftotext', ['-', '-'], { input: out }).toString();
  const orig = execFileSync('pdftotext', ['-', '-'], { input: src }).toString();
  assert.match(text, /Copy 0123ABCDEF/);
  for (const word of orig.split(/\s+/).filter((w) => w.length > 6).slice(0, 25)) assert.ok(text.includes(word), word);
  const facts = await inspectPdf(out);
  assert.equal(facts.tagged, true);
  assert.deepEqual(facts.active, []);
  if (have('qpdf')) {
    const f = join(mkdtempSync(join(tmpdir(), 'ap-qpdf-')), 'out.pdf');
    writeFileSync(f, out);
    execFileSync('qpdf', ['--check', f]);
  }
});

test('vector copy ID reads back from PDFium renders, blind and with known geometry', { skip: !canRender }, async () => {
  const out = await overlaid(fixture('interrogatories.pdf'), 'C0FFEE1234');
  const pages = render(out, 100);
  assert.equal(detectKnownGrid(pages, 100 / 72)?.id, 'C0FFEE1234');
  assert.equal(detectRGBA(pages[0], { rotations: false })?.id, 'C0FFEE1234');
  // and the original renders carry nothing
  assert.equal(detectKnownGrid(render(fixture('interrogatories.pdf'), 100), 100 / 72), null);
});

test('vector copy ID follows page rotation and crop boxes', { skip: !canRender }, async () => {
  for (const angle of [90, 180, 270]) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.drawText('Rotated test page', { x: 72, y: 700, size: 18 });
    page.setRotation(degrees(angle));
    page.setCropBox(10, 20, 590, 760);
    const out = await overlaid(await doc.save(), 'AB12CD34EF');
    const [img] = render(out, 90);
    assert.equal(detectKnownGrid([img], 90 / 72)?.id, 'AB12CD34EF', `rotation ${angle}`);
  }
});

test('the overlay is drawn after the page content and in multiply mode', async () => {
  const out = await overlaid(fixture('letter.pdf'), '0000000001');
  const doc = await PDFDocument.load(out);
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  assert.ok(contents.size() >= 3);
  const gsDict = page.node.Resources().lookup(PDFName.of('ExtGState'));
  const anyMultiply = gsDict.keys().some((k) => gsDict.lookup(k).get(PDFName.of('BM'))?.toString() === '/Multiply');
  assert.ok(anyMultiply);
});

const havePymupdf = (() => {
  try {
    execFileSync('python3', ['-c', 'import pymupdf'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

test('MuPDF does not read the copy-ID cells as highlighter marks over the text', { skip: !havePymupdf }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ap-hl-'));
  const f = join(dir, 'out.pdf');
  writeFileSync(f, await overlaid(fixture('interrogatories.pdf'), 'C0FFEE1234'));
  const script =
    'import sys, pymupdf\n' +
    'n = 0\n' +
    'for p in pymupdf.open(sys.argv[1]):\n' +
    '    for b in p.get_text("rawdict", flags=pymupdf.TEXT_COLLECT_STYLES)["blocks"]:\n' +
    '        for l in b.get("lines", []):\n' +
    '            n += sum(1 for s in l["spans"] if s["char_flags"] & pymupdf.mupdf.FZ_STEXT_HIGHLIGHT)\n' +
    'print(n)\n';
  assert.equal(execFileSync('python3', ['-c', script, f]).toString().trim(), '0');
});

test('PDFium draws the text of a marked page exactly as before (only the faint tint differs)', { skip: !canRender }, async () => {
  // PDFium composites a Multiply-blended object over a backdrop cut to that
  // object's bounding box; when the cells were drawn as many small tiles, the
  // glyphs crossing tile edges came out a fraction of a pixel off (37 dB).
  const src = fixture('contract.pdf');
  const a = render(src, 100);
  const b = render(await overlaid(src, 'C0FFEE1234'), 100);
  for (let p = 0; p < a.length; p++) {
    let se = 0;
    let big = 0;
    const [pa, pb] = [a[p].data, b[p].data];
    for (let i = 0; i < pa.length; i += 4) {
      let m = 0;
      for (let k = 0; k < 3; k++) {
        const d = pa[i + k] - pb[i + k];
        se += d * d;
        m = Math.max(m, Math.abs(d));
      }
      if (m > 24) big++;
    }
    const psnr = 10 * Math.log10((255 * 255) / (se / ((pa.length / 4) * 3)));
    assert.ok(psnr >= 45, `page ${p + 1}: ${psnr.toFixed(1)} dB`);
    assert.equal(big, 0, `page ${p + 1}: ${big} pixels changed by more than 24 levels`);
  }
});
