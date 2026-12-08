// Batch embed/detect over raw RGBA files, for bench/watermark/run.py.
// Reads a JSON job list on stdin and writes one JSON result per job on stdout.
import { readFileSync, writeFileSync } from 'node:fs';
import { embedRGBA, detectRGBA, detectKnownGrid } from '../../src/watermark-core.js';
import { PDFDocument } from '@cantoo/pdf-lib';
import { addOverlay } from '../../src/pdf/overlay.js';

const jobs = JSON.parse(readFileSync(0, 'utf8'));
const load = (f, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(readFileSync(f)) });

for (const job of jobs) {
  const t0 = performance.now();
  let result;
  try {
    if (job.op === 'embed') {
      const img = load(job.in, job.w, job.h);
      embedRGBA(img, job.id, job.pxPerPt, { version: job.version ?? 2 });
      writeFileSync(job.out, img.data);
      result = { ok: true };
    } else if (job.op === 'detect') {
      const got = detectRGBA(load(job.in, job.w, job.h), { knownIds: job.knownIds, rotations: job.rotations !== false, diagnostics: true, layouts: job.layouts });
      result = got.id ? { id: got.id, method: got.method, distance: got.distance, snr: got.snr, feature: got.feature, rotation: got.rotation, layout: got.layout, bound: got.falseMatchBound, maxSnr: got.maxSnr } : { id: null, maxSnr: got.maxSnr, trials: got.trials };
    } else if (job.op === 'overlayPdf') {
      // the "keep text and structure" path: vector copy ID over the original pages
      const doc = await PDFDocument.load(readFileSync(job.in), { updateMetadata: false });
      await addOverlay(doc, { copyId: job.id, notice: `Notice. Copy ${job.id}.`, shortNotice: `Copy ${job.id}.`, ...(job.layout ? { layout: job.layout } : {}), ...(job.tint ? { tint: job.tint } : {}) });
      writeFileSync(job.out, await doc.save({ useObjectStreams: false }));
      result = { ok: true };
    } else if (job.op === 'detectKnown') {
      const pages = job.pages.map((p) => load(p.in, p.w, p.h));
      const got = detectKnownGrid(pages, job.pxPerPt, { knownIds: job.knownIds, layouts: job.layouts });
      result = got ? { id: got.id, method: got.method, distance: got.distance, snr: got.snr, feature: got.feature, layout: got.layout, bound: got.falseMatchBound } : { id: null };
    }
  } catch (err) {
    result = { error: String(err?.message ?? err) };
  }
  process.stdout.write(JSON.stringify({ key: job.key, ms: Math.round(performance.now() - t0), ...result }) + '\n');
}
