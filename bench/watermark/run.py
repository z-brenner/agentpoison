#!/usr/bin/env python3
"""Watermark robustness and false-positive benchmark.

Renders fixture pages, embeds copy IDs with the same JavaScript the app uses
(src/watermark-core.js, via wm-cli.mjs), applies degradations with Pillow
(libjpeg for JPEG), and reads them back. Also runs the reader on unmarked
pages, under the same degradations, to measure false positives.

    python3 bench/watermark/run.py [--quick] [--fp-pages N] [--marks v1,v2,v3,vector,vector-pairs,...]

Marks: v1, v2, v3 are image marks (v1, v2 in the 3.5 x 2 inch "pairs" layout,
v3 in the 2 x 1.75 inch "cells" layout). Vector marks are what the app
writes: "vector" is the app's mark (pairs layout, tint 2, 2, 3 levels below
white since 0.5), "vector-113" the pairs layout at 0.3 and 0.4's tint 1, 1, 3,
"vector-cells" the cells layout tested for 0.4, "vector-cells-l2" the cells
layout at tint 2, 2, 3. Only "vector" is shipped. The 2, 2, 3 tint changes red
and green more but is a more neutral grey, so its colour difference
(CIEDE2000) is lower.

Writes bench/results/watermark.json.
"""
import argparse
import io
import json
import math
import os
import pathlib
import random
import secrets
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pypdfium2 as pdfium
from PIL import Image, ImageFilter, ImageEnhance

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIX = ROOT / "bench" / "fixtures" / "pdf"
OUT = ROOT / "bench" / "results"
CLI = ROOT / "bench" / "watermark" / "wm-cli.mjs"
DPI = 200  # the app's default ("Sharp")
VECTOR_MARKS = {  # name: overlay options
    "vector": {"layout": "pairs"},  # what the app writes (tint 2, 2, 3 since 0.5)
    "vector-113": {"layout": "pairs", "tint": {"r": 1, "g": 1, "b": 3}},  # the 0.3 and 0.4 mark
    "vector-cells": {"layout": "cells", "tint": {"r": 1, "g": 1, "b": 3}},  # tested for 0.4, not shipped
    "vector-cells-l2": {"layout": "cells", "tint": {"r": 2, "g": 2, "b": 3}},  # cells at the more neutral tint
}
SAME_ID_AS = {"vector-113": "vector", "vector-cells-l2": "vector-cells"}
RNG = random.Random(4242)
# Marks in the "cells" layout are read the way a reader would have to if that
# layout were ever written: searching both layouts. The shipped reader searches
# only "pairs" (src/watermark-core.js READ_LAYOUTS), and so do the false-positive runs.
CELLS_MARKS = {"v3", "vector-cells", "vector-cells-l2"}

PAGES = [  # (fixture, page index): a sparse, a dense, a coloured, a tabular, a scanned page
    ("interrogatories.pdf", 0),
    ("dense-exhibit.pdf", 0),
    ("letter.pdf", 0),
    ("financial-tables.pdf", 0),
    ("contract.pdf", 0),
    ("scanned.pdf", 0),
]


def render(pdf, index, dpi):
    page = pdfium.PdfDocument(str(pdf))[index]
    return page.render(scale=dpi / 72).to_pil().convert("RGB")


def jpeg(img, q, subsampling=None):
    buf = io.BytesIO()
    kw = {"quality": q}
    if subsampling is not None:
        kw["subsampling"] = subsampling
    img.save(buf, "JPEG", **kw)
    buf.seek(0)
    return Image.open(buf).convert("RGB")


def scale_to_dpi(img, dpi):
    f = dpi / DPI
    return img.resize((max(1, round(img.width * f)), max(1, round(img.height * f))), Image.LANCZOS)


def crop_in(img, x_in, y_in, w_in, h_in, dpi=150):
    small = scale_to_dpi(img, dpi)
    x, y, w, h = (round(v * dpi) for v in (x_in, y_in, w_in, h_in))
    return small.crop((x, y, min(small.width, x + w), min(small.height, y + h)))


def print_scan(img, seed):
    r = random.Random(seed)
    a = scale_to_dpi(img, 300).filter(ImageFilter.GaussianBlur(1.1))
    a = ImageEnhance.Brightness(a).enhance(0.97)
    a = ImageEnhance.Contrast(a).enhance(1.08)
    arr = np.asarray(a).astype(np.float32)
    arr += np.random.default_rng(seed).normal(0, 3.0, arr.shape)
    a = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    a = a.rotate(r.uniform(-0.8, 0.8), resample=Image.BICUBIC, fillcolor=(250, 250, 250))
    a = a.resize((round(a.width / 2), round(a.height / 2)), Image.LANCZOS)  # 150 dpi
    return jpeg(a, 85)


ATTACKS = {
    "png-200dpi": lambda im: im,
    "screenshot-110dpi": lambda im: scale_to_dpi(im, 110),
    "screenshot-72dpi": lambda im: scale_to_dpi(im, 72),
    "jpeg-q90-150dpi": lambda im: jpeg(scale_to_dpi(im, 150), 90),
    "jpeg-q75-150dpi": lambda im: jpeg(scale_to_dpi(im, 150), 75),
    "jpeg-q60-150dpi": lambda im: jpeg(scale_to_dpi(im, 150), 60),
    "jpeg-q50-150dpi": lambda im: jpeg(scale_to_dpi(im, 150), 50),
    "jpeg-q40-150dpi": lambda im: jpeg(scale_to_dpi(im, 150), 40),
    "jpeg-q75-100dpi": lambda im: jpeg(scale_to_dpi(im, 100), 75),
    "crop-top-third": lambda im: crop_in(im, 0, 0, 8.5, 11 / 3),
    "crop-4x3in": lambda im: crop_in(im, 1.3, 2.1, 4, 3),
    "crop-3x2in": lambda im: crop_in(im, 2.2, 4.4, 3, 2),
    "crop-2.5x1.5in": lambda im: crop_in(im, 1.1, 6.3, 2.5, 1.5),
    "grayscale-150dpi": lambda im: scale_to_dpi(im, 150).convert("L").convert("RGB"),
    "grayscale-jpeg-q75": lambda im: jpeg(scale_to_dpi(im, 150).convert("L").convert("RGB"), 75),
    "rotate-90": lambda im: scale_to_dpi(im, 120).rotate(90, expand=True),
    "rotate-180": lambda im: scale_to_dpi(im, 120).rotate(180, expand=True),
    "skew-1.5deg": lambda im: scale_to_dpi(im, 150).rotate(1.5, resample=Image.BICUBIC, fillcolor=(255, 255, 255), expand=True),
    "skew-3deg-jpeg75": lambda im: jpeg(scale_to_dpi(im, 150).rotate(-3, resample=Image.BICUBIC, fillcolor=(255, 255, 255), expand=True), 75),
    "print-scan-sim": lambda im: print_scan(im, 1),
}


def write_raw(img, path):
    rgba = img.convert("RGBA")
    path.write_bytes(rgba.tobytes())
    return {"in": str(path), "w": rgba.width, "h": rgba.height}


def run_cli(jobs, workers):
    chunks = [jobs[i::workers] for i in range(workers)]

    def go(chunk):
        if not chunk:
            return []
        p = subprocess.run(["node", str(CLI)], input=json.dumps(chunk), capture_output=True, text=True, check=True)
        return [json.loads(line) for line in p.stdout.splitlines() if line.strip()]

    with ThreadPoolExecutor(workers) as ex:
        out = {}
        for res in ex.map(go, chunks):
            for r in res:
                out[r["key"]] = r
    return out


def ciede2000_stats(orig, marked):
    """Visibility: CIEDE2000 between original and marked pixels that changed."""
    from math import atan2, cos, degrees, exp, radians, sin, sqrt

    a = np.asarray(orig.convert("RGB")).reshape(-1, 3).astype(np.float64)
    b = np.asarray(marked.convert("RGB")).reshape(-1, 3).astype(np.float64)
    changed = np.any(a != b, axis=1)
    if not changed.any():
        return {"changed_fraction": 0.0, "mean": 0.0, "p99": 0.0, "max": 0.0}
    idx = np.flatnonzero(changed)
    if idx.size > 200000:
        idx = np.random.default_rng(1).choice(idx, 200000, replace=False)

    def lab(rgb):
        c = rgb / 255.0
        c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
        m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
        xyz = c @ m.T / np.array([0.95047, 1.0, 1.08883])
        f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
        return np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]), 200 * (f[:, 1] - f[:, 2])], axis=1)

    L1, L2 = lab(a[idx]), lab(b[idx])
    # CIEDE2000 (Sharma et al. 2005), vectorised
    l1, a1, b1 = L1.T
    l2, a2, b2 = L2.T
    c1, c2 = np.hypot(a1, b1), np.hypot(a2, b2)
    cbar = (c1 + c2) / 2
    g = 0.5 * (1 - np.sqrt(cbar**7 / (cbar**7 + 25**7)))
    a1p, a2p = (1 + g) * a1, (1 + g) * a2
    c1p, c2p = np.hypot(a1p, b1), np.hypot(a2p, b2)
    h1p = np.degrees(np.arctan2(b1, a1p)) % 360
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360
    dlp, dcp = l2 - l1, c2p - c1p
    dh = h2p - h1p
    dh = np.where(c1p * c2p == 0, 0, np.where(dh > 180, dh - 360, np.where(dh < -180, dh + 360, dh)))
    dhp = 2 * np.sqrt(c1p * c2p) * np.sin(np.radians(dh / 2))
    lbp, cbp = (l1 + l2) / 2, (c1p + c2p) / 2
    hs = h1p + h2p
    hbp = np.where(c1p * c2p == 0, hs, np.where(np.abs(h1p - h2p) > 180, np.where(hs < 360, (hs + 360) / 2, (hs - 360) / 2), hs / 2))
    t = 1 - 0.17 * np.cos(np.radians(hbp - 30)) + 0.24 * np.cos(np.radians(2 * hbp)) + 0.32 * np.cos(np.radians(3 * hbp + 6)) - 0.20 * np.cos(np.radians(4 * hbp - 63))
    sl = 1 + 0.015 * (lbp - 50) ** 2 / np.sqrt(20 + (lbp - 50) ** 2)
    sc, sh = 1 + 0.045 * cbp, 1 + 0.015 * cbp * t
    rt = -2 * np.sqrt(cbp**7 / (cbp**7 + 25**7)) * np.sin(np.radians(60 * np.exp(-(((hbp - 275) / 25) ** 2))))
    de = np.sqrt((dlp / sl) ** 2 + (dcp / sc) ** 2 + (dhp / sh) ** 2 + rt * (dcp / sc) * (dhp / sh))
    return {"changed_fraction": round(float(changed.mean()), 4), "mean": round(float(de.mean()), 3),
            "p99": round(float(np.percentile(de, 99)), 3), "max": round(float(de.max()), 3)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="fewer pages and attacks")
    ap.add_argument("--fp-pages", type=int, default=0, help="extra unmarked page renders for false positives (all fixture pages are always used)")
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    ap.add_argument("--marks", default="v1,v2,v3,vector,vector-cells,vector-cells-l2", help="comma-separated marks to test")
    ap.add_argument("--out", default="watermark.json")
    args = ap.parse_args()
    marks = args.marks.split(",")
    image_versions = [int(m[1:]) for m in marks if m in ("v1", "v2", "v3")]
    vector_marks = [m for m in marks if m in VECTOR_MARKS]

    pages = PAGES[:3] if args.quick else PAGES
    attacks = dict(list(ATTACKS.items())[:8]) if args.quick else ATTACKS
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="wm-bench-"))
    ledger_noise = [secrets.token_hex(5).upper() for _ in range(999)]

    # 1. render and embed (v1 and v2)
    originals, embed_jobs, ids = {}, [], {}
    for fx, idx in pages:
        img = render(FIX / fx, idx, DPI)
        name = f"{fx[:-4]}-p{idx + 1}"
        originals[name] = img
        meta = write_raw(img, tmp / f"{name}.rgba")
        for version in image_versions:
            cid = secrets.token_hex(5).upper()
            ids[(name, version)] = cid
            embed_jobs.append({"key": f"{name}|v{version}", "op": "embed", **meta, "out": str(tmp / f"{name}.v{version}.rgba"),
                               "id": cid, "pxPerPt": DPI / 72, "version": version})
    emb = run_cli(embed_jobs, args.workers)
    assert all(r.get("ok") for r in emb.values()), emb

    marked, visibility = {}, {}
    for (name, version), cid in ids.items():
        w, h = originals[name].size
        raw = (tmp / f"{name}.v{version}.rgba").read_bytes()
        marked[(name, version)] = Image.frombytes("RGBA", (w, h), raw).convert("RGB")
        visibility[f"{name}|v{version}"] = ciede2000_stats(originals[name], marked[(name, version)])

    # vector copy ID over the original page (the "keep text" path), rendered by PDFium
    over_jobs = []
    for vm in vector_marks:
        for fx, idx in pages:
            name = f"{fx[:-4]}-p{idx + 1}"
            # A variant of a mark reuses that mark's ID on the same page, so
            # the comparison isn't confounded by how well one ID happens to read.
            cid = ids.get((name, SAME_ID_AS.get(vm))) or secrets.token_hex(5).upper()
            ids[(name, vm)] = cid
            over_jobs.append({"key": f"{name}|{vm}", "op": "overlayPdf", "in": str(FIX / fx), "out": str(tmp / f"{name}.{vm}.pdf"), "id": cid, **VECTOR_MARKS[vm]})
    run_cli(over_jobs, args.workers)
    for vm in vector_marks:
        for fx, idx in pages:
            name = f"{fx[:-4]}-p{idx + 1}"
            marked[(name, vm)] = render(tmp / f"{name}.{vm}.pdf", idx, DPI)
            visibility[f"{name}|{vm}"] = ciede2000_stats(originals[name], marked[(name, vm)])

    # 2. attacks on marked and unmarked pages
    detect_jobs = []
    for (name, version), img in marked.items():
        tag = version if isinstance(version, str) else f"v{version}"
        for an, fn in attacks.items():
            att = fn(img)
            meta = write_raw(att, tmp / f"{name}.{tag}.{an}.rgba")
            cid = ids[(name, version)]
            known = ledger_noise[:]
            known.insert(RNG.randrange(len(known) + 1), cid)
            lay = {"layouts": ["pairs", "cells"]} if tag in CELLS_MARKS else {}
            detect_jobs.append({"key": f"blind|{name}|{tag}|{an}", "op": "detect", **meta, **lay})
            detect_jobs.append({"key": f"ledger|{name}|{tag}|{an}", "op": "detect", **meta, "knownIds": known, **lay})
    fp_sources = []
    for pdf in sorted(FIX.glob("*.pdf")):
        n = len(pdfium.PdfDocument(str(pdf)))
        for i in range(n):
            fp_sources.append((f"{pdf.stem}-p{i + 1}", pdf, i))
    for name, pdf, i in fp_sources:
        img = render(pdf, i, DPI)
        for an in ("png-200dpi", "screenshot-110dpi", "jpeg-q60-150dpi", "grayscale-150dpi", "crop-4x3in", "print-scan-sim"):
            att = ATTACKS[an](img)
            meta = write_raw(att, tmp / f"fp.{name}.{an}.rgba")
            detect_jobs.append({"key": f"fp-blind|{name}|{an}", "op": "detect", **meta})
            detect_jobs.append({"key": f"fp-ledger|{name}|{an}", "op": "detect", **meta, "knownIds": ledger_noise})
    # synthetic textures: blank paper, noise, gradients
    rng = np.random.default_rng(9)
    for k in range(max(args.fp_pages, 20)):
        kind = ("blank", "noise", "gradient", "speckle")[k % 4]
        if kind == "blank":
            arr = np.full((1100, 850, 3), 255 - (k % 7), np.uint8)
        elif kind == "noise":
            arr = np.clip(rng.normal(235, 12, (1100, 850, 3)), 0, 255).astype(np.uint8)
        elif kind == "gradient":
            g = np.linspace(205, 255, 850)[None, :, None] * np.ones((1100, 1, 3))
            arr = np.clip(g + rng.normal(0, 2, (1100, 850, 3)), 0, 255).astype(np.uint8)
        else:
            arr = np.where(rng.random((1100, 850, 1)) < 0.02, 30, 250).repeat(3, 2).astype(np.uint8)
        im = jpeg(Image.fromarray(arr), 70) if k % 2 else Image.fromarray(arr)
        meta = write_raw(im, tmp / f"fp.synth{k}.rgba")
        detect_jobs.append({"key": f"fp-blind|synth{k}-{kind}|-", "op": "detect", **meta})
        detect_jobs.append({"key": f"fp-ledger|synth{k}-{kind}|-", "op": "detect", **meta, "knownIds": ledger_noise})

    # 3. known-grid multi-page reading (the PDF path): every page of a 3-page fixture at 1.5x
    for fx in ("interrogatories.pdf", "dense-exhibit.pdf"):
        doc = pdfium.PdfDocument(str(FIX / fx))
        cid = secrets.token_hex(5).upper()
        pages_meta = []
        for i in range(len(doc)):
            img = render(FIX / fx, i, DPI)
            meta = write_raw(img, tmp / f"kg.{fx}.{i}.rgba")
            run_cli([{"key": "e", "op": "embed", **meta, "out": meta["in"], "id": cid, "pxPerPt": DPI / 72, "version": 2}], 1)
            m = Image.frombytes("RGBA", (meta["w"], meta["h"]), pathlib.Path(meta["in"]).read_bytes()).convert("RGB")
            m = m.resize((round(m.width * 108 / DPI), round(m.height * 108 / DPI)), Image.LANCZOS)
            pages_meta.append(write_raw(m, tmp / f"kg.{fx}.{i}.small.rgba"))
        detect_jobs.append({"key": f"known|{fx}|{cid}", "op": "detectKnown", "pages": pages_meta, "pxPerPt": 108 / 72})
        ids[("known", fx)] = cid

    res = run_cli(detect_jobs, args.workers)

    # 4. summarise
    robustness = {}
    for (name, version), cid in ids.items():
        if name == "known":
            continue
        version = version if isinstance(version, str) else f"v{version}"
        for an in attacks:
            for mode in ("blind", "ledger"):
                r = res[f"{mode}|{name}|{version}|{an}"]
                outcome = "read" if r.get("id") == cid else ("WRONG" if r.get("id") else "not read")
                robustness.setdefault(f"{version}|{mode}", {}).setdefault(an, {})[name] = {
                    "outcome": outcome, "got": r.get("id"), "method": r.get("method"), "snr": round(r.get("snr", 0), 2) if r.get("id") else None,
                    "feature": r.get("feature"), "distance": r.get("distance"), "layout": r.get("layout"),
                    "bound": r.get("bound"), "ms": r["ms"]}
    fp = {"trials": 0, "blind_false": 0, "ledger_false": 0, "details": []}
    fp_snr = []
    for k, r in res.items():
        if not k.startswith("fp-"):
            continue
        fp["trials"] += 1
        fp_snr.append(r.get("maxSnr") or 0)
        if r.get("id"):
            if k.startswith("fp-blind"):
                fp["blind_false"] += 1
            else:
                fp["ledger_false"] += 1
            fp["details"].append({"key": k, **r})
    fp_snr.sort()
    fp["unmarked_max_snr"] = {"median": round(fp_snr[len(fp_snr) // 2], 3), "p99": round(fp_snr[int(len(fp_snr) * 0.99)], 3),
                              "max": round(fp_snr[-1], 3)}
    marked_snr = sorted(v["snr"] for t in robustness.values() for row in t.values() for v in row.values() if v["outcome"] == "read")
    fp["marked_read_snr"] = {"min": marked_snr[0], "p10": marked_snr[len(marked_snr) // 10], "median": marked_snr[len(marked_snr) // 2]} if marked_snr else None
    known = {fx: {"expected": cid, "got": res[f"known|{fx}|{cid}"].get("id"), "snr": res[f"known|{fx}|{cid}"].get("snr")}
             for (n, fx), cid in ids.items() if n == "known"}
    times = sorted(r["ms"] for k, r in res.items() if k.startswith(("blind", "fp-blind")))
    out = {
        "dpi": DPI, "pages": [f"{a}#{b + 1}" for a, b in pages], "attacks": list(attacks),
        "visibility_ciede2000": visibility, "robustness": robustness, "false_positives": fp, "known_grid": known,
        "detect_ms": {"median": times[len(times) // 2], "p90": times[int(len(times) * 0.9)], "max": times[-1]},
        "ledger_size": len(ledger_noise) + 1,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    out["marks"] = marks
    (OUT / args.out).write_text(json.dumps(out, indent=1) + "\n")

    for key, table in robustness.items():
        print(f"\n== {key}")
        for an, row in table.items():
            print(f"  {an:22s} " + "  ".join(f"{n.split('-p')[0][:10]:>10s}:{v['outcome'][:4]}" for n, v in row.items()))
    print("\nfalse positives:", {k: v for k, v in fp.items() if k != "details"})
    print("known grid:", known)
    print("visibility:", visibility)
    print("detect ms:", out["detect_ms"])


if __name__ == "__main__":
    main()
