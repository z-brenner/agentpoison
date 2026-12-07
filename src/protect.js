// Protects a PDF in one of three modes. Everything runs in this browser;
// nothing is uploaded.
//
//   Standard                 copy ID, AI notice and rights metadata, with a
//                            short check of the result. Deterrence and
//                            provenance, no recipient steps.
//   Compatibility Verified   the same copy, plus the extended checks in
//                            verify.js and a per-document report.
//   Cryptographic            the marked copy encrypted to recipients'
//                            certificates (PDF public-key security, AES-256)
//                            inside an unencrypted cover document.
//
// Pages are handled one of two ways:
//   original  "Keep text and structure": the copy ID is drawn over the
//             original pages as a vector pattern and the notice added as
//             invisible text. Text, tags, links and sharpness are kept.
//   image     "Flatten to pictures": each page is drawn to an image, the copy
//             ID written into the pixels, and the image placed on a page of
//             the same size, with the notice as the only text. Text
//             extraction then returns only the notice, but anyone with OCR
//             or a vision model can still read the pictures.

import { PDFDocument, StandardFonts, setTextRenderingMode, TextRenderingMode, AFRelationship } from '@cantoo/pdf-lib';
import { openPdf, renderPage, pageText, release } from './pdfjs.js';
import { embedWatermark, detectWatermark, detectWatermarkPages } from './watermark.js';
import { printable, wrap } from './pdf/text.js';
import { setMetadata } from './pdf/xmp.js';
import {
  DEFAULT_NOTICE,
  SHORT_NOTICE,
  newCopyId,
  fillNotice,
  preflight,
  markOriginal,
  packageForRecipients,
  checkEncrypted,
  inspectPdf,
  scanOutput,
  sha256Hex,
  ProtectError,
} from './protect-core.js';
import { verifyCopy, verifyWrapper } from './verify.js';
import { buildReport } from './report.js';

export { DEFAULT_NOTICE, fillNotice, newCopyId, ProtectError, inspectPdf };

const NOTICE_SIZE = 6;
const LEADING = 1.25;
const JPEG_QUALITY = 0.92;
const tick = () => new Promise((r) => setTimeout(r, 0));

const canvasToJpeg = (canvas) =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) return reject(new ProtectError('render', 'The browser could not draw this page.'));
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/jpeg',
      JPEG_QUALITY,
    );
  });

/**
 * "Flatten to pictures". Pages are stored as high-quality JPEG: pdf-lib
 * copies a JPEG as it is, but decodes a PNG in full and keeps every decoded
 * page in memory until the end, which crashed browsers on long documents.
 */
async function flatten(bytes, o) {
  let opened;
  try {
    opened = await openPdf(bytes);
  } catch (err) {
    throw new ProtectError(err.code ?? 'unreadable', err.code === 'password' ? 'This PDF is password protected. Remove the password and try again.' : err.message);
  }
  const { task, doc: src } = opened;
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const names = { firm: o.firm, recipient: o.recipient, copyId: o.copyId };
  const notice = fillNotice(o.noticeTemplate ?? DEFAULT_NOTICE, names);
  const full = printable(notice, font);
  const short = printable(fillNotice(SHORT_NOTICE, names), font);
  const margin = 36;
  const noticeLines = [];
  try {
    for (let n = 1; n <= src.numPages; n++) {
      const page = await src.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const canvas = await renderPage(page, o.dpi / 72, 'print');
      if (o.watermark !== false) embedWatermark(canvas, o.copyId, o.dpi / 72);
      const image = await out.embedJpg(await canvasToJpeg(canvas));
      release(canvas);
      page.cleanup();

      const outPage = out.addPage([base.width, base.height]);
      outPage.drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });
      const lines = wrap(n === 1 || n === src.numPages ? full : short, font, NOTICE_SIZE, base.width - margin * 2);
      noticeLines.push(lines);
      outPage.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
      lines.forEach((text, i) => outPage.drawText(text, { x: margin, y: base.height - margin - i * NOTICE_SIZE * LEADING, size: NOTICE_SIZE, font }));
      outPage.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
      o.onProgress?.(n, src.numPages);
      await tick();
    }
  } finally {
    await task.destroy();
  }
  setMetadata(out, { title: o.title, author: o.firm, rights: notice, keywords: `no-ai-processing copy-id-${o.copyId}` });
  if (o.attachOriginal) {
    await out.attach(o.attachOriginal.bytes, o.attachOriginal.name, {
      mimeType: 'application/pdf',
      description: 'The original document, byte for byte, so its digital signature can be checked.',
      afRelationship: AFRelationship.Source,
    });
  }
  return { bytes: await out.save({ useObjectStreams: false }), pages: out.getPageCount(), notice, noticeLines };
}

/** Optional legacy "lock": empty open password, copying and editing switched off. Advisory only. */
async function lock(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const key = crypto.getRandomValues(new Uint8Array(24));
  doc.encrypt({
    userPassword: '',
    ownerPassword: Array.from(key, (b) => b.toString(16).padStart(2, '0')).join(''),
    permissions: { printing: 'highResolution', copying: false, modifying: false, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: false },
  });
  key.fill(0);
  return doc.save({ useObjectStreams: false });
}

const baseName = (name) => name.replace(/\.pdf$/i, '');

/**
 * @param {Uint8Array} bytes   the original PDF
 * @param {object} o
 * @param {'standard'|'verified'|'cryptographic'} o.mode
 * @param {'original'|'image'} o.pages
 * @param {string} o.fileName
 * @param {string} o.firm
 * @param {string} [o.recipient]
 * @param {string} [o.noticeTemplate]
 * @param {number} [o.dpi]                     for flattened pages, default 200
 * @param {boolean} [o.watermark]              default true
 * @param {boolean} [o.lock]                   standard/verified only
 * @param {boolean} [o.acknowledgeSignature]   the user accepts that signatures will not validate on the copy
 * @param {{cert, label, sha256, warnings}[]} [o.certificates]   cryptographic only
 * @param {object} [o.permissions]             cryptographic only: {print, copy}
 * @param {(done:number,total:number)=>void} [o.onProgress]
 * @param {(stage:string)=>void} [o.onStage]
 */
export async function protect(bytes, o) {
  const mode = o.mode ?? 'standard';
  const pages = o.pages ?? 'original';
  const stage = (s) => o.onStage?.(s);
  stage('Inspecting the file');
  const facts = await inspectPdf(bytes);
  const notes = preflight(facts, { mode, pages, acknowledgeSignature: o.acknowledgeSignature });
  const copyId = newCopyId();
  const title = baseName(o.fileName ?? 'document');
  const attachOriginal = mode === 'cryptographic' && facts.signatures > 0 ? { bytes, name: `${title} (signed original).pdf` } : undefined;
  const common = { copyId, firm: o.firm, recipient: o.recipient, title, noticeTemplate: o.noticeTemplate, watermark: o.watermark, attachOriginal };

  stage(pages === 'image' ? 'Drawing pages' : 'Marking pages');
  const marked =
    pages === 'image'
      ? await flatten(bytes, { ...common, dpi: o.dpi ?? 200, onProgress: o.onProgress })
      : await markOriginal(bytes, common);

  stage('Checking the copy');
  const checks = await verifyCopy({
    original: bytes,
    output: marked.bytes,
    copyId,
    pages,
    watermark: o.watermark !== false,
    noticeLinesFirst: marked.noticeLines[0],
    extended: mode !== 'standard',
    inputFacts: facts,
    allowSourceOriginal: !!attachOriginal,
    onStage: stage,
  });

  let deliverable = marked.bytes;
  let encryptedOnly = null;
  let certificates = [];
  let suffix = 'protected';
  if (mode === 'cryptographic') {
    stage('Encrypting for the recipients');
    const pkg = await packageForRecipients(marked.bytes, {
      certificates: o.certificates,
      permissions: o.permissions,
      title,
      firm: o.firm,
      copyId,
      pages: marked.pages,
      notice: marked.notice,
    });
    // Phrases from the copy that must not appear in the encrypted file.
    const samples = [];
    try {
      const { task, doc } = await openPdf(marked.bytes);
      for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
        const t = await pageText(await doc.getPage(i));
        samples.push(...t.split(/(?<=[.;:])\s+/).filter((s) => s.length >= 24).slice(0, 4).map((s) => s.slice(0, 40)));
      }
      await task.destroy();
    } catch {
      /* the copy was checked above */
    }
    for (const c of checkEncrypted(pkg.encrypted, o.certificates.map((x) => x.cert), samples)) {
      checks.push({ group: 'encryption', ...c });
    }
    checks.push(...(await verifyWrapper(pkg.wrapper, pkg.encrypted)));
    deliverable = pkg.wrapper;
    encryptedOnly = { bytes: pkg.encrypted, sha256: await sha256Hex(pkg.encrypted), size: pkg.encrypted.length, name: `${title}.encrypted.pdf` };
    certificates = o.certificates.map((c) => ({ label: c.label, sha256: c.sha256, warnings: c.warnings ?? [] }));
    suffix = 'encrypted';
  } else if (o.lock) {
    stage('Locking');
    deliverable = await lock(marked.bytes);
    checks.push({ group: 'function', id: 'lock', label: 'Copy and edit restrictions', status: 'info', detail: 'Set, with no password needed to open. Some programs ignore these restrictions.' });
  }

  const outName = `${title}.${suffix}.pdf`;
  const report = buildReport({
    appVersion: o.appVersion,
    mode,
    pages,
    copyId,
    sender: o.firm,
    recipient: o.recipient,
    input: { name: o.fileName, size: bytes.length, sha256: await sha256Hex(bytes), pages: facts.pages, signed: facts.signatures > 0, tagged: facts.tagged },
    output: { name: outName, size: deliverable.length, sha256: await sha256Hex(deliverable) },
    encryptedOnly: encryptedOnly && { name: encryptedOnly.name, size: encryptedOnly.size, sha256: encryptedOnly.sha256 },
    certificates,
    notes,
    checks,
  });
  return { copyId, bytes: deliverable, name: outName, encryptedOnly, pages: marked.pages, notice: marked.notice, facts, report };
}

/**
 * Looks for a copy ID in a PDF or in a picture of a page (a screenshot, say).
 * @param {File} file
 * @param {{knownIds?: string[]}} [opts]  copy IDs from the ledger, for ledger-assisted matching
 * @returns {Promise<{id:string|null, how:string, detail?:object}>}
 */
export async function traceFile(file, opts = {}) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isPdf) {
    let opened;
    try {
      opened = await openPdf(bytes);
    } catch (err) {
      const facts = await inspectPdf(bytes).catch(() => null);
      if (facts?.encrypted?.filter === 'Adobe.PubSec') throw new Error('This is a certificate-encrypted document. Open it in Adobe Acrobat, then trace a screenshot or a saved copy of a page.');
      throw new Error(err.code === 'password' ? 'This PDF needs a password. Open it yourself and trace a screenshot of a page instead.' : 'This file could not be read as a PDF.');
    }
    const { task, doc } = opened;
    try {
      const limit = Math.min(doc.numPages, 6);
      for (let n = 1; n <= limit; n++) {
        const m = (await pageText(await doc.getPage(n))).match(/Copy(?: ID)?\s+([0-9A-F]{10})\b/);
        if (m) return { id: m[1], how: 'text' };
      }
      const meta = await doc.getMetadata().catch(() => null);
      const kw = String(meta?.info?.Keywords ?? '').match(/copy-id-([0-9A-F]{10})/);
      if (kw) return { id: kw[1], how: 'metadata' };
      const scale = 100 / 72;
      const canvases = [];
      for (let n = 1; n <= limit; n++) canvases.push(await renderPage(await doc.getPage(n), scale));
      let got = detectWatermarkPages(canvases, scale, opts);
      if (!got) got = detectWatermark(canvases[0], opts);
      canvases.forEach(release);
      return got ? { id: got.id, how: 'watermark', detail: got } : { id: null, how: '' };
    } finally {
      await task.destroy();
    }
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes]));
  } catch {
    throw new Error('This file is not a PDF or a picture the browser can open.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const got = detectWatermark(canvas, opts);
  release(canvas);
  return got ? { id: got.id, how: 'watermark', detail: got } : { id: null, how: '' };
}

export { scanOutput };
