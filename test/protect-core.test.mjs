import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import {
  markOriginal,
  preflight,
  packageForRecipients,
  checkEncrypted,
  inspectPdf,
  scanOutput,
  ProtectError,
  newCopyId,
  fillNotice,
  DEFAULT_NOTICE,
} from '../src/protect-core.js';
import { latin1 } from '../src/pdf/inspect.js';
import { importCertificates } from '../src/crypto/x509.js';
import { have, havePyhanko, makePki, pyhankoDecrypt } from './helpers/pki.mjs';

const FIX = new URL('../bench/fixtures/pdf/', import.meta.url);
const fixture = (name) => new Uint8Array(readFileSync(new URL(name, FIX)));
const fixtures = readdirSync(FIX).filter((f) => f.endsWith('.pdf'));
const opts = (o = {}) => ({ copyId: '1A2B3C4D5E', firm: 'Example LLP', recipient: 'Opposing Counsel', title: 'Test', ...o });
const tmp = () => mkdtempSync(join(tmpdir(), 'ap-core-'));
const pdftotext = (bytes) => {
  const f = join(tmp(), 'x.pdf');
  writeFileSync(f, bytes);
  return execFileSync('pdftotext', [f, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
};

test('copy IDs are 40 random bits in hex and the notice is filled', () => {
  const ids = new Set(Array.from({ length: 200 }, newCopyId));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[0-9A-F]{10}$/);
  const n = fillNotice(DEFAULT_NOTICE, { firm: 'F', recipient: '', copyId: 'ABCDEF0123' });
  assert.match(n, /Copy ABCDEF0123, issued to its recipient/);
});

test('keep-text marking: every fixture stays readable, keeps its text and passes the output scan', { skip: !have('pdftotext', ['-v']) }, async () => {
  for (const name of fixtures) {
    const src = fixture(name);
    const facts = await inspectPdf(src);
    if (facts.signatures) continue; // covered below
    const { bytes, pages } = await markOriginal(src, opts());
    assert.equal(pages, facts.pages, name);
    const scan = await scanOutput(bytes);
    assert.deepEqual(scan.problems, [], name);
    const after = await inspectPdf(bytes);
    assert.equal(after.tagged, facts.tagged, `${name}: tags kept`);
    assert.equal(after.tdmReservation, '1', name);
    const text = pdftotext(bytes);
    assert.match(text, /Copy\s+1A2B3C4D5E/, name);
    const before = pdftotext(src).split(/\s+/).filter((w) => w.length > 5);
    const missing = before.filter((w) => !text.includes(w));
    assert.ok(missing.length <= before.length * 0.01, `${name}: ${missing.length} of ${before.length} words lost`);
  }
});

test('signed input: refused until acknowledged, and the signed original can ride along unchanged', async () => {
  const src = fixture('digitally-signed.pdf');
  const facts = await inspectPdf(src);
  assert.throws(() => preflight(facts, { mode: 'standard', pages: 'original' }), (e) => e instanceof ProtectError && e.code === 'signed');
  const notes = preflight(facts, { mode: 'cryptographic', pages: 'original', acknowledgeSignature: true });
  assert.ok(notes.some((n) => n.label === 'Signature'));

  const { bytes } = await markOriginal(src, opts({ attachOriginal: { bytes: src, name: 'original-signed.pdf' } }));
  const doc = await PDFDocument.load(bytes);
  const { PDFDict, PDFArray } = await import('@cantoo/pdf-lib');
  const ef = doc.catalog.lookup(PDFName.of('Names'), PDFDict).lookup(PDFName.of('EmbeddedFiles'), PDFDict).lookup(PDFName.of('Names'), PDFArray);
  const spec = ef.lookup(1, PDFDict);
  assert.equal(spec.get(PDFName.of('AFRelationship')).toString(), '/Source');
  const stream = spec.lookup(PDFName.of('EF'), PDFDict).lookup(PDFName.of('F'));
  const { decodePDFRawStream } = await import('@cantoo/pdf-lib');
  const inner = decodePDFRawStream(stream).decode();
  assert.equal(createHash('sha256').update(inner).digest('hex'), createHash('sha256').update(src).digest('hex'));
});

test('flattening a tagged file warns about accessibility; encrypted input is refused for keep-text', async () => {
  const facts = await inspectPdf(fixture('accessible-pdfua.pdf'));
  const notes = preflight(facts, { mode: 'standard', pages: 'image' });
  assert.ok(notes.some((n) => n.label === 'Accessibility' && n.level === 'warn'));
  assert.throws(() => preflight({ ...facts, encrypted: { filter: 'Standard' } }, { mode: 'standard', pages: 'original' }), /already encrypted/);
});

test('scripts, open actions, non-web links and attachments are stripped; web links stay', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Body text that must survive', { x: 72, y: 700, size: 12, font });
  const js = doc.context.register(doc.context.obj({ S: 'JavaScript', JS: PDFString.of('app.launchURL("https://example.com")') }));
  doc.catalog.set(PDFName.of('OpenAction'), js);
  const link = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
  const bad = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 0, 110, 50], A: { S: 'URI', URI: PDFString.of('javascript:alert(1)') } });
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(link), doc.context.register(bad)]));
  await doc.attach(new Uint8Array([1, 2, 3]), 'payload.exe', { mimeType: 'application/octet-stream' });
  const dirty = await doc.save({ useObjectStreams: false });
  assert.equal((await scanOutput(dirty)).ok, false);

  const { bytes } = await markOriginal(dirty, opts());
  assert.deepEqual((await scanOutput(bytes)).problems, []);
  const text = latin1(bytes);
  assert.match(text, /https:\/\/example\.com\//);
  assert.doesNotMatch(text, /javascript:/);
  assert.equal((await inspectPdf(bytes)).links, 1);
  if (have('pdftotext', ['-v'])) assert.match(pdftotext(bytes), /Body text that must survive/);
});

test('cryptographic packaging: wrapper is clean, payload decrypts with pyHanko, signed original inside is byte-identical', { skip: !(have('openssl', ['version']) && havePyhanko()) }, async () => {
  const pki = makePki();
  const [rsa] = await importCertificates(pki.read('rsa.crt'));
  const [ec] = await importCertificates(pki.read('ec256.crt'));
  const src = fixture('digitally-signed.pdf');
  const marked = await markOriginal(src, opts({ attachOriginal: { bytes: src, name: 'original-signed.pdf' } }));
  const certificates = [rsa, ec].map((c) => ({ cert: c, label: c.commonName ?? 'x', sha256: c.sha256 }));
  const { encrypted, wrapper } = await packageForRecipients(marked.bytes, {
    certificates,
    permissions: { print: true },
    title: 'Signed agreement',
    firm: 'Example LLP',
    copyId: '1A2B3C4D5E',
    pages: marked.pages,
    notice: marked.notice,
  });
  assert.deepEqual((await scanOutput(wrapper, { allowEmbeddedPayload: true })).problems, []);
  const checks = checkEncrypted(encrypted, [rsa, ec], ['digitally signed', 'Example LLP']);
  assert.ok(checks.every((c) => c.status === 'pass'), JSON.stringify(checks));

  for (const who of ['rsa', 'ec256']) {
    const res = pyhankoDecrypt(pki, encrypted, who);
    assert.equal(res.pages, marked.pages);
    const original = res.embedded.find((e) => e.name.includes('original-signed'));
    assert.equal(original.sha256, createHash('sha256').update(src).digest('hex'), who);
  }
});

test('checkEncrypted catches a count mismatch and leftover plaintext', async () => {
  const fake = new TextEncoder().encode('%PDF-2.0\n/Filter /Adobe.PubSec /SubFilter /adbe.pkcs7.s5 secret phrase here');
  const checks = checkEncrypted(fake, [{}], ['secret phrase here']);
  assert.equal(checks.find((c) => c.id === 'handler').status, 'pass');
  assert.equal(checks.find((c) => c.id === 'recipients').status, 'fail');
  assert.equal(checks.find((c) => c.id === 'plaintext').status, 'fail');
});
