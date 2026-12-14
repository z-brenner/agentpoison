import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import {
  markOriginal,
  preflight,
  inspectPdf,
  scanOutput,
  ProtectError,
  newCopyId,
  fillNotice,
  DEFAULT_NOTICE,
} from '../src/protect-core.js';
import { blindTwins } from '../src/watermark-core.js';
import { latin1 } from '../src/pdf/inspect.js';
import { have } from './helpers/tools.mjs';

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
  for (const id of ids) assert.deepEqual(blindTwins(id), [], id);
  const n = fillNotice(DEFAULT_NOTICE, { firm: 'F', recipient: '', copyId: 'ABCDEF0123' });
  assert.match(n, /copy ABCDEF0123-1 of this document was issued by F to its recipient/);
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
    assert.match(text, /copy\s+1A2B3C4D5E-/, name);
    const before = pdftotext(src).split(/\s+/).filter((w) => w.length > 5);
    const missing = before.filter((w) => !text.includes(w));
    assert.ok(missing.length <= before.length * 0.01, `${name}: ${missing.length} of ${before.length} words lost`);
  }
});

test('signed input: refused until acknowledged, then marked with a note that the signature will not validate', async () => {
  const src = fixture('digitally-signed.pdf');
  const facts = await inspectPdf(src);
  assert.throws(() => preflight(facts, { mode: 'verified', pages: 'original' }), (e) => e instanceof ProtectError && e.code === 'signed');
  const notes = preflight(facts, { mode: 'verified', pages: 'original', acknowledgeSignature: true });
  assert.ok(notes.some((n) => n.label === 'Signature' && /does not carry a valid signature/.test(n.detail)));
  const { bytes } = await markOriginal(src, opts());
  assert.ok((await scanOutput(bytes)).ok, 'nothing attached to the copy');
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

