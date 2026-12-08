// PDF public-key encryption (ISO 32000-2 §7.6.5, Filter /Adobe.PubSec,
// SubFilter /adbe.pkcs7.s5, V 5, crypt filter AESV3).
//
// The document is encrypted with a random 256-bit AES file key. The key is
// derived from a 20-byte seed that is sealed, inside CMS EnvelopedData, to
// each recipient's certificate. Without one of the matching private keys the
// file contents cannot be read; no password or key is stored in the file.
//
// Readers that implement this handler include Adobe Acrobat and Acrobat
// Reader. pdf.js (Firefox), PDFium (Chrome, Edge), Poppler, MuPDF, qpdf and
// pypdf do not: they refuse to open the file at all. See
// docs/cryptographic-protection.md and wrapper.js for how the app deals with
// that.

import {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFString,
  PDFHexString,
  PDFStream,
  PDFBool,
  PDFHeader,
} from '@cantoo/pdf-lib';
import { buildEnvelopedData, randomBytes } from '../crypto/cms.js';
import { concat, toHex } from '../crypto/der.js';

const subtle = () => globalThis.crypto.subtle;

// Table 24, ISO 32000-2. Bit values for the public-key handler.
export const PERM = {
  print: 1 << 2,
  modify: 1 << 3,
  copy: 1 << 4,
  annotate: 1 << 5,
  fillForms: 1 << 8,
  accessibility: 1 << 9,
  assemble: 1 << 10,
  printHighRes: 1 << 11,
  // ISO 32004: tolerate a missing PDF MAC. Set because this writer adds none.
  tolerateMissingMac: 1 << 12,
};

/**
 * @param {{print?:boolean, printHighRes?:boolean, copy?:boolean, modify?:boolean,
 *   annotate?:boolean, fillForms?:boolean, assemble?:boolean}} p
 */
export function permissionBits(p = {}) {
  let bits = PERM.accessibility | PERM.tolerateMissingMac; // never block screen readers
  if (p.print !== false) bits |= PERM.print;
  if (p.print !== false && p.printHighRes !== false) bits |= PERM.printHighRes;
  if (p.copy) bits |= PERM.copy;
  if (p.modify) bits |= PERM.modify;
  if (p.annotate !== false) bits |= PERM.annotate;
  if (p.fillForms !== false) bits |= PERM.fillForms;
  if (p.assemble) bits |= PERM.assemble;
  // Reserved bits set, and bit 1 set, as pyHanko does for Acrobat compatibility.
  return (bits | 0xffffe0c1) >>> 0;
}

const u32be = (v) => Uint8Array.of(v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);

/** ISO 32000-2 §7.6.5.3: file key = SHA-256(seed || each recipient blob [|| FF FF FF FF]). */
export async function deriveFileKey(seed, recipientBlobs, encryptMetadata = true) {
  const parts = [seed, ...recipientBlobs];
  if (!encryptMetadata) parts.push(Uint8Array.of(0xff, 0xff, 0xff, 0xff));
  return new Uint8Array(await subtle().digest('SHA-256', concat(...parts)));
}

async function aesEncrypt(key, data) {
  const iv = randomBytes(16);
  const out = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, key, data));
  return concat(iv, out);
}

const isType = (dict, ...names) => {
  const t = dict.get(PDFName.of('Type'));
  return t instanceof PDFName && names.includes(t.decodeText());
};

async function encryptStringsIn(obj, key, inSigDict = false) {
  if (obj instanceof PDFDict) {
    const sig = isType(obj, 'Sig', 'DocTimeStamp');
    for (const [name, value] of obj.entries()) {
      // Signature /Contents are never encrypted (ISO 32000-2 §7.6.2).
      if (sig && name === PDFName.of('Contents')) continue;
      const next = await encryptValue(value, key, sig);
      if (next !== value) obj.set(name, next);
    }
  } else if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const value = obj.get(i);
      const next = await encryptValue(value, key, inSigDict);
      if (next !== value) obj.set(i, next);
    }
  }
}

async function encryptValue(value, key, inSigDict) {
  if (value instanceof PDFString || value instanceof PDFHexString) {
    return PDFHexString.of(toHex(await aesEncrypt(key, value.asBytes())));
  }
  if (value instanceof PDFDict || value instanceof PDFArray) await encryptStringsIn(value, key, inSigDict);
  return value;
}

/**
 * Encrypts a complete PDF for a set of recipient certificates.
 * @param {Uint8Array} pdfBytes   an unencrypted PDF
 * @param {object[]} certs        parsed certificates (x509.js), assessed as usable
 * @param {object} [opts]
 * @param {object} [opts.permissions]   see permissionBits
 * @param {boolean} [opts.oaep]         RSAES-OAEP instead of PKCS#1 v1.5
 * @returns {Promise<{bytes:Uint8Array, recipients:number}>}
 */
export async function encryptPdfForRecipients(pdfBytes, certs, opts = {}) {
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  if (doc.isEncrypted) throw new Error('The document is already encrypted.');
  const context = doc.context;

  const seed = randomBytes(20);
  const perms = permissionBits(opts.permissions);
  const cms = await buildEnvelopedData(concat(seed, u32be(perms)), certs, { oaep: opts.oaep });
  const fileKeyBytes = await deriveFileKey(seed, [cms], true);
  seed.fill(0);
  const key = await subtle().importKey('raw', fileKeyBytes, 'AES-CBC', false, ['encrypt']);
  fileKeyBytes.fill(0);

  // Drop cross-reference and object streams copied from the source: the file is
  // rewritten with a classic cross-reference table and every object on its own.
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream && isType(obj.dict, 'XRef', 'ObjStm')) context.delete(ref);
  }

  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      await encryptStringsIn(obj.dict, key);
      obj.updateContents(await aesEncrypt(key, obj.getContents()));
    } else if (obj instanceof PDFString || obj instanceof PDFHexString) {
      context.assign(ref, await encryptValue(obj, key, false));
    } else {
      await encryptStringsIn(obj, key);
    }
  }

  const filter = context.obj({
    CFM: 'AESV3',
    AuthEvent: 'DocOpen',
    Length: 256,
  });
  filter.set(PDFName.of('Recipients'), context.obj([PDFHexString.of(toHex(cms))]));
  filter.set(PDFName.of('EncryptMetadata'), PDFBool.True);
  const encrypt = context.obj({
    Filter: 'Adobe.PubSec',
    SubFilter: 'adbe.pkcs7.s5',
    V: 5,
    Length: 256,
    StmF: 'DefaultCryptFilter',
    StrF: 'DefaultCryptFilter',
  });
  encrypt.set(PDFName.of('EncryptMetadata'), PDFBool.True);
  encrypt.set(PDFName.of('CF'), context.obj({}));
  encrypt.lookup(PDFName.of('CF'), PDFDict).set(PDFName.of('DefaultCryptFilter'), filter);
  context.trailerInfo.Encrypt = context.register(encrypt);
  const id = PDFHexString.of(toHex(randomBytes(16)));
  context.trailerInfo.ID = context.obj([id, id]);
  // Public-key handler V5 is part of PDF 2.0; pyHanko marks its output the same way.
  context.header = PDFHeader.forVersion(2, 0);

  const bytes = await doc.save({
    rewrite: true,
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  return { bytes, recipients: certs.length };
}

