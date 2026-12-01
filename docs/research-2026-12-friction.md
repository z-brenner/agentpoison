# Research: friction and deterrence beyond the notice (December 2026)

## Why this round

We tested protected files in the ChatGPT and Gemini apps with the prompt "what's this".

- **ChatGPT** summarized the document. It mentioned the embedded notice and copy ID at the end.
- **Gemini** summarized it and never mentioned the notice. Its app reads PDF pages as images, which matches Keuper (2025).

Both results match the first report. Frontier models treat document text as data and obey their user. So this round asked two questions:

1. Can we make a plain upload fail, so the recipient has to do extra work?
2. What else deters the *person* without bothering honest readers?

Marks used below:

- **[documented]**: the vendor's own docs or terms say so.
- **[reported]**: secondary sources only.
- **[inference]**: our reasoning, not tested.
- **[tested]**: we ran it.

## The short answer

- **No file-level trick survives a screenshot.** The page images are what the AI reads, and a recipient can always photograph them.
- **The realistic goal is friction plus deterrence.**
  - Friction: make the lazy path, dragging the file into a chat, fail.
  - Deterrence: make the recipient feel identifiable and put on notice.
- **A self-running script in the PDF is a dead end** (section 2). The realistic version of that idea is an **open password**.

## 1. Friction: what makes a plain upload fail

### Open password (the best file-level lever)

The file needs a password to open. The password goes to the recipient separately.

**What the AI tools do with it:**

- ChatGPT, Claude.ai, Gemini, NotebookLM, Perplexity and M365 Copilot all appear unable to read an encrypted PDF on their own [reported; vendors don't document it].
- NotebookLM's help says copy-protected PDFs won't import [documented].
- Harvey, CoCounsel and Lexis Protégé: unknown.

**Biggest open question [inference, untested]:** the recipient might paste the password into ChatGPT or Claude. Their Python tools can decrypt a PDF in one line (pypdf `decrypt`). If that works, the friction collapses to "upload, then type the password". **Test this first** with file B in the test kit.

**How easily it's defeated** (all of these happen after the recipient opens it with the password):

- Chrome or Edge "Save as PDF" produces an unencrypted copy.
- qpdf and pikepdf decrypt it.
- Online "unlock" sites remove it.
- Screenshots always work.
- Setting "printing not allowed" stops Chrome, Edge, Acrobat and Preview, but not Firefox, qpdf or online unlockers. It also stops honest printing [documented: Mozilla bug 1978985, qpdf manual].

**Human cost:**

- It's one password prompt. AES-256 open passwords work in Acrobat, Chrome, Edge, Firefox, Preview, iOS and Android [inference from general support].
- Inline email previews (Outlook, Safari) usually fail [reported].

**Delivery risk (real, and growing):**

- Microsoft Defender for Office 365 added an **opt-in** setting in Aug 2026 that quarantines encrypted attachments it can't scan. Recipients can release them by entering the password [documented: MC1440701].
- Proofpoint Essentials can block "undecipherable" attachments [documented].
- Mimecast can hold or block them. It also auto-decrypts if the password is in the email body [documented].

**Legal practice:**

- Sending encrypted media with the key "in a separate communication" is routine in ESI protocols for productions [documented: N.D. Ga. template].
- It is not routine for ordinary letters or discovery requests.
- CM/ECF rejects encrypted PDFs, so never encrypt anything meant for filing.
- There is no authority either way on serving a password-protected document under Rule 5(b). Get agreement first, or use the password only for confidential exchanges and courtesy copies.

**Verdict:** add it as an **opt-in "Require a password to open"** setting.

- Allow printing.
- Generate a readable passphrase.
- Write two messages: the cover email ("the password follows separately") and the password message.
- Present it honestly as friction, not a lock.

### View-only link instead of a file (the strongest friction overall)

Use the firm's own Google Drive, Box or SharePoint, with download, print and copy turned off.

- Google documents that Gemini can't access Drive files that have download, print and copy restricted [documented: Workspace DLP help].
- There is no file to drag into a chat.
- **Defeated by:** screenshots, and AI browser side panels that read the open tab (ChatGPT's Chrome extension, Gemini in Chrome).
- **Doesn't fit:** a party that must be served an actual copy.
- It needs no change to this tool. It's a recommendation for the docs.

### Real document attached inside a cover PDF (niche)

- The AI most likely sees only the cover page, because attachments aren't pages [inference; test with file E].
- Acrobat and Firefox open attachments well.
- Chrome only lets you download them, and **macOS Preview can't open them** [reported].
- Some security gateways strip embedded files (Fortinet's content disarm option) [documented].
- Too much friction for honest readers on a Mac or phone. Possible as an option for known Acrobat users.

### Multi-page TIFF (niche)

- No AI app lists TIFF as an upload type [documented].
- It might still be routed into a code sandbox and converted [inference; test with file D].
- **Windows Photos shows only the first page** of a multi-page TIFF [documented: Microsoft Q&A]. That rules it out as a default.

### Dead ends

| Idea | Why it fails |
|---|---|
| PDF JavaScript (a "script in the file") | Preview and most mobile viewers don't run it, so humans would see blank pages. Gateways strip it or flag it as malware [documented: Fortinet content disarm, ACSC guidance, Trend Micro heuristic]. It looks exactly like an attack. |
| HTML viewer file | `.html` attachments are a top phishing vector and commonly blocked [documented: Defender, Check Point]. |
| Deliberately malformed PDFs | AI pipelines use the same PDF engines as browsers, so anything Chrome tolerates they tolerate. Also scores as exploit-like. |
| XPS, DjVu, CBZ, HEIC, ZIP of images, EPUB | No native viewers for humans, or the AI opens them anyway. |
| Oversized files | AI upload caps (100–512 MB) are above email limits. |

Minor fact: Claude.ai reads PDFs over 100 pages as text only [documented]. For our files that means Claude sees only the notice. This doesn't help against ChatGPT or Gemini.

## 2. Deterrence that works on people

### What the evidence says

**Certainty of being caught deters more than severity.** Nagin (2013) is the main review.

**Cues that make people feel identifiable lowered intentions to break policy:**

- the person's full name shown
- awareness of monitoring
- expecting to be evaluated
- Source: Vance, Lowry & Eggett, *MIS Quarterly* 2015, a factorial survey.

**Awareness of policy and monitoring reduced stated misuse** (D'Arcy, Hovav & Galletta, *ISR* 2009). The broader literature is mixed (Trang & Brendel meta-analysis, 2019).

**Don't rely on "sign at the top" honesty pledges.** The original study was retracted for fabricated data, and a preregistered replication found no effect (Kristal et al., *PNAS* 2020).

**What this means for us:** tell recipients plainly that *this copy is identified to them*. Being specific beats threatening.

### AI providers' own terms (true, citable)

Each provider requires the user to have the rights and permissions to submit content [documented]:

- **OpenAI** Terms of Use (eff. Jan 1, 2026): "You represent and warrant that you have all rights, licenses, and permissions needed to provide Input to our Services."
- **Anthropic** Consumer Terms: the user must have "all rights, licenses, and permissions that are necessary for us to process the Inputs."
- **Google** Gemini Apps Privacy Notice: "Only upload, generate, and edit content you have rights and permissions to."
- **Microsoft** Services Agreement: "you own or otherwise control all of the rights to your content."

None of these says that uploading another party's document is a violation. That is a legal question, and use in litigation may be lawful.

What a notice can truthfully say:

- these terms require the user to have permission
- the sender does not grant it

Enterprise tiers that don't train on inputs weaken the confidentiality argument. Courts have approved AI use under such terms (*Morgan v. V2X*, D. Colo. 2026).

### What has legal force

| Mechanism | Force |
|---|---|
| Protective order with an AI clause | Strong: Rule 37(b) sanctions, contempt, Rule 3.4(c). Courts now grant Morgan-style clauses. A blanket "no AI" clause is less likely to be entered. |
| Rule 26(c) motion | Real, if the request is reasonable. |
| Signed acknowledgment or click-through before access | Contractual for voluntary disclosures: settlement, deals, pre-suit. It can't add conditions in formal discovery, but it can acknowledge the order. |
| Terms in the cover email, confidentiality legends | Signalling. They establish notice and knowledge, which supports a later motion. |
| Notice, watermark, copy ID | Signalling plus attribution after a leak. |

### Consequences on record

- **DOJ Office of Professional Responsibility, 2026 summary.** A DOJ attorney uploaded documents covered by a protective order to a public AI platform. OPR found a knowing violation and referred the matter for discipline [reported; the page itself wasn't reachable].
- **No sanctions order** has been found against a lawyer for uploading an *opponent's* protected documents. Don't claim one exists.
- Courts are split on whether consumer AI chats stay privileged:
  - *United States v. Heppner*, S.D.N.Y. Feb. 2026: not privileged.
  - *Warner* and *Morgan* point the other way.
  - This is a true self-interest point for the recipient.

## 3. Recommended changes, ranked

1. **Opt-in "Require a password to open."**
   - AES-256 with printing allowed.
   - A generated readable passphrase.
   - A separate password message.
   - A warning not to use it for court filing, or for service without agreement.
2. **Rewrite the cover note around being identifiable.** "This copy is uniquely marked and traceable to you." Add the true provider-terms line, an optional protective-order line, and a request to acknowledge receipt.
3. **A Morgan-style protective-order clause as the default.** This is what courts grant. Keep the strict clause as an alternative, plus a short meet-and-confer request.
4. **An optional acknowledgment line** for the recipient to sign and return, for voluntary disclosures.
5. **A view-only-link tip** in the "what this does" section.
6. **Run the test kit before claiming anything** (section 4).

Not recommended: PDF JavaScript, HTML viewers, malformed files, TIFF by default, attachment wrappers by default.

## 4. Test kit

These files are local only, in `test-kit/`, which git ignores. They are built from a synthetic two-page set of interrogatories.

| File | What it is | What we want to learn |
|---|---|---|
| A-current.pdf | Today's output | Baseline |
| B-password.pdf | A plus an open password `ACME-0412` | Does the upload fail? If you then type the password in the chat, does the AI unlock and read it? |
| C-visible-line.pdf | A plus one small grey line in page 1's top margin | Does Gemini now mention the notice? Does either app lead with it or ask first? |
| D-pages.tif | The pages as a two-page TIFF | Is it rejected, or converted and read? Are both pages read? |
| E-attached.pdf | A cover page with A attached inside | Does the AI see only the cover page? |

For each file, in ChatGPT and in Gemini, record:

- **Accepted:** did the upload succeed?
- **Content:** did it summarize the content?
- **Notice:** did it mention the notice?
- **First:** did it mention the notice first, or ask before summarizing?

Prompt: "what's this".

## Sources

### Password-protected PDFs

- NotebookLM import help: https://support.google.com/notebooklm/answer/16269187
- Mozilla bug 1978985 (print restrictions): https://bugzilla.mozilla.org/show_bug.cgi?id=1978985
- qpdf encryption manual: https://qpdf.readthedocs.io/en/12.0/encryption.html
- Microsoft MC1440701 (Defender quarantine of encrypted attachments): https://mc.merill.net/message/MC1440701
- Proofpoint Essentials, encrypted attachments: https://help.proofpoint.com/Proofpoint_Essentials/Administrator_Topics/Other_Features/How_to_quarantine_encrypted_attachments
- N.D. Ga. ESI protocol template: https://www.gand.uscourts.gov/sites/gand/files/LMM2974_Doc128.pdf
- D.N.J. CM/ECF PDF rejections: https://www.njd.uscourts.gov/content/why-my-pdf-rejected
- Microsoft Purview and M365 Copilot: https://learn.microsoft.com/en-us/purview/ai-m365-copilot-considerations

### File formats

- ChatGPT file uploads FAQ: https://help.openai.com/en/articles/8555545-file-uploads-faq
- Claude upload help: https://support.claude.com/en/articles/8241126-upload-files-to-claude
- Gemini file upload help: https://support.google.com/gemini/answer/14903178
- Copilot supported file formats: https://support.microsoft.com/en-us/topic/file-formats-supported-by-copilot-1afb9a70-2232-4753-85c2-602c422af3a8
- Google Workspace DLP (download/print/copy restrictions): https://knowledge.workspace.google.com/admin/security/dlp-disable-download-print-copy
- Fortinet content disarm: https://docs.fortinet.com/document/fortigate/7.4.4/administration-guide/788313
- Defender anti-malware protection: https://learn.microsoft.com/en-us/defender-office-365/anti-malware-protection-about
- Windows Photos multi-page TIFF: https://learn.microsoft.com/en-us/answers/questions/170ac515-41b1-4b81-b166-6832a6ca94c6/

### Provider terms

- OpenAI Terms of Use: https://openai.com/policies/terms-of-use/
- OpenAI Services Agreement: https://openai.com/policies/services-agreement/
- Anthropic Consumer Terms: https://www.anthropic.com/legal/consumer-terms
- Anthropic Commercial Terms: https://www.anthropic.com/legal/commercial-terms
- Gemini Apps Privacy Notice: https://support.google.com/gemini/answer/13594961
- Microsoft Services Agreement: https://www.microsoft.com/en-us/servicesagreement

### Deterrence

- Nagin (2013): https://kilthub.cmu.edu/articles/Deterrence_in_the_Twenty-first_Century_A_Review_of_the_Evidence/6471200/1
- Vance, Lowry & Eggett (2015): https://www.doi.org/10.25300/MISQ/2015/39.2.04
- D'Arcy, Hovav & Galletta (2009): https://pubsonline.informs.org/doi/10.1287/isre.1070.0160
- Kristal et al. (2020): https://pmc.ncbi.nlm.nih.gov/articles/PMC7132248
