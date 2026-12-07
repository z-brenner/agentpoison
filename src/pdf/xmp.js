// XMP metadata for protected copies: title, author, a rights statement, and a
// text-and-data-mining reservation in the W3C TDMRep vocabulary
// (https://www.w3.org/community/reports/tdmrep/CG-FINAL-tdmrep-20240510/).
//
// What this is worth: it is a machine-readable statement of the rights
// holder's position. Under EU Directive 2019/790 Art. 4(3) a reservation "in
// an appropriate manner, such as machine-readable means" is what takes
// content out of the commercial text-and-data-mining exception. Nothing makes
// software read it. It does not stop anyone.
//
// PDF/A: TDMRep properties are not in the PDF/A extension schemas, so a PDF/A
// validator would flag them. AgentPoison output does not claim PDF/A (see
// docs/pdf-compatibility.md), so nothing is lost; an input's PDF/A claim is
// not copied to the output.

import { PDFName, PDFDocument } from '@cantoo/pdf-lib';

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // XML 1.0 forbids most control characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

const uuid = () => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const isoDate = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * @param {object} m
 * @param {string} m.title
 * @param {string} m.author
 * @param {string} m.rights      plain-language rights statement (the notice)
 * @param {string} [m.keywords]
 * @param {string} [m.policyUrl] optional TDMRep policy URL; never fetched by AgentPoison
 * @param {Date}   [m.date]
 * @returns {string} an XMP packet
 */
export function buildXmp({ title, author, rights, keywords = '', policyUrl, date = new Date() }) {
  const when = isoDate(date);
  const alt = (v) => `<rdf:Alt><rdf:li xml:lang="x-default">${esc(v)}</rdf:li></rdf:Alt>`;
  const body = [
    '<dc:format>application/pdf</dc:format>',
    `<dc:title>${alt(title)}</dc:title>`,
    `<dc:creator><rdf:Seq><rdf:li>${esc(author)}</rdf:li></rdf:Seq></dc:creator>`,
    `<dc:rights>${alt(rights)}</dc:rights>`,
    '<xmpRights:Marked>True</xmpRights:Marked>',
    `<xmpRights:UsageTerms>${alt(rights)}</xmpRights:UsageTerms>`,
    '<tdm:reservation>1</tdm:reservation>',
    policyUrl ? `<tdm:policy>${esc(policyUrl)}</tdm:policy>` : '',
    `<xmp:CreateDate>${when}</xmp:CreateDate>`,
    `<xmp:ModifyDate>${when}</xmp:ModifyDate>`,
    `<xmp:MetadataDate>${when}</xmp:MetadataDate>`,
    '<xmp:CreatorTool>AgentPoison</xmp:CreatorTool>',
    '<pdf:Producer>AgentPoison</pdf:Producer>',
    keywords ? `<pdf:Keywords>${esc(keywords)}</pdf:Keywords>` : '',
    `<xmpMM:DocumentID>uuid:${uuid()}</xmpMM:DocumentID>`,
    `<xmpMM:InstanceID>uuid:${uuid()}</xmpMM:InstanceID>`,
  ]
    .filter(Boolean)
    .map((l) => `   ${l}`)
    .join('\n');
  const padding = (' '.repeat(99) + '\n').repeat(20);
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
    xmlns:tdm="http://www.w3.org/ns/tdmrep/">
${body}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
${padding}<?xpacket end="w"?>`;
}

/**
 * Sets the document information dictionary and an uncompressed XMP stream,
 * keeping the two consistent.
 * @param {PDFDocument} doc
 * @param {Parameters<typeof buildXmp>[0]} m
 */
export function setMetadata(doc, m) {
  const date = m.date ?? new Date();
  doc.setTitle(m.title, { showInWindowTitleBar: true });
  doc.setAuthor(m.author);
  doc.setSubject(m.rights);
  if (m.keywords) doc.setKeywords([m.keywords]);
  doc.setCreator('AgentPoison');
  doc.setProducer('AgentPoison');
  doc.setCreationDate(date);
  doc.setModificationDate(date);
  const xml = new TextEncoder().encode(buildXmp({ ...m, date }));
  const stream = doc.context.stream(xml, { Type: 'Metadata', Subtype: 'XML', Length: xml.length });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(stream));
}
