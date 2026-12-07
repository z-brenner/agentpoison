// Unencrypted wrapper for a certificate-encrypted document.
//
// Measured in this repository (docs/pdf-compatibility.md): pdf.js, PDFium,
// Poppler, MuPDF, qpdf and pypdf all refuse to open a PDF whose /Encrypt uses
// the public-key handler, even when only its attachments are encrypted. So the
// encrypted document travels inside an ordinary, unencrypted PDF:
//
//   * Every reader opens the wrapper and shows a cover page that says who the
//     document is encrypted for and how to open it. AI tools and text
//     extractors get that page and nothing else.
//   * The encrypted document is an embedded file, marked as an encrypted
//     payload the way ISO 32000-2 §7.6.7 describes (AFRelationship
//     /EncryptedPayload, an /EP dictionary, and a hidden-view /Collection whose
//     /D names the payload as the initial document). A reader that understands
//     that structure can open the payload directly; others show the cover page.
//
// Whether Adobe Acrobat goes straight to the payload, or shows the cover page
// and needs one click on the attachment, has not been tested and is
// documented as such.

import {
  PDFDocument,
  PDFName,
  PDFString,
  PDFHexString,
  PDFHeader,
  StandardFonts,
  rgb,
} from '@cantoo/pdf-lib';
import { printable, wrap, breakable } from './text.js';

const pdfDate = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
};

/**
 * @param {object} o
 * @param {Uint8Array} o.payload          the encrypted PDF
 * @param {string} o.payloadName          file name shown in the attachments list
 * @param {string} o.title                document title (no extension)
 * @param {string} o.firm                 sender
 * @param {{label:string, sha256:string}[]} o.recipients
 * @param {string} o.copyId
 * @param {number} [o.pages]              page count of the enclosed document
 * @param {string} [o.notice]             AI notice, printed visibly on the cover
 * @returns {Promise<Uint8Array>}
 */
export async function buildWrapper(o) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.context.header = PDFHeader.forVersion(2, 0);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const page = doc.addPage([612, 792]);
  const left = 64;
  const width = 612 - left * 2;
  let y = 720;
  const ink = rgb(0.1, 0.1, 0.12);
  const quiet = rgb(0.35, 0.35, 0.38);

  const para = (text, { font = regular, size = 10.5, color = ink, gap = 6, indent = 0 } = {}) => {
    for (const line of wrap(printable(text, font), font, size, width - indent)) {
      page.drawText(line, { x: left + indent, y, size, font, color });
      y -= size * 1.35;
    }
    y -= gap;
  };

  para('Encrypted document', { font: bold, size: 20, gap: 4 });
  para(`${o.title}.pdf${o.pages ? `, ${o.pages} page${o.pages === 1 ? '' : 's'}` : ''}`, { size: 12, color: quiet, gap: 16 });

  para(`From ${o.firm}. Copy ${o.copyId}.`, { gap: 10 });
  para('Encrypted for the holder of:', { font: bold, gap: 2 });
  for (const r of o.recipients) {
    para(r.label, { indent: 12, gap: 0 });
    para(`SHA-256 ${breakable(r.sha256.replaceAll(':', ''), 16)}`, { font: mono, size: 8, color: quiet, indent: 12, gap: 6 });
  }
  y -= 8;

  para('How to open it', { font: bold, size: 13, gap: 4 });
  const steps = [
    'Open this file in Adobe Acrobat or the free Adobe Acrobat Reader, on a computer where your digital ID (the certificate listed above, with its private key) is installed.',
    `If the document does not open on its own, open the Attachments panel (the paperclip) and open "${o.payloadName}". Acrobat uses your digital ID to unlock it, and may ask you to choose the ID or enter its PIN.`,
    'Browsers, Preview, and most phone readers cannot open certificate-encrypted PDFs. They show only this page.',
  ];
  steps.forEach((s, i) => {
    page.drawText(`${i + 1}.`, { x: left, y, size: 10.5, font: bold, color: ink });
    para(s, { indent: 18, gap: 4 });
  });
  y -= 8;

  para('Why it is sent this way', { font: bold, size: 13, gap: 4 });
  para(
    'The document is encrypted to your certificate with AES-256. No password is stored in this file; only your private key can unlock it. Anyone, or any program, without that key sees only this page. Once you open it, it is an ordinary PDF on your computer.',
    { gap: 8 },
  );
  if (o.notice) {
    para('Notice', { font: bold, size: 13, gap: 4 });
    para(o.notice, { size: 9.5, gap: 8 });
  }
  para(
    'Court filing: do not file this file. Electronic filing systems reject PDFs that are encrypted or contain attachments.',
    { size: 9, color: quiet },
  );

  // ---- the encrypted payload ------------------------------------------------
  const ctx = doc.context;
  const now = new Date();
  const ef = ctx.stream(o.payload, {
    Type: 'EmbeddedFile',
    Subtype: 'application/pdf',
    Params: { Size: o.payload.length, ModDate: PDFString.of(pdfDate(now)) },
  });
  const efRef = ctx.register(ef);
  const filespec = ctx.obj({
    Type: 'Filespec',
    F: PDFString.of(o.payloadName.replace(/[^\x20-\x7e]/g, '_')),
    UF: PDFHexString.fromText(o.payloadName),
    Desc: PDFHexString.fromText(`Encrypted for ${o.recipients.map((r) => r.label).join('; ')}`),
    EF: { F: efRef, UF: efRef },
    AFRelationship: 'EncryptedPayload',
    EP: { Type: 'EncryptedPayload', Subtype: 'Adobe.PubSec' },
  });
  const fsRef = ctx.register(filespec);
  const catalog = doc.catalog;
  catalog.set(
    PDFName.of('Names'),
    ctx.obj({ EmbeddedFiles: { Names: [PDFHexString.fromText(o.payloadName), fsRef] } }),
  );
  catalog.set(PDFName.of('AF'), ctx.obj([fsRef]));
  catalog.set(
    PDFName.of('Collection'),
    ctx.obj({ Type: 'Collection', View: 'H', D: PDFHexString.fromText(o.payloadName) }),
  );
  catalog.set(PDFName.of('PageMode'), PDFName.of('UseAttachments'));

  doc.setTitle(`Encrypted: ${o.title}`, { showInWindowTitleBar: true });
  doc.setAuthor(o.firm);
  doc.setSubject(`Certificate-encrypted document, copy ${o.copyId}`);
  doc.setKeywords(['encrypted-payload', `copy-id-${o.copyId}`]);
  doc.setCreator(o.firm);
  doc.setProducer('AgentPoison');
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  doc.setLanguage('en');

  return doc.save({ useObjectStreams: false });
}
