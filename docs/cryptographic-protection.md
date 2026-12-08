# Cryptographic protection

> **Status: not in the app.** From version 0.3 the app has one way of protecting a file, with no options, and doesn't offer encryption. Encryption to recipients' certificates needs a certificate from every recipient and opens only in Adobe Acrobat or Reader, so it can't be a one-step tool. The code (`src/crypto/`, `src/pdf/pubsec.js`, `src/pdf/wrapper.js`) and its tests are kept, and this document describes them as they were measured in version 0.2.

This is how the Cryptographic mode worked, what it guarantees and what it doesn't, and what is still unverified.

## In one paragraph

The document is encrypted with the PDF standard's public-key security handler, to the certificates of the people who should read it. It uses AES-256, and the file key is sealed separately to each recipient's public key. No password or key is stored in the file. Without a matching private key the content can't be read by anyone, any AI service included. With one, the recipient reads the document normally and can do anything with it that their reader allows, including copying it or uploading it. Encryption controls who can open a file. It doesn't control what an authorised reader does next.

## What is built

| Part | Standard | Where |
|---|---|---|
| Security handler | ISO 32000-2:2020 §7.6.5, `/Filter /Adobe.PubSec`, `/SubFilter /adbe.pkcs7.s5`, `/V 5`, crypt filter `/AESV3` (AES-256-CBC) for strings and streams | `src/pdf/pubsec.js` |
| File key | SHA-256 over the 20-byte seed and every `/Recipients` entry, with the 4 permission bytes appended when metadata is encrypted (§7.6.5.3, Algorithm 7.6.5.3 for V 5) | `src/pdf/pubsec.js` |
| Per-recipient envelope | CMS EnvelopedData (RFC 5652). RSA: KeyTransRecipientInfo with RSAES-PKCS1-v1_5 (the Acrobat default), or RSAES-OAEP-SHA-256 as an advanced option. EC: KeyAgreeRecipientInfo, ephemeral-static ECDH (RFC 5753) with the X9.63 KDF and AES key wrap, on P-256, P-384 and P-521. The seed is content-encrypted with AES-256-CBC (RFC 3565) | `src/crypto/cms.js` |
| Certificate import | DER and PEM `.cer`/`.crt`/`.pem`, PKCS#7 `.p7b`/`.p7c`, S/MIME signed mail (`.p7s`, and `.eml` with a signature part), all parsed locally | `src/crypto/x509.js` |
| Wrapper | Unencrypted PDF 2.0 cover document with the encrypted file embedded as an encrypted payload (§7.6.7): `AFRelationship /EncryptedPayload`, `/EP` dictionary, `/Collection` with `/View /H` | `src/pdf/wrapper.js` |
| Packaging and self-check | Marks the payload (notice, copy ID, metadata), encrypts it, wraps it, then reads both back: the wrapper must contain no plaintext from the payload, the payload must parse, and the recipient count must match | `src/protect-core.js` (`packageForRecipients`, `checkEncrypted`) |

All randomness comes from `crypto.getRandomValues`. AES, SHA-256, ECDH and key wrap use Web Crypto. Web Crypto has no RSAES-PKCS1-v1_5, so that one public-key operation is a short BigInt modular exponentiation in `cms.js`. It uses only the recipient's public key.

## Keys: what the app sees and keeps

- **Only public certificates.** Import refuses PKCS#12 (`.p12`/`.pfx`), PEM private keys, and S/MIME *encrypted* messages, each with an error that says why. This is enforced in `importCertificates` and tested in `test/crypto.test.mjs` and the end-to-end test.
- **Certificates are remembered on this computer** (`localStorage`, key `agentpoison.certificates`), so the next file can go to the same people. "Forget" removes them. A certificate is public information. Remembering it reveals who you send to, so it is listed in the security model.
- **Nothing secret is stored in the output.** The seed exists only inside each recipient's envelope. The file key exists only in memory while the file is written.
- **The sender cannot open the output** unless they add their own certificate as a recipient. The certificate panel says so.

Each certificate is assessed before use (`assessCertificate`):

- **Refused:**
  - a key usage that forbids encryption (no keyEncipherment for RSA, no keyAgreement for EC);
  - RSA-PSS signing keys and unsupported key types;
  - CA certificates that are not self-issued;
  - RSA keys under 1024 bits.
- **Warned:**
  - RSA keys of 1024 to 2047 bits;
  - expired or not-yet-valid certificates;
  - self-issued certificates (check the fingerprint);
  - no email-protection extended key usage;
  - EC keys (whether Acrobat opens EC-encrypted files has not been verified here).

Revocation (CRL or OCSP) is not checked, because that would need a network request.

## Getting a recipient's certificate without a new tool

Most lawyers who have a certificate got it for S/MIME email or document signing. The usual ways to get one:

1. **They send you a signed email.** Signed S/MIME mail carries the sender's certificate. Save the message (`.eml`) or its `smime.p7s` attachment and drop it in. This is the lowest-friction route and is tested end to end.
2. **They export it.** Outlook (Contact, Certificates, Export), Apple Mail and Keychain (export `.cer`), and Acrobat (Preferences, Signatures, Identities and Trusted Certificates, Export) all produce a file the app reads.
3. **An organisation directory or a `.p7b` bundle** from their IT department.

A signing-only certificate (digitalSignature without keyEncipherment) is refused with that reason. Many qualified e-signature certificates are like this.

## What the recipient experiences

This was measured on the open-source engines and is otherwise documented from vendor sources, as the "Verified" column shows.

| Reader | Opens the encrypted PDF? | Verified |
|---|---|---|
| Adobe Acrobat / Acrobat Reader (Windows, macOS) | Yes, with the matching digital ID (`.p12`/`.pfx` or the Windows certificate store). AES-256 needs version 9 or later; EC recipients need XI or later | Vendor documentation; **not tested here** |
| Foxit PDF Editor / Reader | Documented as supporting certificate security | Vendor documentation; not tested |
| PDF-XChange | Documented as decrypting certificate-secured files | Vendor documentation; not tested |
| Chrome / Edge (PDFium) | No: "unsupported security handler" | Tested (`pypdfium2`), and in source |
| Firefox (PDF.js) | No: "unknown encryption method" | Tested, and in source |
| macOS Preview / iOS | No public-key support found in documentation | Not tested |
| Poppler (Evince, Okular, `pdftotext`), MuPDF, qpdf, pypdf | No | Tested |
| pyHanko (Python) | Yes, with the private key | Tested: every output in the bench decrypts |

So the encrypted file works in Acrobat-class desktop readers. Browsers, Preview and phones can't open it.

### Transparent authentication: the honest limit

The brief asked for opening without extra steps where possible. What the sources support:

- Acrobat on Windows can use a certificate in the Windows certificate store. With a smart card or a store-held key, opening can come down to selecting the ID, or a PIN prompt from the card middleware.
- With a `.p12`/`.pfx` digital ID, Adobe's own preference reference says the user is prompted for the password each time it is needed unless password saving is allowed (`bAllowPasswordSaving`).
- No source was found that documents a fully prompt-free open on any platform. The app therefore claims none. The cover page says "open it in Adobe Acrobat or Acrobat Reader with the digital ID for the certificate shown".

## The wrapper and why it exists

Every open-source engine refuses a PDF whose `/Encrypt` dictionary names the public-key handler, even when only the attachments are encrypted. Sending the encrypted file on its own would give most recipients an error dialog. So the encrypted file travels inside an ordinary PDF:

- **Any reader** opens the wrapper and shows one cover page. It names the sender, the recipients (by certificate subject and SHA-256 fingerprint) and the copy ID, and says how to open the attachment.
- **An AI tool or text extractor** given the wrapper gets the cover page and nothing else. The bench measures this for every extractor (see `docs/benchmark-results.md`).
- **The attachment** is marked as an encrypted payload per ISO 32000-2 §7.6.7. A reader that implements that clause should open the payload directly.

It is **untested** whether Acrobat goes straight to the payload or shows the cover and needs one click on the attachment. The cover page is written to work either way.

The app also offers the encrypted file on its own, for recipients known to use Acrobat.

## Permissions

The permission bits (printing, high-resolution printing, copying text) are written as the user chooses. Accessibility extraction (bit 10) is always allowed, so screen readers keep working. These bits are **advisory**: ISO 32000-2 §7.6.4.2 leaves enforcement to the reader, and any reader that holds the key can ignore them. The interface labels them as requests to the recipient's software, not controls.

## Signed originals

Re-saving a signed PDF invalidates its signatures. In Cryptographic mode the app asks first. If the user continues, the original is attached unchanged inside the encrypted payload (`AFRelationship /Source`), so the recipient still gets a copy whose signatures verify. The bench checks the attachment is byte-identical and that pyHanko validates its signature as intact. The marked copy itself no longer carries a valid signature, and the report says so.

## Threats this does and does not address

| Threat | Addressed? |
|---|---|
| The file is forwarded to someone else, or uploaded to an AI service, by anyone **without** a recipient's private key | Yes. The content is AES-256 encrypted and the key is not in the file |
| An email gateway, cloud drive or AI provider retains the attachment | Yes, for the payload. The provider sees the cover page and metadata only |
| The intended recipient opens it and uploads the decrypted content, prints it, screenshots it, or copies it out | **No.** No file format can stop an authorised reader from reproducing what they can see. The notice and copy ID still travel inside the decrypted document |
| A recipient's private key is compromised | No. Revocation isn't checked, and the file can't be re-keyed after sending |
| Metadata (title, sender, recipient subjects, copy ID) on the wrapper | Visible by design. Don't put privileged information in the title |

## Verification in this repository

- `test/crypto.test.mjs`: OpenSSL decrypts the CMS EnvelopedData for RSA-PKCS1, RSA-OAEP and EC P-256/384/521 recipients.
- `test/pubsec.test.mjs`: pyHanko decrypts the PDF. A wrong key fails, no plaintext from the document appears in the file, and the open-source readers refuse it.
- `test/protect-core.test.mjs`: the wrapper is clean, the payload decrypts, and the signed original inside is byte-identical.
- `test/e2e/app.e2e.mjs`: the built app is driven in Chromium. It refuses a `.p12`, imports an `.eml`, downloads the wrapper, `qpdf` extracts the payload and pyHanko decrypts it.
- `bench/evaluate.py`: every Cryptographic output for every fixture is decrypted with pyHanko, and every engine is checked to refuse the payload.

Not verified here: opening in Acrobat, Foxit, PDF-XChange or Windows certificate-store flows. These are listed as manual tests in `docs/benchmark-results.md`, marked not tested.

## References

- ISO 32000-2:2020, §7.6.4 (standard security handler and permissions, Table 22), §7.6.5 (public-key security handlers), §7.6.7 (unencrypted wrapper document).
- RFC 5652 (CMS), RFC 3565 (AES in CMS), RFC 5753 (ECC in CMS), RFC 8017 (PKCS #1 v2.2), RFC 3394 (AES key wrap).
- Adobe, *Acrobat Document Security algorithm support* (Acrobat_DocumentSecurityAlgoAll.pdf): ECC recipients from Acrobat XI; AES-256 from 9.0.
- Adobe, *Preference Reference: Security* (`bAllowPasswordSaving`).
- PDFlib knowledge base, *PDF certificate security – cryptographic details*: Acrobat DC does not support RSA-OAEP. This is a secondary vendor source; it is why OAEP is off by default.
- Source code checked for refusal: PDFium `cpdf_parser.cpp`, PDF.js `src/core/crypto.js`, Poppler `SecurityHandler.cc`, MuPDF `pdf-crypt.c`, qpdf `QPDF_encryption.cc`, pypdf `_encryption.py`.
