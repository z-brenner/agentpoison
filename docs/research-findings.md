# Research findings: which techniques work, and which don't

Each technique the brief named, or that came up in research, was put to six questions:

1. **Effect on AI**: does it stop or deter an AI system from reading the content, and against whom?
2. **Readers**: does an ordinary PDF reader still open and display it correctly?
3. **Recipient steps**: does the recipient have to do anything new?
4. **Legitimate use**: what does it cost in accessibility, search, printing and court filing?
5. **Bypass**: how easily is it undone, and by whom?
6. **Standards and ethics**: is it standards-conformant and free of deception, exploits and tracking?

Verdicts use the brief's five labels:

- **Implemented and verified**: built and measured in this repository.
- **Implemented but requires additional testing**: built, but a property depends on software that couldn't be tested here, such as Acrobat.
- **Experimental**
- **Incompatible with project requirements**
- **Technically infeasible**

The evidence for "verified" is in `docs/benchmark-results.md` and the automated tests.

## Summary

Since version 0.3 the app has one way of protecting a file: it keeps the text, adds the vector copy-ID pattern, the notice and the rights metadata, and runs every check. The "In the app" column says which techniques that includes. Certificate encryption, the wrapper and the advisory permissions were removed from the code in 0.3, to keep the app to one step, not because their verdicts changed; the code and measurements are in the git history at commit 6d5fd43. Flattening and the legacy lock are still in `src/protect.js` but not offered.

| Technique | Verdict | In the app |
|---|---|---|
| Recipient-certificate encryption (PDF public-key handler, AES-256) | **Implemented but requires additional testing**: encryption verified with pyHanko and OpenSSL; Acrobat opening not tested | Removed in 0.3 |
| Unencrypted wrapper with encrypted payload (ISO 32000-2 §7.6.7) | **Implemented and verified** (cover page and payload integrity); Acrobat's direct open of the payload not tested | Removed in 0.3 |
| Advisory permissions (print, copy) | **Implemented and verified**, labelled advisory | Removed in 0.3 |
| Invisible copy-ID watermark in page images (flattened pages) | **Implemented and verified**, with measured limits | No |
| Vector copy-ID pattern over original pages | **Implemented and verified**, with measured limits | Yes |
| AI notice as invisible text (render mode 3) | **Implemented and verified** for text extractors; its effect on AI behaviour is **experimental** | Yes |
| XMP rights metadata and W3C TDMRep reservation | **Implemented and verified** (well-formed, present); legal effect jurisdiction-dependent | Yes |
| Hash-chained local register (chain of custody) | **Implemented and verified** | Yes |
| Per-document verification report | **Implemented and verified** | Yes |
| Active-content stripping and output safety scan | **Implemented and verified** | Yes |
| Flattening to images to remove the text layer | **Implemented and verified**, but opt-in: OCR and vision models still read it, and it breaks accessibility | No |
| Optional content groups (OCGs) to hide or alternate content | **Incompatible with project requirements** | — |
| Standard-handler password encryption with an open password | **Incompatible with project requirements** for default use (recipient interaction; password must travel separately) | — |
| Empty-password "owner" lock | Kept as an off-by-default legacy option; **not a protection** | No |
| Selective encryption (attachments only, EFF crypt filter) | **Technically infeasible** for this purpose: readers refuse public-key files outright | — |
| Digital signature / certification of the output | **Incompatible with project requirements** for now: needs a signing key in the browser | — |
| PDF/A conformance for outputs | **Incompatible** with TDMRep and the encrypted modes; originals that are PDF/A are flagged | — |
| PDF/UA preservation | **Implemented and verified** in keep-text mode; lost when flattening (warned) | Yes |
| Adversarial perturbations against vision models | **Technically infeasible** to do reliably at a readable quality; not built | — |
| Font remapping and glyph scrambling (text extracts as gibberish) | **Incompatible with project requirements** (breaks search, accessibility, copy; parser trick) | — |
| Prompt-injection text aimed at AI models | **Incompatible with project requirements** beyond a truthful notice | — |
| Tracking pixels, remote fonts, "phone home" scripts | **Incompatible with project requirements** (beacons) | — |
| DRM requiring a proprietary viewer or server (e.g. MIP, FileOpen) | **Incompatible with project requirements** (server, proprietary software) | — |

## Detail

### Recipient-certificate encryption (removed in 0.3)

1. **Effect on AI**: strong against anyone without a recipient's private key. AES-256 with a key sealed to the recipient's public key: no AI service can read what it cannot decrypt. None against the recipient: once they open it, they hold a plaintext PDF.
2. **Readers**: Acrobat and Acrobat Reader, and per vendor documentation Foxit and PDF-XChange. Not browsers, Preview, Poppler, MuPDF or phones. Measured: PDFium, PDF.js, Poppler, MuPDF, qpdf and pypdf refuse it.
3. **Recipient steps**: the recipient needs a certificate with its private key installed where Acrobat can use it. Many lawyers already have one for S/MIME. Opening may prompt for the digital ID's password or PIN, and no source documents a prompt-free open.
4. **Legitimate use**: CM/ECF rejects encrypted files. Screen readers keep working after opening (accessibility bit always set).
5. **Bypass**: needs the private key. Permissions are advisory once opened.
6. **Standards and ethics**: ISO 32000-2 §7.6.5, RFC 5652. Clean.

Sources: ISO 32000-2:2020 §7.6.5; Adobe, *Acrobat Document Security algorithm support*; PDFlib KB on certificate security; PDFium `cpdf_parser.cpp`, PDF.js `crypto.js`, Poppler `SecurityHandler.cc`. More in `docs/cryptographic-protection.md` at commit 6d5fd43.

### Unencrypted wrapper (§7.6.7) (removed in 0.3)

1. **Effect on AI**: an AI given the file sees one cover page. The bench measures what each extractor recovers from the wrapper.
2. **Readers**: every reader opens the wrapper. Whether Acrobat opens the payload directly is not tested.
3. **Recipient steps**: at most one click on the attachment.
4. **Legitimate use**: not for filing (CM/ECF rejects files with attachments).
5. **Bypass**: the payload is the encrypted file, with the same security as above.
6. **Standards and ethics**: ISO 32000-2 §7.6.7 (`AFRelationship /EncryptedPayload`, `/EP`, `/Collection`). Clean.

Sources: ISO 32000-2:2020 §7.6.7 and §14.13; ABCpdf `EncryptedPayloadElement` documentation; PDF Association presentation on encrypted payloads (pdfa.org, 2018).

### Copy-ID watermarks (image and vector)

1. **Effect on AI**: none on reading. Provenance only: a copy, screenshot or page image found later can be tied to the issued copy.
2. **Readers**: not noticeable in normal viewing, and prints normally. Measured mean colour difference on the changed pixels: ΔE00 0.70–0.73 for the image marks and 0.66–0.69 for the vector mark since 0.5 (1.03–1.07 at the 0.4 tint, which was faintly visible on close inspection at high zoom). Keep-text copies score 44.6–45.3 dB PSNR against the original in PDFium (46–47 dB at the 0.4 tint).
3. **Recipient steps**: none.
4. **Legitimate use**: the vector pattern keeps text, tags and links. It is an `/Artifact`, which screen readers skip.
5. **Bypass**: a public scheme. Someone who knows it can blur or repaint the cells, and heavy JPEG, grayscale (v1), small crops and some print-scan paths destroy it. The measured limits are in the benchmark.
6. **Standards and ethics**: ordinary graphics, no beacons. A match is evidence of copy provenance, not proof of an upload or of who made it.

Design: repeated-tile synchronisation, CRC-16 error detection, ledger-assisted nearest-ID decoding with a computed false-match bound, and multi-page pooling.

Sources: Kutter, Jordan & Bossen, "Digital watermarking of color images using amplitude modulation", *J. Electronic Imaging* 7(2) (1998), for blue-channel embedding; Kalker et al., "A video watermarking system for broadcast monitoring" (SPIE 1999), for tile synchronisation; Cox, Miller, Bloom et al., *Digital Watermarking and Steganography* (2nd ed., 2008), for error-detecting payloads and false-positive analysis.

### AI notice (invisible text)

1. **Effect on AI**: when a model reads the PDF's text layer, it receives the notice. Whether it acts on it is model-dependent. Earlier testing found ChatGPT mentioned it and Gemini did not, because its app reads PDF pages as images (`docs/research-2026-12.md`). A screenshot carries no notice. pymupdf4llm drops invisible text, so its output contains no notice (measured).
2. **Readers**: no ink on the page.
3. **Recipient steps**: none.
4. **Legitimate use**: screen readers skip it (`/Artifact`). Select-all reveals it.
5. **Bypass**: trivial to delete with an editor.
6. **Standards and ethics**: truthful, and asks the model to inform its user. It does not instruct the model to refuse, lie or act against its user. Disclose it to recipients (see the security model).

Verdict: implemented and verified as delivered text; **experimental** as a behavioural control.

### XMP rights and TDMRep

1. **Effect on AI**: a machine-readable reservation (`tdm:reservation 1`) and rights statement. Crawlers and dataset builders that honour TDMRep should skip the file. Chat uploads generally don't check it.
2–4. No visible effect.
5. **Bypass**: metadata is easy to strip.
6. **Standards and ethics**: W3C TDMRep Final Community Group Report (2024) and EU DSM Directive art. 4(3). TDMRep properties make a file fail PDF/A validation, per the TDMRep report.

### Flattening to images

1. **Effect on AI**: text extraction recovers only the notice. OCR reads them as well as it reads the original. Tesseract, with the English model, recovered 98–100% of page-1 words from the flattened copies of the English fixtures, the same as from the originals. On the multilingual fixture it recovered about 51% of both, because it has no model for the other scripts. Assume vision models read flattened pages as well as OCR does. It is friction against text-only pipelines, not protection.
2. **Readers**: opens everywhere. Pages look the same at normal zoom and are soft at high zoom. Files are larger.
3. **Recipient steps**: none.
4. **Legitimate use**: destroys search, selection, screen-reader access, links and forms. Fails 2d Cir. L.R. 25.1(e), FRCP 34 production expectations and WCAG.
5. **Bypass**: OCR.
6. **Standards and ethics**: clean, but harmful to accessibility. Hence opt-in, with warnings.

### Optional content groups

OCGs can hide content from display while leaving it in the file, or show different content when printed or viewed. Extractors ignore OCG visibility and read everything (1). Viewers differ in OCG handling (2). Using them to make an AI see different content than a person would deliberately exploit reader differences (6). **Incompatible.**

Source: ISO 32000-2 §8.11.

### Password encryption (standard handler)

An open password stops AI services that can't prompt for it (1). But it requires a password exchange for every recipient (3). Email gateways quarantine password-protected attachments (Microsoft Defender Safe Attachments documentation), and CM/ECF rejects them (4). Earlier rounds added it and then removed it (commit 8d52017). An owner-only, empty-password lock is ignored by pypdf, pdfplumber and PyMuPDF (5). Not a default. Kept only as an off-by-default "request" option.

### Selective encryption

ISO 32000-2 lets a file encrypt only its embedded files (the `EFF` crypt filter), leaving pages readable. With the public-key handler, every open-source engine tested refuses the whole file regardless. Measured. **Technically infeasible** as a way to keep the cover readable, so the wrapper is used instead.

### Signing or certifying the output

Certification (DocMDP) would show tampering. But it needs a signing key in the browser, which the brief's "never collect private keys" rules out unless the user supplies a smart card through a platform API browsers don't expose to pages. **Incompatible** for now. Input signatures are preserved by attaching the original (see the security model).

### PDF/A and PDF/UA

PDF/A forbids encryption (ISO 19005), and per the TDMRep report validators flag TDMRep properties. Outputs therefore don't claim PDF/A. The report notes when a PDF/A input loses conformance. PDF/UA (ISO 14289) tags survive the keep-text overlay, which is marked as an artifact. Measured with the PDF/UA fixture.

### Adversarial perturbations against vision models

Glaze, Nightshade, Mist and similar target training or style transfer, not reading text. Published attacks on OCR and multimodal reading either don't transfer across models or need visible distortion. This is summarised in `docs/research-2026-12-github.md`, with its addendum correcting earlier claims. **Not built.**

### Glyph scrambling, prompt injection, beacons, proprietary DRM

- **Glyph scrambling**: remapping fonts so text extracts as gibberish exploits extraction behaviour and breaks accessibility.
- **Prompt injection**: hidden instructions that try to make a model refuse or mislead its user are deceptive. A 2026 court sanctioned hidden AI-directed text in filings (`docs/research-2026-12.md`).
- **Beacons**: tracking pixels and callbacks are excluded by the brief and by bar ethics opinions on covert tracking (Alaska Bar Op. 2016-1).
- **Proprietary DRM**: Microsoft Purview Information Protection and similar systems need a server and accounts, and some need a proprietary viewer.

All four: **incompatible.**

## Earlier research in this repository

- `docs/research-2026-12.md`: what recipients' AI tools receive, notice wording, legal guardrails.
- `docs/research-2026-12-friction.md`: upload friction and deterrence.
- `docs/research-2026-12-github.md`: open-source anti-AI projects, with corrections.
