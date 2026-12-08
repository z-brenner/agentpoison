// Reads a PDF's structure, without rendering it, to learn what protecting it
// would disturb: signatures, tags, forms, attachments, scripts, PDF/A or
// PDF/UA claims, encryption. Used before protecting a file (to warn) and
// after (to confirm the output carries nothing active).

import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFArray,
  PDFBool,
  PDFRawStream,
  PDFStream,
  PDFRef,
  PDFString,
  PDFHexString,
  decodePDFRawStream,
} from '@cantoo/pdf-lib';

const latin1 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
};

const name = (v) => (v instanceof PDFName ? v.decodeText() : null);

// Action types and keys that make a PDF do something when opened, viewed or
// clicked. AgentPoison output must contain none of them. A web link (a URI
// action with an http, https or mailto address) is not among them: it does
// nothing unless the reader clicks it, and readers ask first. It is kept, and
// counted in `links`. A URI action with any other scheme is active.
const ACTIVE_ACTIONS = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'ImportData',
  'GoToR',
  'GoToE',
  'Rendition',
  'Movie',
  'Sound',
  'RichMediaExecute',
  'Hide',
  'SetOCGState',
  'Trans',
  'GoTo3DView',
]);
export const SAFE_URI = /^\s*(?:https?:\/\/|mailto:)/i;

/** The address of a URI action, decoded, or null. */
export function uriOf(dict) {
  const u = dict.lookup(PDFName.of('URI'));
  return u instanceof PDFString || u instanceof PDFHexString ? u.decodeText() : null;
}

const ACTIVE_SUBTYPES = new Set(['RichMedia', '3D', 'Movie', 'Sound', 'Screen', 'FileAttachment']);

function streamText(stream) {
  try {
    if (stream instanceof PDFRawStream) return latin1(decodePDFRawStream(stream).decode());
    if (stream instanceof PDFStream) return latin1(stream.getContents());
  } catch {
    /* undecodable: treated as absent */
  }
  return '';
}

function xmpFacts(xml) {
  const pick = (re) => xml.match(re)?.[1] ?? null;
  const attrOrElem = (ns, prop) =>
    pick(new RegExp(`${ns}:${prop}\\s*=\\s*["']([^"']+)["']`)) ?? pick(new RegExp(`<${ns}:${prop}>\\s*([^<]+?)\\s*</${ns}:${prop}>`));
  const part = attrOrElem('pdfaid', 'part');
  const conformance = attrOrElem('pdfaid', 'conformance');
  return {
    pdfa: part ? `PDF/A-${part}${conformance ? conformance.toLowerCase() : ''}` : null,
    pdfua: attrOrElem('pdfuaid', 'part') ? `PDF/UA-${attrOrElem('pdfuaid', 'part')}` : null,
    tdmReservation: attrOrElem('tdm', 'reservation'),
  };
}

/**
 * Looks through every object in a loaded document.
 * @returns {{findings: {kind:string, detail:string}[], signatures:number, embeddedFiles:{name:string}[],
 *   fonts:number, images:number, links:number}}
 */
function walk(doc) {
  const findings = [];
  const add = (kind, detail) => findings.push({ kind, detail });
  let signatures = 0;
  let fonts = 0;
  let images = 0;
  let links = 0;
  const embeddedFiles = [];
  const checkUri = (dict, where) => {
    if (name(dict.get(PDFName.of('S'))) !== 'URI') return;
    if (SAFE_URI.test(uriOf(dict) ?? '')) links++;
    else add('action', `link to a non-web address (${where})`);
  };
  const nested = (v, where, depth) => {
    if (depth > 32) return;
    if (v instanceof PDFDict) {
      checkUri(v, where);
      for (const [, x] of v.entries()) if (!(x instanceof PDFRef)) nested(x, where, depth + 1);
    } else if (v instanceof PDFArray) {
      for (let i = 0; i < v.size(); i++) if (!(v.get(i) instanceof PDFRef)) nested(v.get(i), where, depth + 1);
    }
  };

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : null;
    if (!dict) continue;
    const type = name(dict.get(PDFName.of('Type')));
    const subtype = name(dict.get(PDFName.of('Subtype')));
    const s = name(dict.get(PDFName.of('S')));
    const where = `object ${ref.objectNumber}`;

    if (type === 'Font') fonts++;
    if (subtype === 'Image' && obj instanceof PDFStream) images++;
    if (type === 'Sig' || type === 'DocTimeStamp' || dict.has(PDFName.of('ByteRange'))) signatures++;
    if (s && ACTIVE_ACTIONS.has(s)) add('action', `${s} action (${where})`);
    if (obj instanceof PDFDict) nested(dict, where, 0);
    if (dict.has(PDFName.of('JS'))) add('javascript', `script (${where})`);
    if (dict.has(PDFName.of('AA'))) add('trigger', `additional actions (${where})`);
    if (subtype && ACTIVE_SUBTYPES.has(subtype) && type !== 'XObject') add('media', `${subtype} annotation or media (${where})`);
    if (type === 'Filespec' || dict.has(PDFName.of('EF'))) {
      const fname = dict.lookup(PDFName.of('UF')) ?? dict.lookup(PDFName.of('F'));
      embeddedFiles.push({
        name: fname instanceof PDFString || fname instanceof PDFHexString ? fname.decodeText() : '(unnamed)',
        ref: ref.toString(),
        relationship: name(dict.get(PDFName.of('AFRelationship'))),
      });
    }
  }
  const catalog = doc.catalog;
  if (catalog.has(PDFName.of('OpenAction'))) add('trigger', 'an action that runs when the file opens');
  const names = catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  if (names?.has(PDFName.of('JavaScript'))) add('javascript', 'document-level scripts');
  const acro = catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (acro?.has(PDFName.of('XFA'))) add('xfa', 'an XFA form');
  return { findings, signatures, embeddedFiles, fonts, images, links };
}

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<object>} facts about the file; `readable:false` when it could not be parsed
 */
export async function inspectPdf(bytes) {
  const raw = latin1(bytes.subarray(0, Math.min(bytes.length, 1024)));
  const tail = latin1(bytes);
  const header = raw.match(/%PDF-(\d\.\d)/)?.[1] ?? null;
  const revisions = (tail.match(/%%EOF/g) ?? []).length;
  const facts = {
    readable: false,
    version: header,
    revisions,
    pages: 0,
    encrypted: null,
    signatures: 0,
    certified: false,
    tagged: false,
    lang: null,
    forms: 0,
    embeddedFiles: [],
    active: [],
    pdfa: null,
    pdfua: null,
    tdmReservation: null,
    hasText: false,
    images: 0,
    size: bytes.length,
  };

  let doc;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch {
    // Unparseable here. A raw look still catches the facts that matter most.
    facts.encrypted = /\/Encrypt\s/.test(tail) ? { filter: tail.match(/\/Filter\s*\/(\w+)[^>]*\/(?:V|R)\s/)?.[1] ?? 'unknown' } : null;
    facts.signatures = (tail.match(/\/ByteRange\s*\[/g) ?? []).length;
    return facts;
  }
  facts.readable = true;

  const enc = doc.context.lookupMaybe(doc.context.trailerInfo.Encrypt, PDFDict);
  if (enc) {
    facts.encrypted = {
      filter: name(enc.get(PDFName.of('Filter'))),
      subFilter: name(enc.get(PDFName.of('SubFilter'))),
      // Standard security with an empty open password opens without asking.
      // That cannot be told without trying the password, which pdf.js does later.
    };
    facts.pages = doc.getPageCount();
    facts.signatures = (tail.match(/\/ByteRange\s*\[/g) ?? []).length;
    return facts; // strings and streams are encrypted: nothing more is reliable
  }

  facts.pages = doc.getPageCount();
  const w = walk(doc);
  facts.signatures = w.signatures;
  facts.embeddedFiles = w.embeddedFiles;
  facts.active = w.findings;
  facts.hasText = w.fonts > 0;
  facts.images = w.images;
  facts.links = w.links;

  const catalog = doc.catalog;
  const perms = catalog.lookupMaybe(PDFName.of('Perms'), PDFDict);
  facts.certified = !!perms?.has(PDFName.of('DocMDP'));
  const mark = catalog.lookupMaybe(PDFName.of('MarkInfo'), PDFDict);
  const marked = mark?.get(PDFName.of('Marked'));
  facts.tagged = marked instanceof PDFBool && marked.asBoolean() && catalog.has(PDFName.of('StructTreeRoot'));
  const lang = catalog.lookup(PDFName.of('Lang'));
  facts.lang = lang instanceof PDFString || lang instanceof PDFHexString ? lang.decodeText() : null;
  const acro = catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const fields = acro?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  facts.forms = fields ? fields.size() : 0;

  const meta = catalog.lookup(PDFName.of('Metadata'));
  if (meta instanceof PDFStream) Object.assign(facts, xmpFacts(streamText(meta)));
  return facts;
}

/**
 * Active-content scan of a finished, unencrypted output file.
 * @param {Uint8Array} bytes
 * @param {{allowEmbeddedPayload?: boolean, allowSourceOriginal?: boolean}} [opts]
 *   allowEmbeddedPayload: the encrypted-document wrapper carries exactly one attachment, marked as an
 *   encrypted payload; allowSourceOriginal: an encrypted copy may carry the signed original (AFRelationship /Source)
 * @returns {Promise<{ok:boolean, problems:string[]}>}
 */
export async function scanOutput(bytes, opts = {}) {
  const problems = [];
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    return { ok: false, problems: [`the output could not be parsed: ${err?.message ?? err}`] };
  }
  const w = walk(doc);
  for (const f of w.findings) problems.push(f.detail);
  const payloads = w.embeddedFiles.filter((f) => f.relationship === 'EncryptedPayload');
  const sources = w.embeddedFiles.filter((f) => f.relationship === 'Source');
  if (opts.allowEmbeddedPayload) {
    if (w.embeddedFiles.length !== 1 || payloads.length !== 1) problems.push('the wrapper must carry exactly one encrypted payload');
  } else if (opts.allowSourceOriginal) {
    if (w.embeddedFiles.length > 1 || w.embeddedFiles.length !== sources.length) problems.push('only the signed original may be attached');
  } else if (w.embeddedFiles.length) {
    problems.push(`${w.embeddedFiles.length} embedded file(s)`);
  }
  // No object may point outside the file.
  const text = latin1(bytes);
  if (/\/(?:Launch|SubmitForm|GoToR|GoToE|ImportData)\b/.test(text)) problems.push('an action that opens or sends to an outside resource');
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}

export { latin1 };
// Exposed for tests.
export const _internal = { xmpFacts, PDFRef };
