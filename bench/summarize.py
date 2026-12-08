#!/usr/bin/env python3
"""Turns bench/results/{evaluation,app-runs,watermark}.json into the markdown
tables in docs/benchmark-results.md (printed to stdout)."""
import json
import statistics as st
from pathlib import Path

R = Path(__file__).resolve().parent / "results"
ev = json.loads((R / "evaluation.json").read_text())
app = json.loads((R / "app-runs.json").read_text())
CFG = ["app"]
LABEL = {"app": "Protected copy"}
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
print("| Extractor | Original | " + " | ".join(LABEL[c] for c in CFG) + " |")
print("|---|" + "---|" * (len(CFG) + 1))
for e in EX:
    row = [e]
    sel = [r for r in res if e == "ocr-page1" or not r["fixture"].startswith("scanned")]
    row.append(rng([r["original"]["extract"][e].get("recovery") for r in sel if r["original"]["extract"][e]["ok"]]))
    for c in CFG:
        vals = [r["configs"][c]["extract"][e] for r in sel if "extract" in r["configs"].get(c, {})]
        fails = sum(1 for v in vals if not v["ok"])
        cell = rng([v.get("recovery") for v in vals if v["ok"]])
        row.append(cell + (f" ({fails} failed)" if fails else ""))
    print("| " + " | ".join(row) + " |")

print("\n### Phrase recovery by extractor (share of the original's 6-word phrases found; min–max)\n")
print("Word recovery counts words wherever they appear, so the protection notice and a cover page score a few percent "
      "even when none of the document's text is present. Phrase recovery does not.\n")
print("| Extractor | Original | " + " | ".join(LABEL[c] for c in CFG) + " |")
print("|---|" + "---|" * (len(CFG) + 1))
for e in EX:
    row = [e]
    sel = [r for r in res if e == "ocr-page1" or not r["fixture"].startswith("scanned")]
    row.append(rng([r["original"]["extract"][e].get("phrases") for r in sel if r["original"]["extract"][e]["ok"]]))
    for c in CFG:
        vals = [r["configs"][c]["extract"][e] for r in sel if "extract" in r["configs"].get(c, {})]
        row.append(rng([v.get("phrases") for v in vals if v["ok"]]))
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
print("| Fixture | App result | App time | Size × | PSNR min (dB) | qpdf | Tagged | Copy ID, all pages + ledger | Copy ID, page 1 blind |")
print("|---|---|---|---|---|---|---|---|---|")
times = {(a["config"], a["fixture"]): a for a in app["runs"]}
for r in res:
    for c in CFG:
        x = r["configs"].get(c, {})
        if "structure" not in x:
            continue
        a = times.get((c, r["fixture"]), {})
        st_ = x["structure"]
        wm = x.get("watermark") or {}
        k, b = wm.get("known", {}), wm.get("blind", {})
        mark = lambda d: ("read" if d.get("correct") else ("WRONG ID" if d.get("id") else "not read"))
        print(f"| {r['fixture']} | {x['appOverall']} | {a.get('ms', 0) / 1000:.1f} s | {x['sizeRatio']} | "
              f"{x.get('psnr', {}).get('min')} | {x['structure']['qpdf_check']} | {st_.get('tagged')} | {mark(k)} | {mark(b)} |")

print("\n### Unmarked originals (false positives)\n")
fp_known = sum(1 for r in res if (r["original"]["watermarkFalsePositive"] or {}).get("known", {}).get("id"))
fp_blind = sum(1 for r in res if (r["original"]["watermarkFalsePositive"] or {}).get("blind", {}).get("id"))
print(f"- Ledger-assisted reads on {len(res)} unmarked originals: {fp_known} returned an ID.")
print(f"- Blind reads of page 1 on {len(res)} unmarked originals: {fp_blind} returned an ID. "
      f"Largest grid SNR seen: {max((r['original']['watermarkFalsePositive'] or {}).get('blind', {}).get('maxSnr') or 0 for r in res):.1f}.")

print("\n### Signed input\n")
for r in res:
    for cfg in CFG:
        if "outputSignatures" in r["configs"].get(cfg, {}):
            print(f"- {LABEL[cfg]} of {r['fixture']}: signatures {r['configs'][cfg]['outputSignatures']}")

print("\n### App timing (Chromium, this machine)\n")
for cfg in CFG:
    ms = [a["ms"] for a in app["runs"] if a["config"] == cfg]
    print(f"Per file, signature question excluded: median {st.median(ms) / 1000:.1f} s, max {max(ms) / 1000:.1f} s.")
print(f"\nRequests to anything other than the local test server during all {len(app['runs'])} runs: {len(app['outsideRequests'])}.")

wm = json.loads((R / "watermark.json").read_text())
print(f"\n### Watermark robustness: page 1 of {len(wm['pages'])} fixtures at {wm['dpi']} dpi, "
      f"correct reads / wrong IDs (register of {wm['ledger_size']} IDs)\n")
keys = list(wm["robustness"])
print("| Condition | " + " | ".join(k.replace("|", ", ") for k in keys) + " |")
print("|---|" + "---|" * len(keys))
wrong_total = 0
for attack in wm["attacks"]:
    row = [attack]
    for k in keys:
        cells = wm["robustness"][k].get(attack, {})
        ok = sum(1 for v in cells.values() if v["outcome"] == "read")
        bad = sum(1 for v in cells.values() if v["outcome"] == "WRONG")
        wrong_total += bad
        row.append(f"{ok}/{len(cells)}" + (f", **{bad} wrong**" if bad else ""))
    print("| " + " | ".join(row) + " |")
print(f"\nWrong IDs in all {sum(len(c) for k in keys for c in wm['robustness'][k].values())} marked reads: {wrong_total}.")
fp = wm["false_positives"]
print(f"\nUnmarked input: {fp['trials']} reads, {fp['blind_false']} blind and {fp['ledger_false']} register false matches. "
      f"Grid SNR on unmarked input: median {fp['unmarked_max_snr']['median']}, max {fp['unmarked_max_snr']['max']}. "
      f"SNR of correct reads: min {fp['marked_read_snr']['min']}, median {fp['marked_read_snr']['median']}.")
print("\n| Mark | Pixels changed | Mean ΔE00 | 99th pct ΔE00 | Max ΔE00 |")
print("|---|---|---|---|---|")
by = {}
for k, v in wm["visibility_ciede2000"].items():
    by.setdefault(k.split("|")[1], []).append(v)
for m, vs in by.items():
    print(f"| {m} | {rng([v['changed_fraction'] for v in vs])} | {min(v['mean'] for v in vs)}–{max(v['mean'] for v in vs)} | "
          f"{min(v['p99'] for v in vs)}–{max(v['p99'] for v in vs)} | {max(v['max'] for v in vs)} |")
print(f"\nKnown-grid reads of whole documents: " + "; ".join(
    f"{f}: {'correct' if v['got'] == v['expected'] else 'WRONG' if v['got'] else 'not read'} (SNR {v['snr']:.0f})"
    for f, v in wm["known_grid"].items()))
print(f"\nBlind detection time per page: median {wm['detect_ms']['median']} ms, 90th percentile {wm['detect_ms']['p90']} ms, max {wm['detect_ms']['max']} ms.")
