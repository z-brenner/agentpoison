import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFString, PDFHexString } from '@cantoo/pdf-lib';
import { inspectPdf, scanOutput, _internal } from '../src/pdf/inspect.js';
import { buildXmp, setMetadata } from '../src/pdf/xmp.js';
import { appendRecord, verifyChain, migrateLegacy, toCsv, toJson, fromJson, findCopy, GENESIS } from '../src/ledger.js';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`../bench/fixtures/pdf/${name}`, import.meta.url)));

test('inspect: tagged, signed, PDF/UA, scanned and plain fixtures', async () => {
  const signed = await inspectPdf(fixture('digitally-signed.pdf'));
  assert.equal(signed.readable, true);
  assert.ok(signed.signatures >= 1, 'signature found');
  assert.equal(signed.encrypted, null);

  const ua = await inspectPdf(fixture('accessible-pdfua.pdf'));
  assert.equal(ua.tagged, true);
  assert.equal(ua.pdfua, 'PDF/UA-1');
  assert.ok(ua.lang);

  const scanned = await inspectPdf(fixture('scanned.pdf'));
  assert.equal(scanned.tagged, false);
  assert.equal(scanned.hasText, false);
  assert.ok(scanned.images >= 1);

  const letter = await inspectPdf(fixture('letter.pdf'));
  assert.equal(letter.signatures, 0);
  assert.equal(letter.hasText, true);
  assert.deepEqual(letter.active, []);
  assert.ok(letter.pages >= 1);
});

async function withExtras(extra) {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  extra(doc);
  return doc.save({ useObjectStreams: false });
}

test('inspect and scan: scripts, open actions, non-web links and attachments are reported', async () => {
  const js = await withExtras((doc) => {
    const action = doc.context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(1)') });
    doc.catalog.set(PDFName.of('OpenAction'), doc.context.register(action));
  });
  const facts = await inspectPdf(js);
  assert.ok(facts.active.some((f) => f.kind === 'javascript'));
  assert.ok(facts.active.some((f) => f.kind === 'trigger'));
  const scan = await scanOutput(js);
  assert.equal(scan.ok, false);

  const uri = await withExtras((doc) => {
    const a = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
    doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(a)]));
  });
  // a web link is ordinary content: it does nothing until clicked
  assert.equal((await scanOutput(uri)).ok, true);
  assert.equal((await inspectPdf(uri)).links, 1);
  const jsUri = await withExtras((doc) => {
    const a = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], A: { S: 'URI', URI: PDFHexString.fromText('javascript:alert(1)') } });
    doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(a)]));
  });
  assert.equal((await scanOutput(jsUri)).ok, false);

  const att = await withExtras((doc) => doc.attach(new Uint8Array([1, 2, 3]), 'x.bin', { mimeType: 'application/octet-stream' }));
  const s = await scanOutput(att);
  assert.equal(s.ok, false);
  assert.match(s.problems.join(' '), /embedded file/);

  const clean = await withExtras(() => {});
  assert.deepEqual(await scanOutput(clean), { ok: true, problems: [] });
});

test('inspect: encrypted input is recognised without being opened', async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.encrypt({ userPassword: '', ownerPassword: 'x'.repeat(16), permissions: { printing: 'highResolution' } });
  const facts = await inspectPdf(await doc.save());
  assert.equal(facts.encrypted?.filter, 'Standard');
});

test('xmp: well-formed, escaped, carries the TDM reservation and matches the info dictionary', async () => {
  const xml = buildXmp({ title: 'A & B <draft>', author: 'Firm "X"', rights: 'No AI \u0001use' });
  assert.match(xml, /<tdm:reservation>1<\/tdm:reservation>/);
  assert.match(xml, /A &amp; B &lt;draft&gt;/);
  assert.match(xml, /Firm &quot;X&quot;/);
  assert.doesNotMatch(xml, /\u0001/);
  assert.match(xml, /xmlns:tdm="http:\/\/www\.w3\.org\/ns\/tdmrep\/"/);
  assert.equal(_internal.xmpFacts(xml).tdmReservation, '1');

  const doc = await PDFDocument.create();
  doc.addPage();
  setMetadata(doc, { title: 'T', author: 'Firm', rights: 'Rights statement' });
  const bytes = await doc.save({ useObjectStreams: false });
  const facts = await inspectPdf(bytes);
  assert.equal(facts.tdmReservation, '1');
  const back = await PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(back.getTitle(), 'T');
  assert.equal(back.getProducer(), 'AgentPoison');
});

test('ledger: chain verifies, and any edit, deletion or reorder is caught', async () => {
  let ledger = [];
  for (let i = 0; i < 4; i++) {
    ledger = await appendRecord(ledger, { copyId: `00000000${i}A`, mode: 'standard', recipient: `R${i}`, inputSha256: 'ab'.repeat(32) });
  }
  assert.equal(ledger[0].prev, GENESIS);
  assert.deepEqual(await verifyChain(ledger), { ok: true, records: 4, firstBad: null, reason: null });

  const edited = structuredClone(ledger);
  edited[1].recipient = 'Someone else';
  assert.equal((await verifyChain(edited)).firstBad, 1);

  const dropped = ledger.filter((_, i) => i !== 2);
  assert.equal((await verifyChain(dropped)).ok, false);

  const swapped = [ledger[0], ledger[2], ledger[1], ledger[3]];
  assert.equal((await verifyChain(swapped)).ok, false);

  assert.equal(findCopy(ledger, '000000002A').length, 1);
  assert.deepEqual(fromJson(toJson(ledger)), ledger);
});

test('ledger: legacy rows migrate oldest first, marked as migrated', async () => {
  const legacy = [
    { copyId: 'BBBBBBBBBB', date: '2026-11-02T10:00:00Z', recipient: 'Two', file: 'b.pdf', output: 'b-protected.pdf' },
    { copyId: 'AAAAAAAAAA', date: '2026-11-01T10:00:00Z', recipient: 'One', file: 'a.pdf', output: 'a-protected.pdf' },
    null,
  ];
  const ledger = await migrateLegacy(legacy);
  assert.equal(ledger.length, 2);
  assert.equal(ledger[0].copyId, 'AAAAAAAAAA');
  assert.ok(ledger.every((r) => r.migrated));
  assert.equal((await verifyChain(ledger)).ok, true);
});

test('ledger: CSV export quotes and defuses formula-like values', async () => {
  const ledger = await appendRecord([], { copyId: 'ABCDEF0123', recipient: '=HYPERLINK("x")', file: 'a,b.pdf' });
  const csv = toCsv(ledger);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  assert.match(csv, /"a,b\.pdf"/);
});
