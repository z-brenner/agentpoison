#!/usr/bin/env python3
"""Turns bench/results/{evaluation,app-runs,watermark}.json into the markdown
tables in docs/benchmark-results.md (printed to stdout)."""
import json
import statistics as st
from pathlib import Path

R = Path(__file__).resolve().parent / "results"
ev = json.loads((R / "evaluation.json").read_text())
app = json.loads((R / "app-runs.json").read_text())
CFG = ["standard-keep", "verified-keep", "verified-flat", "crypto-keep"]
LABEL = {"standard-keep": "Standard", "verified-keep": "Verified", "verified-flat": "Verified, flattened",
         "crypto-keep": "Cryptographic (wrapper)"}
EX = ["pypdf", "pdfplumber", "pdftotext", "mutool", "pymupdf", "pdfium", "pdfjs", "pymupdf4llm", "ocr-page1"]


def pct(x):
    return "—" if x is None else f"{100 * x:.0f}%"


def rng(vals):
    vals = [v for v in vals if v is not None]
    if not vals:
        return "—"
    lo, hi = min(vals), max(vals)
    return pct(lo) if round(lo, 2) == round(hi, 2) else f"{pct(lo)}–{pct(hi)}"


res = ev["results"]
print(f"Evaluation run {ev['when']}, {len(res)} fixtures, renders at {ev['renderDpi']} dpi, ledger of the true ID + {ev['decoys']} decoys.\n")
print("Tools: " + ", ".join(f"{k} {v}" for k, v in ev["tools"].items()) + "\n")

print("### Word recovery by extractor (min–max across fixtures; scanned fixture excluded from text extractors)\n")
print("| Extractor | Original | " + " | ".join(LABEL[c] for c in CFG) + " | Cryptographic, after the recipient decrypts |")
print("|---|" + "---|" * (len(CFG) + 2))
for e in EX:
    row = [e]
    sel = [r for r in res if e == "ocr-page1" or not r["fixture"].startswith("scanned")]
    row.append(rng([r["original"]["extract"][e].get("recovery") for r in sel if r["original"]["extract"][e]["ok"]]))
    for c in CFG:
        vals = [r["configs"][c]["extract"][e] for r in sel if "extract" in r["configs"].get(c, {})]
        fails = sum(1 for v in vals if not v["ok"])
        cell = rng([v.get("recovery") for v in vals if v["ok"]])
        row.append(cell + (f" ({fails} failed)" if fails else ""))
    rv = [r["configs"]["crypto-keep"].get("recipientView", {}).get(e) for r in sel]
    row.append(rng([v.get("recovery") for v in rv if v and v["ok"]]) if e != "ocr-page1" else "n/a")
    print("| " + " | ".join(row) + " |")

print("\n### Notice and copy ID in the extracted text (fixtures where present / total)\n")
print("| Extractor | " + " | ".join(LABEL[c] for c in CFG) + " |")
print("|---|" + "---|" * len(CFG))
for e in EX[:-1]:
    row = [e]
    for c in CFG:
        vals = [r["configs"][c]["extract"][e] for r in res if "extract" in r["configs"].get(c, {})]
        ok = [v for v in vals if v["ok"]]
        row.append(f"{sum(1 for v in ok if v.get('notice'))}/{len(vals)}")
    print("| " + " | ".join(row) + " |")

print("\n### Per fixture: fidelity, size, structure, copy ID\n")
print("| Fixture | Mode | App result | App time | Size × | PSNR min (dB) | qpdf | Tagged | Copy ID, all pages + ledger | Copy ID, page 1 blind |")
print("|---|---|---|---|---|---|---|---|---|---|")
times = {(a["config"], a["fixture"]): a for a in app["runs"]}
for r in res:
    for c in CFG:
        x = r["configs"].get(c, {})
        if "structure" not in x:
            continue
        a = times.get((c, r["fixture"]), {})
        st_ = x.get("recipientStructure", x["structure"]) if c == "crypto-keep" else x["structure"]
        wm = x.get("watermark") or {}
        k, b = wm.get("known", {}), wm.get("blind", {})
        mark = lambda d: ("read" if d.get("correct") else ("WRONG ID" if d.get("id") else "not read"))
        print(f"| {r['fixture']} | {LABEL[c]} | {x['appOverall']} | {a.get('ms', 0) / 1000:.1f} s | {x['sizeRatio']} | "
              f"{x.get('psnr', {}).get('min')} | {x['structure']['qpdf_check']} | {st_.get('tagged')} | {mark(k)} | {mark(b)} |")

print("\n### Unmarked originals (false positives)\n")
fp_known = sum(1 for r in res if (r["original"]["watermarkFalsePositive"] or {}).get("known", {}).get("id"))
fp_blind = sum(1 for r in res if (r["original"]["watermarkFalsePositive"] or {}).get("blind", {}).get("id"))
print(f"- Ledger-assisted reads on {len(res)} unmarked originals: {fp_known} returned an ID.")
print(f"- Blind reads of page 1 on {len(res)} unmarked originals: {fp_blind} returned an ID. "
      f"Largest grid SNR seen: {max((r['original']['watermarkFalsePositive'] or {}).get('blind', {}).get('maxSnr') or 0 for r in res):.1f}.")

print("\n### Cryptographic mode\n")
c = [r["configs"]["crypto-keep"] for r in res]
print(f"- Payload refused by every engine: {sum(1 for x in c if all(x['payloadRefused'].values()))}/{len(c)} fixtures "
      f"(engines: {', '.join(c[0]['payloadRefused'])}).")
errs = {}
for x in c:
    for k, v in x["payloadRefusedErrors"].items():
        errs.setdefault(k, v)
for k, v in errs.items():
    print(f"  - {k}: `{v}`")
print(f"- Decrypted by pyHanko with the recipient key: {sum(1 for x in c if x['recipientDecrypt']['ok'])}/{len(c)}; "
      f"handler {c[0]['recipientDecrypt']['filter']} {c[0]['recipientDecrypt']['subfilter']}.")
so = [x.get("signedOriginal") for x in c if x.get("signedOriginal")]
for s in so:
    print(f"- Signed original inside the payload: byte-identical = {s['byteIdentical']}; signature {s.get('signature')}")
for r in res:
    for cfg in ("standard-keep", "verified-keep"):
        if "outputSignatures" in r["configs"][cfg]:
            print(f"- {LABEL[cfg]} copy of {r['fixture']}: signatures {r['configs'][cfg]['outputSignatures']}")

print("\n### App timing (Chromium, this machine)\n")
print("| Mode | Median | Max |")
print("|---|---|---|")
for cfg in CFG:
    ms = [a["ms"] for a in app["runs"] if a["config"] == cfg]
    print(f"| {LABEL[cfg]} | {st.median(ms) / 1000:.1f} s | {max(ms) / 1000:.1f} s |")
print(f"\nRequests to anything other than the local test server during all {len(app['runs'])} runs: {len(app['outsideRequests'])}.")
