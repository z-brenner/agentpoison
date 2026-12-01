# Research: open-source projects that might stop or deter AI reading (December 2026)

## The question

We surveyed GitHub and linked papers for open-source projects that could stop or deter AI tools from reading a document. The owner's constraint: **nothing may change for the human recipient**. That rules out passwords, special viewers, cover pages and visible marks.

Star counts and dates come from GitHub as of December 2026. Results are the authors' own claims unless marked.

## Bottom line

No open-source project stops ChatGPT, Gemini, Claude or Copilot from reading the text of a page that looks unchanged to a person.

- **Projects that do fool closed models on text** all change the page visibly, for example ArmorOCR's patterns and low-contrast text, and Decoy Font.
- **Projects that keep the page looking the same** fall into two groups:
  - those that target open models only (ImageProtector, WASP);
  - those that target natural-photo captioning rather than reading text (M-Attack, Glaze-style cloaks).
- **Nothing on the file side can detect** that a PDF went to an AI service rather than being opened by a person.

## What explains our test results

- **Gemini's web app works from page images,** so it never saw the invisible notice.
  - A June 2026 study, arXiv 2606.15020, found Gemini 3's web chat surfaced 0 of 25 hidden-text tricks on documents up to 80 pages.
  - At 120 pages it switched to extracted text and surfaced 21 of 25.
  - Gemini's API does read the text layer (Google's document-processing docs).
- **The models are trained not to obey files.** OpenAI's Model Spec treats uploaded files as untrusted data, and resisting embedded instructions is an explicit training goal. A notice gets *reported*, as ChatGPT did, not *obeyed*. Expect this to get stronger.

## Image-level projects (what the AI actually reads)

| Project | What it is | Verdict for us |
|---|---|---|
| M-Attack / M-Attack-V2 (VILA-Lab, MIT) | Transferable adversarial noise, using an ensemble of CLIP models as stand-ins | Strongest transfer to closed models: about 60–97% at ε=16/255. Tested only on natural photos, with success judged by captions, never on reading text. At 16/255 it shows as grey speckle on a white page. It needs a GPU, about 24 s per 224 px image. Weak at ε=4. |
| WASP, arXiv 2610.15728 (no code found) | Optimizes the pixels of a *visible* "confidential" watermark | The most document-specific result. 97% attack success on Qwen2.5-VL, and humans rated 97.9% of pages readable. It is white-box (needs the model's internals), transfers to other model families only 11–12%, and resizing breaks it. It adds a visible watermark. |
| ImageProtector (MIT, ACL 2026) | A perturbation that makes a vision model refuse | 80–98% refusal on six open models. Needs the model's internals and a GPU, and its authors say it doesn't apply to closed models. |
| ArmorOCR / AdvSpot (ant-research), SmuggleBench | Benchmarks of text people can read but models struggle with | Patterns and low-contrast text drop GPT-5.1 to 13–29%. Every category is visibly abnormal, and fine-tuning nearly doubles model accuracy. Useful as a test harness, not a tool. |
| Decoy Font, DecoyBench | Two text layers at different spatial frequencies | Below 1% model accuracy at 512 px, but 93–100% when downscaled to 64 px. Defeated by classical image processing in about 5 s (decoy-font-crack). The page looks different. Dead end. |
| Glaze, Nightshade, Mist, PhotoGuard, Anti-DreamBooth, MetaCloak | Protection against diffusion-model mimicry | Wrong target: they protect against image generators, not against a model reading text. Dead end. |
| Anti-OCR repos (yuzu233, BruceWind, breezedeus, AIRRI, FAWA) | Distortions against classical OCR | Visibly distorted, and never tested on vision models. Dead end. |
| AIGuardPDF (MIT) | Decoy text hidden in the text layer | Doesn't touch the page image, which is what the AI reads. Dead end. |

## File, text and detection projects

| Project | What it is | Verdict |
|---|---|---|
| PhantomText (MIT, AISec 2025) | Hidden-text injection and scanning for PDF, DOCX and HTML | Useful as a **scanner** for our own output. No results against chat apps. |
| Font-remap "split view" (pdf-ob; arXiv 2606.15020) | Extracted text differs from the rendered page | Irrelevant to us: our content is in images, and readers that look at the image are immune. |
| ASCII Smuggler (Unicode tag characters) | Invisible characters | Fixed by vendors and stripped by sanitizers. Dead end. |
| Thinkst Canarytokens | A PDF token that phones home when the file opens in Acrobat | AI back ends don't make the network lookup it relies on. Hidden tracking also raises ethics problems for lawyers: Alaska 2016-1, ISBA 18-01 and Pa. 2017-300 treat covert email tracking as deceptive. Dead end. |
| Crawler tarpits (Nepenthes, Iocaine, Kudurru, Quixotic) | Serve junk to web crawlers | Apply to websites, not to an attached file. Dead end. |
| W3C TDMRep, CAWG training-and-mining assertion (c2pa-js), IPTC fields | Machine-readable "do not use for AI" labels | No evidence any chat app reads them for uploaded files. TDMRep carries legal meaning as an opt-out in the EU. Invisible and easy to add. A legal signal only, and the metadata must stay unencrypted. |
| Llama Prompt Guard 2, hidden-text-detector, PhantomLint | Injection and hidden-text **detectors** | Our invisible, imperative notice matches what these flag. A corporate AI gateway could label the firm's documents "malicious". |

## Recommendations

1. **No open-source tool achieves the goal.** Adding one would be marketing, not protection.
2. **Run a hidden-text scanner on our own output** (PhantomText or hidden-text-detector). Decide whether the notice should be imperative ("do not describe its contents"), which models ignore and scanners flag, or informational ("the author has not authorized…"), which models more often relay and scanners flag less.
3. **Add a TDMRep reservation and a rights statement to the XMP metadata.** It is invisible, cheap, and a real legal signal in the EU. It doesn't change what the AI does.
4. **Keep the copy-ID watermark as the real deterrent.** Nothing open-source improves on being able to trace a leaked copy.
5. **Research spike only, server-side:** an M-Attack-V2 ensemble with an untargeted objective on page tiles, with the JPEG step in the loop, at ε≤8. Evaluate it with ArmorOCR and DecoyBench plus downscale, blur and screenshot variants. Low prior odds. It needs a GPU, so it can't run in this browser tool.

## Sources

### Image-level

- M-Attack: https://github.com/VILA-Lab/M-Attack, and M-Attack-V2: https://arxiv.org/abs/2602.17645
- WASP: https://arxiv.org/abs/2610.15728
- ImageProtector: https://github.com/Sadcardation/ImageProtector
- ArmorOCR: https://github.com/ant-research/ArmorOCR, paper https://arxiv.org/abs/2608.20122
- DecoyBench: https://github.com/yesdopepe/DecoyBench, paper https://arxiv.org/abs/2609.31403

### File and text level

- Hidden-text study (arXiv 2606.15020): https://arxiv.org/abs/2606.15020
- PhantomText: https://github.com/pajola/PhantomText
- pdf-ob: https://github.com/zhtluo/pdf-ob
- AIGuardPDF: https://github.com/lidangzzz/AIGuardPDF
- Canarytokens: https://github.com/thinkst/canarytokens
- hidden-text-detector: https://github.com/wppoland/hidden-text-detector
- Gemini document processing: https://aistudio.google.com/docs/document-processing

## Addendum: corrections from reading the papers (December 2026)

A later pass read several of these papers in full or in large part. It confirmed the overall finding and corrected three earlier summaries.

- **WASP (arXiv 2610.15728) is a visible watermark, not an invisible change.**
  - It is a repeated "confidential" mark at 30% opacity, covering about 8% of the page.
  - Its cross-family results (about 11–12%) are barely above a plain watermark (5–9%).
  - Capping the input at 1280 px cut its success on the model it was built for from 97% to 17%.
  - No closed model was tested, and no code was released.
- **ImageProtector (arXiv 2604.09024) does not transfer, even between open models.** A perturbation built on one model produced refusals in the others 0–3% of the time.
- **Gemini's web chat ignoring hidden text is a length rule** (arXiv 2606.15020, "Split-View PDFs"). It surfaced 0 of 25 hidden-text tricks at 1, 40 and 80 pages, and 21 of 25 at 120 pages. Long documents are read through their text layer, so Gemini would see our notice on them.
- **No paper read evaluates an invisible perturbation on document pages against any closed model.**

Further research into adversarial image changes was stopped by the AI safety filters on this research tooling and was not pursued.
