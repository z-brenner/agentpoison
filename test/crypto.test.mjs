import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oid, parseOne, readOid, int, readBigInt, seq, setOf, toHex } from '../src/crypto/der.js';
import { importCertificates, assessCertificate, CertificateImportError } from '../src/crypto/x509.js';
import { buildEnvelopedData, rsaPkcs1Encrypt } from '../src/crypto/cms.js';
import { have, makePki, opensslDecrypt } from './helpers/pki.mjs';

const hasOpenssl = have('openssl', ['version']);

test('DER: OIDs and integers round-trip', () => {
  for (const o of ['1.2.840.113549.1.7.3', '2.16.840.1.101.3.4.1.42', '1.3.132.1.11.1', '2.5.29.37.0']) {
    assert.equal(readOid(parseOne(oid(o))), o);
  }
  for (const n of [0, 1, 127, 128, 255, 256, 65535, 1 << 24]) assert.equal(readBigInt(parseOne(int(n))), BigInt(n));
});

test('DER: SET OF is sorted by encoding', () => {
  const a = int(5);
  const b = int(1);
  assert.equal(toHex(setOf(a, b)), toHex(setOf(b, a)));
  assert.ok(toHex(setOf(a, b)).startsWith('3106020101'));
  assert.equal(parseOne(seq(a, b)).children.length, 2);
});

test('RSA PKCS#1 v1.5 padding is well formed', () => {
  // Tiny exponent-1 "key" exposes the padded block directly.
  const n = (1n << 2047n) + 12345n;
  const block = rsaPkcs1Encrypt({ n, e: 1n }, Uint8Array.of(1, 2, 3));
  assert.equal(block.length, 256);
  assert.equal(block[0], 0);
  assert.equal(block[1], 2);
  const sep = block.indexOf(0, 2);
  assert.equal(sep, 256 - 4);
  assert.ok(block.subarray(2, sep).every((b) => b !== 0));
});

test('certificate import: every supported container yields the recipient', { skip: !hasOpenssl }, async () => {
  const pki = makePki();
  for (const f of ['rsa.crt', 'rsa.cer', 'bundle.p7b', 'signed.eml', 'smime.p7s']) {
    const certs = await importCertificates(pki.read(f));
    const ee = certs.find((c) => !c.isCA);
    assert.ok(ee, `${f}: end-entity certificate found`);
    assert.equal(ee.commonName, 'Robin Recipient', f);
    assert.deepEqual(ee.emails, ['recipient@example.test'], f);
    assert.equal(ee.key.type, 'rsa');
    assert.match(ee.sha256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    assert.ok(assessCertificate(ee).usable, f);
  }
});

test('certificate import: private keys and encrypted messages are refused', { skip: !hasOpenssl }, async () => {
  const pki = makePki();
  for (const f of ['rsa.p12', 'rsa.key']) {
    await assert.rejects(importCertificates(pki.read(f)), (e) => e instanceof CertificateImportError && e.code === 'private-key', f);
  }
  await assert.rejects(importCertificates(pki.read('enveloped.p7m')), (e) => e.code === 'enveloped');
  await assert.rejects(importCertificates(new TextEncoder().encode('hello')), (e) => e.code === 'none-found');
});

test('certificate assessment: signing-only and CA certificates are not usable', { skip: !hasOpenssl }, async () => {
  const pki = makePki();
  const [signOnly] = await importCertificates(pki.read('signonly.crt'));
  assert.equal(assessCertificate(signOnly).usable, false);
  const [ca] = await importCertificates(pki.read('ca.crt'));
  assert.ok(ca.isCA && ca.selfIssued);
  const [ec] = await importCertificates(pki.read('ec256.crt'));
  const a = assessCertificate(ec);
  assert.ok(a.usable);
  assert.ok(a.warnings.some((w) => /elliptic/.test(w)));
  const expired = assessCertificate({ ...ec, notAfter: new Date('2000-01-01') });
  assert.ok(expired.warnings.some((w) => /expired/.test(w)));
});

test('CMS EnvelopedData decrypts with OpenSSL for every recipient type', { skip: !hasOpenssl }, async () => {
  const pki = makePki();
  const certs = {};
  for (const n of ['rsa', 'ec256', 'ec384']) [certs[n]] = await importCertificates(pki.read(`${n}.crt`));
  const content = crypto.getRandomValues(new Uint8Array(24));
  const cases = [
    ['rsa', [certs.rsa], {}],
    ['rsa', [certs.rsa], { oaep: true }],
    ['ec256', [certs.ec256], {}],
    ['ec384', [certs.ec384], {}],
  ];
  for (const [name, list, opts] of cases) {
    const der = await buildEnvelopedData(content, list, opts);
    assert.deepEqual(new Uint8Array(opensslDecrypt(pki, der, name)), content, `${name} ${JSON.stringify(opts)}`);
  }
  // One envelope, three recipients: each can open it, nobody else can.
  const multi = await buildEnvelopedData(content, [certs.rsa, certs.ec256, certs.ec384]);
  for (const name of ['rsa', 'ec256', 'ec384']) assert.deepEqual(new Uint8Array(opensslDecrypt(pki, multi, name)), content);
  const onlyRsa = await buildEnvelopedData(content, [certs.rsa]);
  assert.throws(() => opensslDecrypt(pki, onlyRsa, 'ec256'));
});
