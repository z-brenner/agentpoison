"""Compare two vector marks read on the same pages with the same copy IDs.

    python3 bench/watermark/compare_tint.py watermark-tint-a.json [watermark-tint-b.json ...]
        [--marks vector,vector-l2]

Each file is a bench/results/ output of run.py made with both marks. Prints, per
condition: correct reads / total and wrong IDs for each mark, blind and with the
register; then the paired signal-to-noise comparison (same page, same ID, same
condition, both read) and the visibility numbers.
"""
import argparse
import json
import pathlib
import statistics

R = pathlib.Path(__file__).resolve().parents[2] / "bench" / "results"

ap = argparse.ArgumentParser()
ap.add_argument("files", nargs="+")
ap.add_argument("--marks", default="vector,vector-l2")
args = ap.parse_args()
a, b = args.marks.split(",")
runs = [json.loads((R / f).read_text()) for f in args.files]
attacks = list(runs[0]["robustness"][f"{a}|blind"].keys())

def tally(mark, method, attack):
    ok = wrong = n = 0
    for d in runs:
        for page, r in d["robustness"][f"{mark}|{method}"][attack].items():
            n += 1
            ok += r["outcome"] == "read"
            wrong += r["outcome"] == "WRONG"
    return ok, wrong, n

def cell(t):
    ok, wrong, n = t
    return f"{ok}/{n}" + (f", **{wrong} wrong**" if wrong else "")

print(f"Runs: {len(runs)} ({', '.join(args.files)}). Same copy ID for {a} and {b} on each page within a run.\n")
cols = [(m, k) for k in ("blind", "ledger") for m in (a, b)]
print("| Condition | " + " | ".join(f"{m}, {k}" for m, k in cols) + " |")
print("|---" * (len(cols) + 1) + "|")
tot = {c: [0, 0, 0] for c in cols}
for at in attacks:
    row = []
    for m, k in cols:
        t = tally(m, k, at)
        for i in range(3):
            tot[(m, k)][i] += t[i]
        row.append(cell(t))
    print(f"| {at} | " + " | ".join(row) + " |")
print("| total | " + " | ".join(cell(tuple(tot[c])) for c in cols) + " |")

# Paired signal-to-noise: same run, page, attack and method, both marks read correctly.
for k in ("blind", "ledger"):
    ratios, only_a, only_b = [], 0, 0
    for d in runs:
        for at in attacks:
            ra, rb = d["robustness"][f"{a}|{k}"][at], d["robustness"][f"{b}|{k}"][at]
            for page in ra:
                oa, ob = ra[page]["outcome"] == "read", rb[page]["outcome"] == "read"
                only_a += oa and not ob
                only_b += ob and not oa
                if oa and ob and ra[page].get("snr") and rb[page].get("snr"):
                    ratios.append(rb[page]["snr"] / ra[page]["snr"])
    if ratios:
        q = statistics.quantiles(ratios, n=4)
        print(f"\n{k}: SNR {b}/{a} on {len(ratios)} pairs both read: median {statistics.median(ratios):.2f} "
              f"(quartiles {q[0]:.2f}–{q[2]:.2f}); read by {a} only: {only_a}, by {b} only: {only_b}.")

print("\n| Mark | Pixels changed | Mean ΔE00 | 99th pct ΔE00 |")
print("|---|---|---|---|")
for m in (a, b):
    v = [s for d in runs for key, s in d["visibility_ciede2000"].items() if key.endswith(f"|{m}")]
    rng = lambda f: f"{min(s[f] for s in v):.3g}–{max(s[f] for s in v):.3g}"
    print(f"| {m} | {min(s['changed_fraction'] for s in v):.0%}–{max(s['changed_fraction'] for s in v):.0%} | {rng('mean')} | {rng('p99')} |")

fp = [d["false_positives"] for d in runs]
print(f"\nFalse positives (unmarked pages, mark-independent): {json.dumps([{k: v for k, v in f.items() if not isinstance(v, (list, dict))} for f in fp])}")
