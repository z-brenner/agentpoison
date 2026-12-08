// Builds a throwaway test PKI with OpenSSL: a CA, recipient certificates of
// each supported kind, and the container formats people actually send.
// Everything is synthetic and created fresh in a temporary directory.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function have(cmd, args = ['--version']) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function havePyhanko() {
  try {
    execFileSync('python3', ['-c', 'import pyhanko'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const ossl = (dir, args, input) => execFileSync('openssl', args, { cwd: dir, input, stdio: ['pipe', 'pipe', 'pipe'] });

let cached;

export function makePki() {
  if (cached) return cached;
  const dir = mkdtempSync(path.join(tmpdir(), 'agentpoison-pki-'));
  writeFileSync(
    path.join(dir, 'ee.cnf'),
    [
      '[rsa_enc]',
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage=emailProtection',
      'subjectAltName=email:recipient@example.test',
      '[ec_enc]',
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,keyAgreement',
      'extendedKeyUsage=emailProtection',
      'subjectAltName=email:ec.recipient@example.test',
      '[sign_only]',
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,nonRepudiation',
      '',
    ].join('\n'),
  );
  ossl(dir, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '3650', '-subj', '/CN=Synthetic Test CA/O=AgentPoison Tests']);

  const issue = (name, keyArgs, ext, subj) => {
    ossl(dir, ['req', '-new', ...keyArgs, '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', subj]);
    ossl(dir, ['x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.crt`, '-days', '825', '-extfile', 'ee.cnf', '-extensions', ext]);
  };
  issue('rsa', ['-newkey', 'rsa:2048'], 'rsa_enc', '/CN=Robin Recipient/O=Example Opposing LLP/emailAddress=recipient@example.test');
  issue('ec256', ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256'], 'ec_enc', '/CN=Elliptic Recipient/O=Example LLP');
  issue('ec384', ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-384'], 'ec_enc', '/CN=Elliptic 384 Recipient/O=Example LLP');
  issue('signonly', ['-newkey', 'rsa:2048'], 'sign_only', '/CN=Signing Only/O=Example LLP');

  ossl(dir, ['x509', '-in', 'rsa.crt', '-outform', 'DER', '-out', 'rsa.cer']);
  ossl(dir, ['crl2pkcs7', '-nocrl', '-certfile', 'rsa.crt', '-certfile', 'ca.crt', '-outform', 'DER', '-out', 'bundle.p7b']);
  ossl(dir, ['pkcs12', '-export', '-inkey', 'rsa.key', '-in', 'rsa.crt', '-out', 'rsa.p12', '-passout', 'pass:test']);
  writeFileSync(path.join(dir, 'msg.txt'), 'Synthetic signed message for certificate import tests.\n');
  ossl(dir, ['cms', '-sign', '-in', 'msg.txt', '-signer', 'rsa.crt', '-inkey', 'rsa.key', '-certfile', 'ca.crt', '-out', 'signed.eml']);
  ossl(dir, ['cms', '-sign', '-binary', '-in', 'msg.txt', '-signer', 'rsa.crt', '-inkey', 'rsa.key', '-outform', 'DER', '-out', 'smime.p7s']);
  ossl(dir, ['cms', '-encrypt', '-in', 'msg.txt', '-recip', 'rsa.crt', '-outform', 'DER', '-out', 'enveloped.p7m']);

  const read = (f) => new Uint8Array(readFileSync(path.join(dir, f)));
  cached = { dir, read, file: (f) => path.join(dir, f) };
  return cached;
}

/** Decrypts DER CMS EnvelopedData with OpenSSL; returns the plaintext or throws. */
export function opensslDecrypt(pki, derBytes, name) {
  const inFile = path.join(pki.dir, `cms-${Date.now()}-${Math.random().toString(16).slice(2)}.der`);
  writeFileSync(inFile, derBytes);
  return execFileSync(
    'openssl',
    ['cms', '-decrypt', '-inform', 'DER', '-in', inFile, '-inkey', pki.file(`${name}.key`), '-recip', pki.file(`${name}.crt`)],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

/** Runs the pyHanko oracle (test/helpers/oracle.py). */
export function pyhankoDecrypt(pki, pdfBytes, name, decryptedOut) {
  const inFile = path.join(pki.dir, `pdf-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`);
  writeFileSync(inFile, pdfBytes);
  const oracle = path.join(path.dirname(new URL(import.meta.url).pathname), 'oracle.py');
  const args = [oracle, inFile, pki.file(`${name}.key`), pki.file(`${name}.crt`)];
  if (decryptedOut) args.push(decryptedOut);
  return JSON.parse(execFileSync('python3', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString());
}
