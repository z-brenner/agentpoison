// CMS EnvelopedData (RFC 5652) for PDF public-key security handlers.
//
// A PDF encrypted with the public-key handler (ISO 32000-2 §7.6.5) keeps, in
// its /Recipients array, CMS EnvelopedData objects. Each one carries a 20-byte
// seed and 4 permission bytes, encrypted so that only the holders of the
// listed certificates' private keys can recover them. The file key is then a
// hash of the seed and the recipient objects, so nothing secret is stored in
// the file in the clear.
//
// Recipient types supported:
//   RSA   KeyTransRecipientInfo, RSAES-PKCS1-v1_5 (what Adobe Acrobat writes
//         and reads) or RSAES-OAEP with SHA-256 (standard, but reported as
//         unsupported by Acrobat; offered only as an advanced option).
//   EC    KeyAgreeRecipientInfo, ephemeral-static ECDH (RFC 5753) with the
//         X9.63 KDF and AES key wrap, on P-256, P-384 and P-521.
// Content encryption of the seed is AES-256-CBC (RFC 3565), as pyHanko does.
//
// All randomness comes from crypto.getRandomValues; all symmetric and EC
// operations use Web Crypto. Web Crypto has no RSAES-PKCS1-v1_5, so that one
// public-key operation is done here with BigInt (rsaPkcs1Encrypt). It only
// ever uses the recipient's public key; there is no private key in this app.

import { seq, setOf, octets, oid, int, ctx, nullValue, concat, bytesToBigInt, bigIntToBytes, retag, TAG } from './der.js';
import { OID } from './x509.js';

const CMS_OID = {
  aes256cbc: '2.16.840.1.101.3.4.1.42',
  aes128wrap: '2.16.840.1.101.3.4.1.5',
  aes256wrap: '2.16.840.1.101.3.4.1.45',
  sha256: '2.16.840.1.101.3.4.2.1',
  mgf1: '1.2.840.113549.1.1.8',
  stdDhSha256: '1.3.132.1.11.1',
  stdDhSha384: '1.3.132.1.11.2',
  stdDhSha512: '1.3.132.1.11.3',
};

const subtle = () => globalThis.crypto.subtle;
export const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

// ---- RSA ------------------------------------------------------------------------

function modPow(base, exp, mod) {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

/** RSAES-PKCS1-v1_5 encryption (RFC 8017 §7.2.1) with a public key. */
export function rsaPkcs1Encrypt({ n, e }, message) {
  const k = Math.ceil(n.toString(16).length / 2);
  if (message.length > k - 11) throw new Error('Message too long for this RSA key');
  const ps = new Uint8Array(k - message.length - 3);
  // Padding bytes must be non-zero; draw until every byte is.
  let filled = 0;
  while (filled < ps.length) {
    for (const b of randomBytes(ps.length - filled + 16)) {
      if (b !== 0 && filled < ps.length) ps[filled++] = b;
    }
  }
  const em = concat(Uint8Array.of(0x00, 0x02), ps, Uint8Array.of(0x00), message);
  const c = modPow(bytesToBigInt(em), e, n);
  return bigIntToBytes(c, k);
}

async function rsaOaepEncrypt(spki, message) {
  const key = await subtle().importKey('spki', spki, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  return new Uint8Array(await subtle().encrypt({ name: 'RSA-OAEP' }, key, message));
}

const issuerAndSerial = (cert) => seq(cert.issuerDer, concat(Uint8Array.of(TAG.INTEGER), lenOf(cert.serial), cert.serial));

function lenOf(content) {
  const n = content.length;
  if (n < 0x80) return Uint8Array.of(n);
  const out = [];
  let v = n;
  while (v > 0) {
    out.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return Uint8Array.from([0x80 | out.length, ...out]);
}

async function ktri(cert, envelopeKey, { oaep }) {
  let algorithm;
  let encryptedKey;
  if (oaep) {
    // RSAES-OAEP-params with SHA-256 and MGF1-SHA-256 (RFC 4055 §4.1).
    const sha256 = seq(oid(CMS_OID.sha256), nullValue());
    algorithm = seq(oid(OID.rsaesOaep), seq(ctx(0, sha256), ctx(1, seq(oid(CMS_OID.mgf1), sha256))));
    encryptedKey = await rsaOaepEncrypt(cert.spki, envelopeKey);
  } else {
    algorithm = seq(oid(OID.rsaEncryption), nullValue());
    encryptedKey = rsaPkcs1Encrypt(cert.key, envelopeKey);
  }
  // KeyTransRecipientInfo, version 0 because the identifier is issuerAndSerialNumber.
  return seq(int(0), issuerAndSerial(cert), algorithm, octets(encryptedKey));
}

// ---- EC -------------------------------------------------------------------------

const EC_SETTINGS = {
  'P-256': { hash: 'SHA-256', kdfOid: CMS_OID.stdDhSha256, wrapOid: CMS_OID.aes128wrap, kekBits: 128, secretBits: 256 },
  'P-384': { hash: 'SHA-384', kdfOid: CMS_OID.stdDhSha384, wrapOid: CMS_OID.aes256wrap, kekBits: 256, secretBits: 384 },
  'P-521': { hash: 'SHA-512', kdfOid: CMS_OID.stdDhSha512, wrapOid: CMS_OID.aes256wrap, kekBits: 256, secretBits: 528 },
};

/** ANSI X9.63 KDF as used by RFC 5753. */
async function x963Kdf(hash, z, sharedInfo, length) {
  const out = [];
  let have = 0;
  for (let counter = 1; have < length; counter++) {
    const c = Uint8Array.of(counter >>> 24, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff);
    const block = new Uint8Array(await subtle().digest(hash, concat(z, c, sharedInfo)));
    out.push(block);
    have += block.length;
  }
  return concat(...out).subarray(0, length);
}

async function kari(cert, envelopeKey) {
  const s = EC_SETTINGS[cert.key.curve];
  if (!s) throw new Error(`Unsupported curve ${cert.key.curve}`);
  const algo = { name: 'ECDH', namedCurve: cert.key.curve };
  const recipientKey = await subtle().importKey('spki', cert.spki, algo, false, []);
  const ephemeral = await subtle().generateKey(algo, true, ['deriveBits']);
  const z = new Uint8Array(
    await subtle().deriveBits({ name: 'ECDH', public: recipientKey }, ephemeral.privateKey, s.secretBits),
  );
  const ephemeralSpki = new Uint8Array(await subtle().exportKey('spki', ephemeral.publicKey));
  const ukm = randomBytes(16);
  const wrapAlg = seq(oid(s.wrapOid));
  // ECC-CMS-SharedInfo (RFC 5753 §7.2)
  const sharedInfo = seq(
    wrapAlg,
    ctx(0, octets(ukm)),
    ctx(2, octets(Uint8Array.of(0, 0, s.kekBits >> 8, s.kekBits & 0xff))),
  );
  const kekBytes = await x963Kdf(s.hash, z, sharedInfo, s.kekBits / 8);
  const kek = await subtle().importKey('raw', kekBytes, 'AES-KW', false, ['wrapKey']);
  const cek = await subtle().importKey('raw', envelopeKey, 'AES-CBC', true, ['encrypt']);
  const wrapped = new Uint8Array(await subtle().wrapKey('raw', cek, kek, 'AES-KW'));

  // OriginatorPublicKey has the same shape as SubjectPublicKeyInfo; tag it [1] IMPLICIT.
  const originatorKey = retag(ephemeralSpki, 0xa1);
  return ctx(
    1, // [1] IMPLICIT KeyAgreeRecipientInfo
    concat(
      int(3),
      ctx(0, originatorKey),
      ctx(1, octets(ukm)),
      seq(oid(s.kdfOid), wrapAlg),
      seq(seq(issuerAndSerial(cert), octets(wrapped))),
    ),
  );
}

// ---- EnvelopedData ---------------------------------------------------------------

/**
 * Builds one DER ContentInfo(EnvelopedData) that lets every certificate in
 * `certs` recover `content`.
 * @param {Uint8Array} content  20-byte seed followed by 4 permission bytes
 * @param {object[]} certs      parsed certificates (see x509.js)
 * @param {{oaep?:boolean}} [opts]
 */
export async function buildEnvelopedData(content, certs, opts = {}) {
  if (!certs.length) throw new Error('At least one recipient certificate is needed');
  const envelopeKey = randomBytes(32);
  const iv = randomBytes(16);
  const key = await subtle().importKey('raw', envelopeKey, 'AES-CBC', false, ['encrypt']);
  const encrypted = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, key, content));

  const infos = [];
  let anyKari = false;
  for (const cert of certs) {
    if (cert.key.type === 'rsa') infos.push(await ktri(cert, envelopeKey, opts));
    else if (cert.key.type === 'ec') {
      infos.push(await kari(cert, envelopeKey));
      anyKari = true;
    } else throw new Error(`Cannot encrypt for a ${cert.key.type} key`);
  }
  envelopeKey.fill(0);

  const encryptedContentInfo = seq(
    oid(OID.data),
    seq(oid(CMS_OID.aes256cbc), octets(iv)),
    concat(Uint8Array.of(0x80), lenOf(encrypted), encrypted), // [0] IMPLICIT OCTET STRING
  );
  // RFC 5652 §6.1: version 2 when any RecipientInfo is kari (version 3), else 0.
  const envelopedData = seq(int(anyKari ? 2 : 0), setOf(...infos), encryptedContentInfo);
  return seq(oid(OID.envelopedData), ctx(0, envelopedData));
}
