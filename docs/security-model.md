# Security, privacy and legal model

## What AgentPoison is, in security terms

The app has one way of protecting a file. Its output has these properties:

| Security property | Not a property |
|---|---|
| Provenance (copy ID), a notice to AI tools, a machine-readable rights reservation, and evidence from the checks that the copy opens, keeps its text and still carries a readable copy ID | Confidentiality. Anyone with the file can read it, and so can any AI it is uploaded to |

The app never calls its output "secure" because a particular AI product fails on it. A product that can't read a file today may read it tomorrow. The app makes no confidentiality claim. Version 0.2 also offered certificate encryption, which does provide confidentiality against anyone without a recipient's private key. It was removed in version 0.3 because it couldn't be made a one-step tool; the code and its documentation are in the git history at commit 6d5fd43.

## Threat model

**Deterred, made traceable or made legally clearer:**

- **A recipient uploads the document to an AI tool.** The notice states that uploading it to AI services is not authorized and asks that any summary mention the notice and the copy ID. The wording is statements plus one request, so prompt-injection filters do not read it as an attack: ProtectAI's open classifier scores it 0.98–1.00 "safe" inside document text, where the 0.3 wording scored ≈ 1.00 "injection" (`docs/research-2026-12-08.md`). The text reservation (TDMRep, dc:rights) is machine-readable. The copy ID ties a recovered copy, page image or screenshot to the issued copy.
- **A copy leaks.** The copy ID identifies which issued copy it came from. That is evidence of the copy's provenance. It is not proof of who uploaded or leaked it, or that an upload happened.

**Not addressed:**

- An authorised recipient who reads, retypes, photographs, screenshots or prints the content.
- Vision-model reading of rendered pages. No published method reliably stops it while keeping pages pleasant for people to read (`docs/research-findings.md`).
- Removal of the watermark by someone who knows the scheme. It is a public, classical watermark.
- Compromise of the sender's browser or machine.

## Privacy

- **No upload.** Every step runs in the browser tab. The build's content security policy (`vite.config.js`) is: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self' blob: data:; object-src 'none'; form-action 'none'; base-uri 'none'`. The browser refuses any fetch, XHR, WebSocket, beacon or form submission to another origin.
- **Tested.** The end-to-end test and `bench/run-app.mjs` record every network request Chromium makes while protecting all fixtures in all modes. The result is zero requests to anything but the local server (`bench/results/app-runs.json`, `outsideRequests: []`).
- **No telemetry, analytics, error reporting, CDN fonts or remote scripts.**
- **No beacons in the output.** Outputs contain no URLs that resolve when opened, no JavaScript, no remote images and no form submit actions. The output scan (`scanOutput`) fails the copy if any automatic action, script or non-web link is present. The input's scripts, automatic actions and attachments are removed first. Ordinary web links (http, https, mailto) are kept, because they do nothing unless the reader clicks them and readers ask before opening them. The TDMRep policy URL, if the user sets one, is plain metadata that no reader fetches.
- **Local storage** is listed in `docs/architecture.md`. The register holds file names, recipients, hashes and copy IDs, which are confidential in themselves. It lives in this browser profile (IndexedDB) and in any backup file the user saves or chooses, and can be exported or cleared. A backup file is written only by the browser, to a place the user picked; the page never sends it anywhere.
- **The installed app's service worker** (`src/sw-template.js`) stores and serves the app's own files, for same-origin GET requests only. It never sees a document: files are read in memory and downloads are `blob:` URLs. It makes no request to another origin. On hosts that send no CSP header (GitHub Pages), the worker script itself runs without a CSP; the page it serves still carries its `<meta>` policy. A new version is used once every tab of the old one is closed, so a page never mixes files from two versions.

## Keys and randomness

- **Copy IDs** come from `crypto.getRandomValues`. The register-matching false-match bound depends on this: it assumes nothing about the picture, only that IDs are random. `Math.random` is not used for anything security-relevant. pdf-lib uses it only to suffix resource names, and as an IV fallback in environments without Web Crypto, which no supported browser lacks.
- **No keys or certificates are handled.** The app asks for none and stores none.
- **The legacy "lock"** (an empty-password AES lock) remains in `src/protect.js` but the app doesn't use it. It was always labelled as a request to software, not protection.

## Document safety

- **No executable content is added.** The output scan rejects:
  - JavaScript, Launch, SubmitForm, ImportData and remote-GoTo actions;
  - URI actions with any scheme other than http, https or mailto;
  - open and additional actions;
  - RichMedia and other media;
  - XFA;
  - unexpected embedded files.
- **The input's active content is stripped.** Scripts, automatic actions, non-web links, media and attachments are removed from the marked copy, and unreachable objects are pruned so nothing lingers in the file.
- **No parser tricks.** The app does not rely on, or deliberately create, differences between PDF parsers. The vector copy ID is a set of ordinary filled paths in an `/Artifact` marked-content sequence. The notice is ordinary text in rendering mode 3, the same mechanism OCR software uses for its invisible text layer. When the bench found that MuPDF read the copy-ID rectangles as highlighter marks and split words for pymupdf4llm, the shapes were changed to remove the effect, not kept as an "advantage".
- **pdf.js runs with `isEvalSupported: false` and XFA disabled.** Its QuickJS engine for in-PDF JavaScript is not shipped.
- **Input is untrusted.** It is parsed by pdf-lib and pdf.js inside the browser sandbox.

## Signed PDFs

Any modification invalidates a digital signature's byte-range digest. The app:

1. detects signature fields and certification (DocMDP) on input;
2. stops and asks before marking a signed file, and explains that the copy's signatures will no longer validate;
3. records in the report that the copy's signatures are not valid.

It never silently re-saves a signed PDF, and it never changes the user's original file. If the recipient needs a valid signature, send the signed original. (The version 0.2 Cryptographic mode enclosed the signed original, unchanged, inside the encrypted copy; that mode was removed in 0.3.)

## Dependencies

| | Result |
|---|---|
| `npm audit` (2026-12-07) | 0 vulnerabilities in production and development dependencies |
| Shipped licences | MIT (pdf-lib fork and its dependencies culori, fflate, html-entities, node-html-better-parser), 0BSD (tslib), Apache-2.0 (pdf.js), OFL-1.1 (fonts) |
| AGPL tools | PyMuPDF, pymupdf4llm and mutool are used only as separate programs in the benchmark, and `tools/harden.py` is a legacy script. None is bundled into the web app |

## Legal and professional considerations

This section separates verified requirements, quoted from primary sources, from recommendations. It is not legal advice.

### Verified requirements and authority

| Topic | Source | What it says |
|---|---|---|
| Electronic filing (federal) | Administrative Office, *PDF-Related Functionality for Public Filers in NextGen CM/ECF* | CM/ECF rejects PDFs that are "Encrypted or password-protected" and PDFs that "Contains internal attachments" |
| Local filing rules | e.g. D.N.J. ("will not accept documents which have any PDF document security measures on"); W.D. Wis. ("cannot be password protected or encrypted") | Same |
| Searchable filings | 2d Cir. L.R. 25.1(e) | "A PDF must be text-searchable." |
| Discovery productions | Fed. R. Civ. P. 34(b)(2)(E)(ii) and the 2006 committee note | ESI should not be produced "in a form that removes or significantly degrades" searchability. Flattened copies do exactly that |
| Electronic service | Fed. R. Civ. P. 5(b)(2)(E) | Requires written consent. The consent can specify format, and service is not effective if the sender learns it did not reach the person. An encrypted file the recipient cannot open raises this risk |
| Confidentiality duty | ABA Model Rule 1.6(c) and comment [18]; ABA Formal Op. 477R (2017) | Reasonable efforts to prevent unauthorised disclosure. "Particularly strong protective measures, like encryption, are warranted in some circumstances." |
| Generative AI | ABA Formal Op. 512 (2024) | Informed client consent is required before inputting client information into a self-learning AI tool |
| Accessibility (state and local government) | 28 C.F.R. part 35, subpart H (89 Fed. Reg. 31320, Apr. 24, 2024), with compliance dates extended by 91 Fed. Reg. (Apr. 20, 2026) to Apr. 26, 2027 and Apr. 26, 2028 | Conventional electronic documents, including PDFs, from covered entities (state courts and agencies included) must meet WCAG 2.1 AA. Flattened copies do not |
| Text and data mining reservation | Directive (EU) 2019/790, art. 4(3); W3C TDMRep Final Community Group Report (2024) | Rights holders may reserve TDM rights "in an appropriate manner, such as machine-readable means". TDMRep is one such means |
| Hidden text and candour | ABA Model Rules 4.4(a), 8.4(c); Alaska Bar Op. 2016-1 (covert tracking in emails); reported 2026 sanctions for hidden AI-directed text in court filings | Concealed content aimed at others can raise candour and deception issues |

### Recommendations (judgement, not requirements)

- Never file a protected copy with a court. File the original. The cover page, report and limitations panel say this.
- Do not use flattened copies for discovery productions or for anything subject to accessibility obligations. The app keeps text and tags for this reason and doesn't offer flattening.
- The notice is invisible text, by the owner's decision (no visible notice or stamp). In August 2026 *Elliott v. New York Bariatric Group* (Conn. Super. Ct.) sanctioned a litigant for hidden text aimed at AI tools and named "an opponent's production" as a vector. Our notice is truthful, states facts and asks for no advantage, which distinguishes it from the conduct sanctioned there, but the pattern (hidden text, addressed to AI, in a document sent to opposing counsel) is the same, and the risk falls on the user. Disclosure, below, is the main mitigation.
- Tell recipients that copies carry a notice and a copy ID. A suggested cover-letter sentence is in `docs/research-2026-12.md`. Disclosure strengthens deterrence and answers any concealment claim. The notice is invisible but not secret: select-all reveals it.
- Agree on the format of electronic service, including certificate encryption, with opposing counsel in writing before relying on it (FRCP 5(b)(2)(E)). Consider a protective-order clause on AI use (examples in `docs/research-2026-12.md`).
- Treat a watermark match as evidence that a recovered copy derives from a particular issued copy. Corroborate before alleging misconduct. False-match bounds are printed with each reading and in the tracing report, and measured error rates are in `docs/error-rates.md`. A copy ID typed or read from text carries a check character, so a misread or mistyped ID is reported as invalid instead of pointing to another recipient.
- Check certificate fingerprints out of band before relying on them.
