// Checks a finished copy the way a recipient's software would see it, in this
// browser. Each check says what was measured; none of them is a statement
// about software that was not run here.
//
// Basic checks run in every mode. The extended set runs in Compatibility
// Verified mode.

import { openPdf, renderPage, pageText, release } from './pdfjs.js';
import { detectWatermark, detectWatermarkPages } from './watermark.js';
import { inspectPdf, scanOutput } from './pdf/inspect.js';

const check = (group, id, label, status, detail) => ({ group, id, label, status, detail });
const squash = (t) => t.replace(/\s+/g, '');
const words = (t) => t.split(/\s+/).filter((w) => w.length > 3);

function canvasTo(canvas, type, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), type, quality),
  );
}

async function reencode(canvas, { quality = 0.75, scale = 1, gray = false }) {
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  if (gray) ctx.filter = 'grayscale(1)';
  ctx.drawImage(canvas, 0, 0, w, h);
  const blob = await canvasTo(small, 'image/jpeg', quality);
  release(small);
  const bitmap = await createImageBitmap(blob);
  const out = document.createElement('canvas');
  out.width = bitmap.width;
  out.height = bitmap.height;
  out.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return out;
}

/** Mean absolute difference and PSNR between two canvases of the same page. */
function compare(a, b) {
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  const pa = a.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const pb = b.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let se = 0;
  let ae = 0;
  let big = 0;
  for (let i = 0; i < pa.length; i += 4) {
    let m = 0;
    for (let c = 0; c < 3; c++) {
      const d = pa[i + c] - pb[i + c];
      se += d * d;
      ae += Math.abs(d);
      if (Math.abs(d) > m) m = Math.abs(d);
    }
    if (m > 48) big++;
  }
  const n = (pa.length / 4) * 3;
  const mse = se / n;
  return {
    psnr: mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse),
    mad: ae / n,
    changed: big / (pa.length / 4),
    sizeMatch: Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1,
  };
}

/**
 * @param {object} p
 * @param {Uint8Array} p.original
 * @param {Uint8Array} p.output         the protected copy (unencrypted)
 * @param {string} p.copyId
 * @param {'image'|'original'} p.pages
 * @param {boolean} p.watermark
 * @param {string[]} p.noticeLinesFirst expected notice text on the first page
 * @param {boolean} p.extended
 * @param {object} p.inputFacts
 * @param {(stage:string)=>void} [p.onStage]
 * @returns {Promise<object[]>} checks
 */
export async function verifyCopy(p) {
  const checks = [];
  const t0 = performance.now();
  const outFacts = await inspectPdf(p.output);

  // Structure and safety
  const scan = await scanOutput(p.output, { allowSourceOriginal: p.allowSourceOriginal });
  checks.push(
    check('safety', 'active-content', 'No scripts, automatic actions or stray attachments', scan.ok ? 'pass' : 'fail', scan.ok ? `Checked every object in the file.${outFacts.links ? ` ${outFacts.links} web link(s) kept; they open only when clicked.` : ''}` : scan.problems.join('; ')),
  );
  checks.push(
    check('structure', 'reparse', 'Reads back with a second PDF parser (pdf-lib)', outFacts.readable ? 'pass' : 'fail', outFacts.readable ? `PDF ${outFacts.version}, ${outFacts.pages} page(s).` : 'pdf-lib could not parse the output.'),
  );

  let orig;
  let out;
  try {
    out = await openPdf(p.output);
  } catch (err) {
    checks.push(check('structure', 'pdfjs-open', 'Opens in pdf.js (Firefox’s PDF engine)', 'fail', err.message));
    return checks;
  }
  try {
    orig = await openPdf(p.original);
  } catch {
    orig = null;
  }
  try {
    const n = out.doc.numPages;
    checks.push(check('structure', 'pdfjs-open', 'Opens in pdf.js (Firefox’s PDF engine)', 'pass', `${n} page(s).`));
    if (orig) {
      const same = orig.doc.numPages === n;
      checks.push(check('fidelity', 'page-count', 'Same number of pages', same ? 'pass' : 'fail', `${orig.doc.numPages} before, ${n} after.`));
      let sizeBad = 0;
      for (let i = 1; i <= Math.min(n, orig.doc.numPages); i++) {
        const a = (await orig.doc.getPage(i)).getViewport({ scale: 1 });
        const b = (await out.doc.getPage(i)).getViewport({ scale: 1 });
        if (Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5) sizeBad++;
      }
      checks.push(check('fidelity', 'page-size', 'Every page keeps its size and orientation', sizeBad ? 'fail' : 'pass', sizeBad ? `${sizeBad} page(s) changed size.` : 'Page sizes and orientation match, so the copy prints at the same size.'));
    }

    // Notice
    p.onStage?.('Reading the text back');
    const first = await out.doc.getPage(1);
    const firstText = await pageText(first);
    const lastText = n > 1 ? await pageText(await out.doc.getPage(n)) : firstText;
    const noticeHere = (t) => squash(t).includes(squash(p.noticeLinesFirst.join(' ')).slice(0, 80));
    checks.push(check('notice', 'notice-text', 'AI notice is in the text layer of the first and last page', noticeHere(firstText) && noticeHere(lastText) ? 'pass' : 'fail', 'Text extraction returns the notice; it puts no ink on the page.'));

    // Text and search
    if (p.pages === 'original' && orig) {
      let before = [];
      let after = '';
      const limit = Math.min(n, 60);
      for (let i = 1; i <= limit; i++) {
        before = before.concat(words(await pageText(await orig.doc.getPage(i))));
        after += ` ${await pageText(await out.doc.getPage(i))}`;
      }
      const afterSet = new Set(words(after));
      const kept = before.length ? before.filter((w) => afterSet.has(w)).length / before.length : 1;
      checks.push(check('function', 'text-kept', 'Original text can still be selected and searched', kept >= 0.99 ? 'pass' : kept >= 0.95 ? 'warn' : 'fail', `${(kept * 100).toFixed(1)}% of words found in the copy${n > limit ? ` (first ${limit} pages)` : ''}.`));
    } else if (p.pages === 'image') {
      checks.push(check('function', 'text-kept', 'Original text can still be selected and searched', 'info', 'No, by design: pages are pictures. Only the notice is extractable.'));
    }

    // Accessibility
    if (p.pages === 'original') {
      const keptTags = !p.inputFacts.tagged || outFacts.tagged;
      checks.push(check('accessibility', 'tags', 'Tags for screen readers', keptTags ? 'pass' : 'fail', p.inputFacts.tagged ? (outFacts.tagged ? 'The structure tree is kept; the added marks are artifacts.' : 'Tags were lost.') : 'The original was not tagged; nothing to keep.'));
    } else {
      checks.push(check('accessibility', 'tags', 'Tags for screen readers', p.inputFacts.tagged ? 'warn' : 'info', p.inputFacts.tagged ? 'The original was tagged; flattened pages are not.' : 'The original was not tagged.'));
    }

    // Copy ID
    if (p.watermark) {
      p.onStage?.('Reading the copy ID back');
      const scale = 100 / 72;
      const canvases = [];
      const sample = Math.min(n, p.extended ? 6 : 2);
      for (let i = 1; i <= sample; i++) canvases.push(await renderPage(await out.doc.getPage(i), scale));
      const pooled = detectWatermarkPages(canvases, scale);
      const pooledOk = pooled?.id === p.copyId;
      checks.push(check('provenance', 'mark-known', 'Copy ID reads back from the pages', pooledOk ? 'pass' : 'fail', pooledOk ? `Read from ${sample} page(s) at 100 dpi; signal-to-noise ${pooled.snr.toFixed(1)}.` : 'Not read.'));
      if (p.extended) {
        const blind = detectWatermark(canvases[0], { rotations: false });
        checks.push(check('provenance', 'mark-blind', 'Copy ID reads from a picture of page 1 alone, with no other information', blind?.id === p.copyId ? 'pass' : 'warn', blind?.id === p.copyId ? `Signal-to-noise ${blind.snr.toFixed(1)}.` : 'Not read without help; the page may be mostly dark or very full. Reading from several pages still works.'));
        for (const [id, label, o] of [
          ['mark-jpeg', 'after JPEG compression (quality 75)', { quality: 0.75 }],
          ['mark-screen', 'from a screen-size copy (half size, JPEG 85)', { quality: 0.85, scale: 0.55 }],
          ['mark-gray', 'after conversion to grayscale', { quality: 0.85, gray: true }],
        ]) {
          const c = await reencode(canvases[0], o);
          const got = detectWatermark(c, { rotations: false });
          release(c);
          checks.push(check('provenance', id, `Copy ID reads ${label}`, got?.id === p.copyId ? 'pass' : 'warn', got?.id === p.copyId ? `Signal-to-noise ${got.snr.toFixed(1)}.` : 'Not read from page 1 after this change.'));
        }
      }
      canvases.forEach(release);
    }

    // Visual fidelity
    if (p.extended && orig) {
      p.onStage?.('Comparing pages with the original');
      const limit = Math.min(n, 30);
      let worst = { psnr: Infinity, page: 0 };
      let sizeMismatch = 0;
      for (let i = 1; i <= limit; i++) {
        const a = await renderPage(await orig.doc.getPage(i), 1.5, 'print');
        const b = await renderPage(await out.doc.getPage(i), 1.5, 'print');
        const r = compare(a, b);
        if (!r.sizeMatch) sizeMismatch++;
        if (r.psnr < worst.psnr) worst = { ...r, page: i };
        release(a);
        release(b);
      }
      // Thresholds from the benchmark (docs/benchmark-results.md): keep-text
      // copies differ only by the tint; flattened ones also by JPEG and
      // resampling at text edges.
      const pass = p.pages === 'original' ? 40 : 26;
      const warn = p.pages === 'original' ? 34 : 22;
      const status = sizeMismatch ? 'fail' : worst.psnr >= pass ? 'pass' : worst.psnr >= warn ? 'warn' : 'fail';
      checks.push(
        check('fidelity', 'appearance', 'Pages look the same as the original (print rendering, 108 dpi)', status,
          `Worst page ${worst.page}: PSNR ${Number.isFinite(worst.psnr) ? worst.psnr.toFixed(1) : '∞'} dB, ${(worst.changed * 100).toFixed(2)}% of pixels visibly different${n > limit ? ` (first ${limit} pages compared)` : ''}.`),
      );
    }
  } finally {
    await out.task.destroy();
    if (orig) await orig.task.destroy();
  }
  checks.push(check('info', 'time', 'Checks took', 'info', `${((performance.now() - t0) / 1000).toFixed(1)} s in this browser.`));
  return checks;
}

/**
 * Checks of a certificate-encrypted copy's wrapper in this browser: it opens,
 * shows the cover page, and carries the encrypted document unchanged.
 */
export async function verifyWrapper(wrapper, encrypted) {
  const checks = [];
  const scan = await scanOutput(wrapper, { allowEmbeddedPayload: true });
  checks.push(check('safety', 'wrapper-active', 'Cover document carries no scripts, actions or links', scan.ok ? 'pass' : 'fail', scan.ok ? 'One attachment: the encrypted document.' : scan.problems.join('; ')));
  let opened;
  try {
    opened = await openPdf(wrapper);
  } catch (err) {
    checks.push(check('structure', 'wrapper-open', 'Cover page opens in pdf.js', 'fail', err.message));
    return checks;
  }
  try {
    const text = await pageText(await opened.doc.getPage(1));
    checks.push(check('structure', 'wrapper-open', 'Cover page opens in pdf.js', /Encrypted document/i.test(text) ? 'pass' : 'fail', 'Readers that cannot decrypt show the cover page and its instructions.'));
    const atts = await opened.doc.getAttachments();
    let same = false;
    for (const [id] of atts ?? []) {
      const bytes = await opened.doc.getAttachmentContent?.(id);
      if (bytes && bytes.length === encrypted.length && bytes.every((v, i) => v === encrypted[i])) same = true;
    }
    checks.push(check('structure', 'wrapper-payload', 'Encrypted document is attached unchanged', same ? 'pass' : 'fail', same ? `${(encrypted.length / 1024).toFixed(0)} KB.` : 'The attachment does not match.'));
  } finally {
    await opened.task.destroy();
  }
  return checks;
}
