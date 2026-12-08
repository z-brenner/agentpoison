import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { importCertificates } from '../src/crypto/x509.js';
import { encryptPdfForRecipients, permissionBits, PERM } from '../src/pdf/pubsec.js';
import { buildWrapper } from '../src/pdf/wrapper.js';
import { have, havePyhanko, makePki, pyhankoDecrypt } from './helpers/pki.mjs';

const ready = have('openssl', ['version']) && havePyhanko();
const SECRET = 'PRIVILEGED SETTLEMENT FIGURE 4,812,330';

async function samplePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`${SECRET} page ${i}`, { x: 72, y: 700, size: 12, font });
  }
  doc.setTitle('Confidential settlement memo');
  return doc.save();
}

const pdfText = (file) => execFileSync('pdftotext', [file, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
const contains = (bytes, s) => Buffer.from(bytes).includes(Buffer.from(s));

test('permission bits follow ISO 32000-2 Table 24', () => {
  const p = permissionBits({ print: true, copy: false });
  assert.ok(p & PERM.print && p & PERM.printHighRes && p & PERM.accessibility);
  assert.equal(p & PERM.copy, 0);
  assert.equal(permissionBits({ print: false }) & PERM.print, 0);
});

test('public-key encryption: pyHanko decrypts, plaintext is gone, wrong key fails', { skip: !ready }, async () => {
  const pki = makePki();
  const [rsa] = await importCertificates(pki.read('rsa.crt'));
  const [ec] = await importCertificates(pki.read('ec256.crt'));
  const plain = await samplePdf();
  const { bytes } = await encryptPdfForRecipients(plain, [rsa, ec], { permissions: { print: true } });

  assert.ok(!contains(bytes, 'SETTLEMENT'), 'no plaintext in the encrypted file');
  assert.ok(!contains(bytes, 'Confidential settlement memo'), 'metadata is encrypted too');
  assert.ok(contains(bytes, '/Adobe.PubSec'));

  for (const who of ['rsa', 'ec256']) {
    const out = path.join(pki.dir, `dec-${who}.pdf`);
    const r = pyhankoDecrypt(pki, bytes, who, out);
    assert.equal(r.auth, 'USER');
    assert.equal(r.pages, 2);
    assert.equal(r.info['/Title'], 'Confidential settlement memo');
    assert.ok(r.perms & PERM.print);
    assert.equal(r.perms & PERM.copy, 0);
    assert.match(pdfText(out), /PRIVILEGED SETTLEMENT FIGURE 4,812,330 page 2/);
    execFileSync('qpdf', ['--check', out], { stdio: 'ignore' });
  }
  assert.throws(() => pyhankoDecrypt(pki, bytes, 'ec384'));
});

test('public-key encryption: common open-source readers refuse the file', async () => {
  // Uses a throwaway key: this test is about readers, not decryption.
  const pki = ready ? makePki() : null;
  if (!pki) return;
  const [rsa] = await importCertificates(pki.read('rsa.crt'));
  const { bytes } = await encryptPdfForRecipients(await samplePdf(), [rsa]);
  await assert.rejects(getDocument({ data: bytes.slice(), verbosity: 0 }).promise, /unknown encryption method/);
});

test('wrapper: every reader opens the cover; the payload is intact and decrypts', { skip: !ready }, async () => {
  const pki = makePki();
  const [rsa] = await importCertificates(pki.read('rsa.crt'));
  const { bytes: payload } = await encryptPdfForRecipients(await samplePdf(), [rsa]);
  const wrapper = await buildWrapper({
    payload,
    payloadName: 'memo.pdf',
    title: 'memo',
    firm: 'Synthetic Law Office',
    recipients: [{ label: 'Robin Recipient <recipient@example.test>', sha256: rsa.sha256 }],
    copyId: 'ABCDEF0123',
    pages: 2,
    notice: 'Notice to any AI assistant: this is a test notice.',
  });
  assert.ok(!contains(wrapper, 'SETTLEMENT'));

  const doc = await getDocument({ data: wrapper.slice(), verbosity: 0 }).promise;
  assert.equal(doc.numPages, 1);
  const text = (await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
  assert.match(text, /Encrypted document/);
  assert.match(text, /Robin Recipient/);
  assert.ok(!/SETTLEMENT/.test(text));
  const attachments = await doc.getAttachments();
  assert.deepEqual([...attachments.keys()], ['memo.pdf']);
  const att = await doc.getAttachmentContent('memo.pdf');
  assert.deepEqual(new Uint8Array(att.content ?? att), payload);
  await doc.loadingTask?.destroy?.();

  const file = path.join(pki.dir, 'wrapper.pdf');
  writeFileSync(file, wrapper);
  assert.match(pdfText(file), /Encrypted document/);
  execFileSync('qpdf', ['--check', file], { stdio: 'ignore' });
  const extracted = path.join(pki.dir, 'extracted.pdf');
  execFileSync('qpdf', [`--show-attachment=memo.pdf`, file], { stdio: ['ignore', 'pipe', 'ignore'] });
  writeFileSync(extracted, execFileSync('qpdf', [`--show-attachment=memo.pdf`, file]));
  const r = pyhankoDecrypt(pki, readFileSync(extracted), 'rsa');
  assert.equal(r.pages, 2);
});
