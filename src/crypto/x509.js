// Reading recipient certificates.
//
// Accepts the forms a lawyer is likely to have: a .cer/.crt/.pem file, a
// .p7b/.p7c bundle, a .p7s detached S/MIME signature, or a whole signed email
// saved as .eml (the certificate travels inside every S/MIME-signed message).
// Only public certificates are read. Anything that holds a private key
// (.p12/.pfx, PEM or DER private keys) is refused without being parsed further:
// encrypting for someone never needs their private key, and this app should
// never hold one.

import {
  TAG,
  DerError,
  parse,
  parseOne,
  readOid,
  readBigInt,
  readString,
  readTime,
  fromBase64,
  toHex,
  bytesToBigInt,
} from './der.js';

export const OID = {
  rsaEncryption: '1.2.840.113549.1.1.1',
  rsassaPss: '1.2.840.113549.1.1.10',
  rsaesOaep: '1.2.840.113549.1.1.7',
  ecPublicKey: '1.2.840.10045.2.1',
  p256: '1.2.840.10045.3.1.7',
  p384: '1.3.132.0.34',
  p521: '1.3.132.0.35',
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  envelopedData: '1.2.840.113549.1.7.3',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  emailProtection: '1.3.6.1.5.5.7.3.4',
  anyExtendedKeyUsage: '2.5.29.37.0',
};

const CURVES = {
  [OID.p256]: { name: 'P-256', bits: 256 },
  [OID.p384]: { name: 'P-384', bits: 384 },
  [OID.p521]: { name: 'P-521', bits: 521 },
};

const ATTR = {
  '2.5.4.3': 'CN',
  '2.5.4.4': 'SN',
  '2.5.4.42': 'GN',
  '2.5.4.5': 'serialNumber',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '1.2.840.113549.1.9.1': 'E',
};

const KEY_USAGE_BITS = [
  'digitalSignature',
  'nonRepudiation',
  'keyEncipherment',
  'dataEncipherment',
  'keyAgreement',
  'keyCertSign',
  'cRLSign',
  'encipherOnly',
  'decipherOnly',
];

export class CertificateImportError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function parseName(node) {
  const parts = [];
  for (const rdn of node.children ?? []) {
    for (const atv of rdn.children ?? []) {
      const type = readOid(atv.children[0]);
      parts.push([ATTR[type] ?? type, readString(atv.children[1])]);
    }
  }
  return parts;
}

export function formatName(parts) {
  return parts.map(([k, v]) => `${k}=${v}`).join(', ');
}

function parseExtensions(node) {
  const out = {};
  for (const ext of node.children ?? []) {
    const id = readOid(ext.children[0]);
    let i = 1;
    let critical = false;
    if (ext.children[i].tag === TAG.BOOLEAN) {
      critical = ext.children[i].content[0] !== 0;
      i++;
    }
    out[id] = { critical, value: ext.children[i].content };
  }
  return out;
}

function parseKeyUsage(bytes) {
  const bits = parseOne(bytes);
  if (bits.tag !== TAG.BIT_STRING) return null;
  const set = new Set();
  const data = bits.content.subarray(1);
  KEY_USAGE_BITS.forEach((name, i) => {
    const byte = data[i >> 3] ?? 0;
    if (byte & (0x80 >> (i & 7))) set.add(name);
  });
  return set;
}

function parseExtKeyUsage(bytes) {
  return parseOne(bytes).children.map(readOid);
}

function parseSanEmails(bytes) {
  const emails = [];
  for (const gn of parseOne(bytes).children) {
    if (gn.tag === 0x81) emails.push(readString(gn)); // rfc822Name [1] IMPLICIT IA5String
  }
  return emails;
}

function parseBasicConstraints(bytes) {
  const node = parseOne(bytes);
  const first = node.children?.[0];
  return { ca: Boolean(first && first.tag === TAG.BOOLEAN && first.content[0] !== 0) };
}

/**
 * Parses one DER certificate. Synchronous; fingerprints are added by
 * `describeCertificate`.
 */
export function parseCertificate(der) {
  let root;
  try {
    root = parseOne(der);
  } catch (err) {
    throw new CertificateImportError(`Not a certificate: ${err.message}`, 'not-certificate');
  }
  const [tbs, , sig] = root.children ?? [];
  if (!tbs || tbs.tag !== TAG.SEQUENCE || !sig || sig.tag !== TAG.BIT_STRING) {
    throw new CertificateImportError('Not a certificate.', 'not-certificate');
  }
  const f = tbs.children;
  let i = 0;
  let version = 1;
  if (f[i].tag === 0xa0) {
    version = Number(readBigInt(f[i].children[0])) + 1;
    i++;
  }
  const serialNode = f[i++];
  i++; // signature algorithm
  const issuerNode = f[i++];
  const validity = f[i++];
  const subjectNode = f[i++];
  const spkiNode = f[i++];
  let extensions = {};
  for (; i < f.length; i++) if (f[i].tag === 0xa3) extensions = parseExtensions(f[i].children[0]);

  const algNode = spkiNode.children[0];
  const keyOid = readOid(algNode.children[0]);
  const keyBits = spkiNode.children[1].content.subarray(1);
  const key = { oid: keyOid, type: 'unsupported' };
  if (keyOid === OID.rsaEncryption) {
    const rsa = parseOne(keyBits);
    key.type = 'rsa';
    key.n = readBigInt(rsa.children[0]);
    key.e = readBigInt(rsa.children[1]);
    key.bits = key.n.toString(2).length;
  } else if (keyOid === OID.ecPublicKey) {
    const params = algNode.children[1];
    const curveOid = params && params.tag === TAG.OID ? readOid(params) : null;
    const curve = curveOid && CURVES[curveOid];
    key.type = curve ? 'ec' : 'unsupported';
    key.curve = curve?.name ?? curveOid ?? 'explicit parameters';
    key.bits = curve?.bits ?? 0;
  } else if (keyOid === OID.rsassaPss) {
    key.type = 'rsa-pss';
  }

  const ku = extensions[OID.keyUsage] ? parseKeyUsage(extensions[OID.keyUsage].value) : null;
  const eku = extensions[OID.extKeyUsage] ? parseExtKeyUsage(extensions[OID.extKeyUsage].value) : null;
  const sanEmails = extensions[OID.subjectAltName] ? parseSanEmails(extensions[OID.subjectAltName].value) : [];
  const bc = extensions[OID.basicConstraints] ? parseBasicConstraints(extensions[OID.basicConstraints].value) : { ca: false };

  const subject = parseName(subjectNode);
  const issuer = parseName(issuerNode);
  const emails = [...new Set([...sanEmails, ...subject.filter(([k]) => k === 'E').map(([, v]) => v)])];

  return {
    der,
    version,
    serial: serialNode.content, // INTEGER contents as encoded, for IssuerAndSerialNumber
    serialHex: toHex(serialNode.content).toUpperCase(),
    issuerDer: issuerNode.bytes,
    subjectDer: subjectNode.bytes,
    issuer,
    subject,
    commonName: subject.find(([k]) => k === 'CN')?.[1] ?? '',
    organization: subject.find(([k]) => k === 'O')?.[1] ?? '',
    emails,
    notBefore: readTime(validity.children[0]),
    notAfter: readTime(validity.children[1]),
    spki: spkiNode.bytes,
    key,
    keyUsage: ku,
    extKeyUsage: eku,
    isCA: bc.ca,
    selfIssued: toHex(issuerNode.bytes) === toHex(subjectNode.bytes),
  };
}

const colonHex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');

/** Adds SHA-256 and SHA-1 fingerprints (SHA-1 is what Windows shows as "Thumbprint"). */
export async function describeCertificate(cert) {
  const [s256, s1] = await Promise.all([
    crypto.subtle.digest('SHA-256', cert.der),
    crypto.subtle.digest('SHA-1', cert.der),
  ]);
  return { ...cert, sha256: colonHex(new Uint8Array(s256)), sha1: colonHex(new Uint8Array(s1)) };
}

/**
 * Decides whether a certificate can be used to encrypt a PDF for its holder.
 * @returns {{usable:boolean, problems:string[], warnings:string[]}}
 */
export function assessCertificate(cert, now = new Date()) {
  const problems = [];
  const warnings = [];
  const ku = cert.keyUsage;
  if (cert.key.type === 'rsa') {
    if (cert.key.bits < 2048) {
      if (cert.key.bits < 1024) problems.push(`Its RSA key is only ${cert.key.bits} bits.`);
      else warnings.push(`Its RSA key is ${cert.key.bits} bits; 2048 or more is current practice.`);
    }
    if (ku && !ku.has('keyEncipherment')) problems.push('It is restricted to signing; its key usage does not allow encryption.');
  } else if (cert.key.type === 'ec') {
    if (ku && !ku.has('keyAgreement')) problems.push('It is restricted to signing; its key usage does not allow key agreement.');
    warnings.push(
      'It uses an elliptic-curve key. The file is standards-compliant, but whether Adobe Acrobat opens elliptic-curve encrypted PDFs has not been verified.',
    );
  } else if (cert.key.type === 'rsa-pss') {
    problems.push('Its key is an RSA-PSS signing key and cannot be used for encryption.');
  } else {
    problems.push(`Its key type (${cert.key.curve ?? cert.key.oid}) is not supported.`);
  }
  if (cert.isCA && !cert.selfIssued) {
    problems.push('It is a certification-authority certificate, not a person’s certificate.');
  } else if (cert.isCA) {
    warnings.push('It is marked as a certification authority. Personal self-signed IDs are sometimes made this way; confirm it is the recipient’s own.');
  }
  if (cert.notAfter < now) warnings.push(`It expired on ${cert.notAfter.toISOString().slice(0, 10)}.`);
  if (cert.notBefore > now) warnings.push(`It is not valid until ${cert.notBefore.toISOString().slice(0, 10)}.`);
  if (cert.extKeyUsage && !cert.extKeyUsage.includes(OID.emailProtection) && !cert.extKeyUsage.includes(OID.anyExtendedKeyUsage)) {
    warnings.push('It is not marked for email protection. Some PDF readers may not offer it for decryption.');
  }
  if (cert.selfIssued) warnings.push('It is self-issued, so nothing vouches for whose it is. Confirm the fingerprint with its holder.');
  return { usable: problems.length === 0, problems, warnings };
}

// ---- reading files ------------------------------------------------------------

const PEM_RE = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;

function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
}

function refusePrivateKey() {
  throw new CertificateImportError(
    'This file contains a private key. Only the recipient’s public certificate is needed, and a private key should never be shared. Ask the recipient for their certificate (.cer) instead.',
    'private-key',
  );
}

function certsFromSignedData(contentInfo) {
  const ci = contentInfo.children;
  if (!ci || ci[0].tag !== TAG.OID) return null;
  const type = readOid(ci[0]);
  if (type === OID.envelopedData) {
    throw new CertificateImportError(
      'This is an encrypted message. Encrypted messages do not carry certificates; use a signed message from the recipient instead.',
      'enveloped',
    );
  }
  if (type !== OID.signedData) return null;
  const signedData = ci[1].children[0];
  const certs = [];
  for (const child of signedData.children) {
    if (child.tag === 0xa0) {
      for (const choice of child.children) {
        if (choice.tag === TAG.SEQUENCE) certs.push(choice.bytes.slice());
      }
    }
  }
  return certs;
}

function looksLikePrivateKeyDer(root) {
  const c = root.children;
  if (!c || c.length < 2 || c[0].tag !== TAG.INTEGER) return false;
  const v = c[0].content.length === 1 ? c[0].content[0] : -1;
  // PKCS#12 PFX: version 3, then a ContentInfo.
  if (v === 3 && c[1].tag === TAG.SEQUENCE) return true;
  // PKCS#8 PrivateKeyInfo: version 0 or 1, AlgorithmIdentifier, OCTET STRING.
  if ((v === 0 || v === 1) && c[1].tag === TAG.SEQUENCE && c[2]?.tag === TAG.OCTET_STRING) return true;
  // PKCS#1 RSAPrivateKey: version 0 and eight more INTEGERs.
  if (v === 0 && c.length >= 9 && c.every((n) => n.tag === TAG.INTEGER)) return true;
  // SEC1 ECPrivateKey: version 1 then an OCTET STRING.
  if (v === 1 && c[1].tag === TAG.OCTET_STRING) return true;
  return false;
}

function certsFromDer(bytes) {
  let root;
  try {
    root = parse(bytes, 0);
  } catch {
    return null;
  }
  if (root.tag !== TAG.SEQUENCE || !root.children) return null;
  if (looksLikePrivateKeyDer(root)) refusePrivateKey();
  const first = root.children[0];
  if (first?.tag === TAG.SEQUENCE && root.children[2]?.tag === TAG.BIT_STRING) return [root.bytes.slice()];
  if (first?.tag === TAG.OID) return certsFromSignedData(root);
  return null;
}

function certsFromMime(text) {
  const re = /content-type:\s*application\/(?:x-)?pkcs7-(?:signature|mime)[\s\S]*?\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/gi;
  const found = [];
  let m;
  while ((m = re.exec(text))) {
    try {
      const certs = certsFromDer(fromBase64(m[1]));
      if (certs) found.push(...certs);
    } catch (err) {
      if (err instanceof CertificateImportError) throw err;
    }
  }
  return found;
}

/**
 * Pulls every certificate out of a file. Does not judge them; see
 * `assessCertificate`.
 * @param {Uint8Array} bytes
 * @returns {Promise<object[]>} described certificates, end-entity first
 */
export async function importCertificates(bytes) {
  const text = latin1(bytes.subarray(0, Math.min(bytes.length, 4 << 20)));
  let ders = [];

  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) refusePrivateKey();

  for (const m of text.matchAll(PEM_RE)) {
    const label = m[1];
    if (label === 'CERTIFICATE' || label === 'X509 CERTIFICATE' || label === 'TRUSTED CERTIFICATE') {
      ders.push(fromBase64(m[2]));
    } else if (label === 'PKCS7' || label === 'CMS') {
      ders.push(...(certsFromDer(fromBase64(m[2])) ?? []));
    }
  }

  if (!ders.length) {
    const viaDer = certsFromDer(bytes);
    if (viaDer) ders = viaDer;
  }
  if (!ders.length && /content-type:/i.test(text)) ders = certsFromMime(text);
  if (!ders.length) {
    // A bare base64 body, as some systems export .cer files.
    const compact = text.trim();
    if (/^[A-Za-z0-9+/=\s]+$/.test(compact) && compact.length > 200) {
      const viaB64 = certsFromDer(fromBase64(compact));
      if (viaB64) ders = viaB64;
    }
  }
  if (!ders.length) {
    throw new CertificateImportError(
      'No certificate was found in this file. Supported: .cer, .crt, .pem, .p7b, .p7c, .p7s, and signed emails saved as .eml.',
      'none-found',
    );
  }

  const seen = new Set();
  const certs = [];
  for (const der of ders) {
    const key = toHex(der);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      certs.push(await describeCertificate(parseCertificate(der)));
    } catch (err) {
      if (!(err instanceof CertificateImportError || err instanceof DerError)) throw err;
    }
  }
  if (!certs.length) throw new CertificateImportError('The certificate in this file could not be read.', 'unreadable');
  certs.sort((a, b) => Number(a.isCA) - Number(b.isCA));
  return certs;
}

/** A plain object safe to keep in localStorage (no BigInts). */
export function serializeCertificate(cert) {
  let s = '';
  for (const b of cert.der) s += String.fromCharCode(b);
  return { der: btoa(s), sha256: cert.sha256 };
}

export async function deserializeCertificate(stored) {
  return describeCertificate(parseCertificate(fromBase64(stored.der)));
}

export function certificateLabel(cert) {
  const who = cert.commonName || cert.organization || 'Unnamed certificate';
  return cert.emails.length ? `${who} <${cert.emails[0]}>` : who;
}

export { bytesToBigInt };
