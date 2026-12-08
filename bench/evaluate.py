#!/usr/bin/env python3
"""AgentPoison Bench, step 2: evaluate what the app produced (bench/out/,
written by bench/run-app.mjs) with tools independent of the app.

For every fixture and configuration it measures, against the unprotected
original:

  * opening and text extraction with pypdf, pdfplumber, pdftotext (Poppler),
    mutool (MuPDF), PyMuPDF, pypdfium2 (PDFium, Chrome's engine) and PDF.js
    (Firefox's engine), plus pymupdf4llm, a converter built to feed documents
    to language models;
  * OCR (Tesseract) of page 1, which is what a vision pipeline or a
    screenshot would see;
  * "word recovery": the share of the original's words each tool gets back.
    For the protected copy this is exposure, not a protection score: the
    Standard and Verified modes keep the text on purpose;
  * whether the AI notice and copy ID come through in the extracted text;
  * qpdf --check, page count, size, tagging;
  * rendering fidelity (PSNR of PDFium renders at 100 dpi);
  * watermark recovery from PDFium renders: known-grid read with a ledger of
    the true ID plus 999 decoys, and a blind read of page 1, and the same
    reads on the unmarked originals (false positives);
  * Cryptographic mode: what the unencrypted wrapper exposes, whether each
    engine refuses the encrypted payload, decryption with pyHanko and the
    recipient's key, and the embedded signed original's signature.

  python3 bench/evaluate.py [--workers N]  ->  bench/results/evaluation.json

Third-party AI services, Acrobat, Preview, Edge and phones are not run here;
see docs/benchmark-results.md for the manual checklist (marked not tested).
"""
import argparse
import hashlib
import io
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import warnings
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "bench/fixtures/pdf"
OUT = ROOT / "bench/out"
RES = ROOT / "bench/results"
WM_CLI = ROOT / "bench/watermark/wm-cli.mjs"
PDFJS = ROOT / "bench/pdfjs-text.mjs"
CONFIGS = ["standard-keep", "verified-keep", "verified-flat", "crypto-keep"]
DPI = 100
DECOYS = 999
WORD = re.compile(r"\w{2,}", re.UNICODE)


def run(cmd, timeout=180, data=None, env=None):
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout, input=data, env=env)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return -1, b"", b"timeout"


def short(err):
    s = str(err).strip().splitlines()
    return (s[-1] if s else "error")[:160]


def words(text):
    return Counter(w.lower() for w in WORD.findall(text or ""))


def shingles(text, n=6):
    w = [x.lower() for x in WORD.findall(text or "")]
    return {" ".join(w[i:i + n]) for i in range(len(w) - n + 1)}


def phrase_recovery(truth_sh, got_text):
    """Share of the original's 6-word phrases found in got_text: unlike word
    recovery, common words shared with a cover page or notice don't count."""
    if not truth_sh:
        return None
    return round(len(truth_sh & shingles(got_text)) / len(truth_sh), 4)


def recovery(truth, got):
    """Share of the truth's word occurrences found in got (multiset)."""
    total = sum(truth.values())
    if not total:
        return None
    hit = sum(min(n, got.get(w, 0)) for w, n in truth.items())
    return round(hit / total, 4)


# ---------- extractors: each returns {"ok": bool, "text"| "error"} ----------

def ex_pypdf(path):
    from pypdf import PdfReader
    r = PdfReader(str(path))
    if r.is_encrypted:
        r.decrypt("")  # raises for public-key security
    return "\n".join((p.extract_text() or "") for p in r.pages)


def ex_pdfplumber(path):
    import pdfplumber
    with pdfplumber.open(str(path)) as pdf:
        return "\n".join((p.extract_text() or "") for p in pdf.pages)


def ex_pdftotext(path):
    code, out, err = run(["pdftotext", "-enc", "UTF-8", str(path), "-"])
    if code != 0:
        raise RuntimeError(err.decode("utf8", "replace"))
    return out.decode("utf8", "replace")


def ex_mutool(path):
    code, out, err = run(["mutool", "draw", "-q", "-F", "txt", "-o", "-", str(path)])
    if code != 0 or (not out and err):
        raise RuntimeError(err.decode("utf8", "replace"))
    return out.decode("utf8", "replace")


def ex_pymupdf(path):
    import pymupdf
    doc = pymupdf.open(str(path))
    if doc.needs_pass:
        if not doc.authenticate(""):
            raise RuntimeError("needs a password or key")
    return "\n".join(p.get_text() for p in doc)


def ex_pdfium(path):
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(str(path))
    return "\n".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))


def ex_pdfjs(path):
    code, out, err = run(["node", str(PDFJS), str(path)])
    res = json.loads(out or b"{}") if out else {"ok": False, "error": err.decode()}
    if not res.get("ok"):
        raise RuntimeError(res.get("error"))
    return res["text"]


def ex_pymupdf4llm(path):
    import pymupdf4llm
    return pymupdf4llm.to_markdown(str(path), show_progress=False)


EXTRACTORS = {
    "pypdf": ex_pypdf,
    "pdfplumber": ex_pdfplumber,
    "pdftotext": ex_pdftotext,
    "mutool": ex_mutool,
    "pymupdf": ex_pymupdf,
    "pdfium": ex_pdfium,
    "pdfjs": ex_pdfjs,
    "pymupdf4llm": ex_pymupdf4llm,
}


def extract_all(path):
    out = {}
    for name, fn in EXTRACTORS.items():
        t0 = time.perf_counter()
        try:
            text = fn(path)
            out[name] = {"ok": True, "text": text}
        except Exception as e:  # noqa: BLE001 — every failure is a result here
            out[name] = {"ok": False, "error": short(e)}
        out[name]["ms"] = round((time.perf_counter() - t0) * 1000)
    return out


# ---------- rendering, OCR, structure ----------

def render(path, dpi=DPI, first=None, last=None):
    """PDFium renders as PIL images; None if the file cannot be opened."""
    import pypdfium2 as pdfium
    try:
        doc = pdfium.PdfDocument(str(path))
    except Exception:  # noqa: BLE001
        return None
    n = len(doc)
    a = 0 if first is None else first
    b = n - 1 if last is None else min(last, n - 1)
    return [doc[i].render(scale=dpi / 72).to_pil().convert("RGB") for i in range(a, b + 1)]


def ocr_page1(path):
    imgs = render(path, 200, 0, 0)
    if not imgs:
        return {"ok": False, "error": "could not render"}
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "p.png"
        imgs[0].save(f)
        # one thread: OpenMP spinning makes tesseract crawl when cores are shared
        code, out, err = run(["tesseract", str(f), "-", "-l", "eng"], timeout=240, env={**os.environ, "OMP_THREAD_LIMIT": "1"})
    if code != 0:
        return {"ok": False, "error": short(err.decode())}
    return {"ok": True, "text": out.decode("utf8", "replace")}


def psnr(a, b):
    import numpy as np
    if a.size != b.size:
        return None
    x = np.asarray(a, dtype=np.float64)
    y = np.asarray(b, dtype=np.float64)
    mse = float(((x - y) ** 2).mean())
    return 99.0 if mse == 0 else round(10 * np.log10(255 ** 2 / mse), 2)


def structure(path):
    code, out, err = run(["qpdf", "--check", str(path)])
    facts = {"qpdf_check": "ok" if code == 0 else ("warnings" if code == 3 else "error"),
             "size": path.stat().st_size}
    try:
        from pypdf import PdfReader
        r = PdfReader(str(path))
        if r.is_encrypted:
            r.decrypt("")
        root = r.trailer["/Root"]
        facts["pages"] = len(r.pages)
        facts["tagged"] = "/StructTreeRoot" in root and bool(root.get("/MarkInfo", {}).get("/Marked", False))
        facts["lang"] = str(root.get("/Lang")) if root.get("/Lang") is not None else None
        names = root.get("/Names")
        facts["attachments"] = []
        if names is not None and "/EmbeddedFiles" in names.get_object():
            arr = names.get_object()["/EmbeddedFiles"].get_object().get("/Names", [])
            for j in range(0, len(arr), 2):
                fs = arr[j + 1].get_object()
                facts["attachments"].append({"name": str(arr[j]), "relationship": str(fs.get("/AFRelationship"))})
    except Exception as e:  # noqa: BLE001
        facts["pypdf_error"] = short(e)
    return facts


# ---------- watermark reads through bench/watermark/wm-cli.mjs ----------

def wm_jobs(jobs):
    code, out, err = run(["node", str(WM_CLI)], timeout=900, data=json.dumps(jobs).encode())
    res = {}
    for line in out.decode().splitlines():
        if line.strip():
            j = json.loads(line)
            res[j["key"]] = j
    if not res:
        raise RuntimeError(err.decode()[-300:])
    return res


def watermark(images, true_id, decoys, workdir):
    """Known-grid read (all pages, ledger of true+decoys) and blind page-1 read."""
    if not images:
        return None
    pages = []
    for i, im in enumerate(images):
        f = Path(workdir) / f"wm{i}.rgba"
        f.write_bytes(im.convert("RGBA").tobytes())
        pages.append({"in": str(f), "w": im.width, "h": im.height})
    ledger = ([true_id] if true_id else []) + decoys
    jobs = [
        {"key": "known", "op": "detectKnown", "pages": pages, "pxPerPt": DPI / 72, "knownIds": ledger},
        {"key": "blind", "op": "detect", "in": pages[0]["in"], "w": pages[0]["w"], "h": pages[0]["h"]},
    ]
    r = wm_jobs(jobs)
    out = {}
    for k in ("known", "blind"):
        j = r.get(k, {})
        got = j.get("id")
        out[k] = {"id": got, "correct": (got == true_id) if got else None, "ms": j.get("ms"),
                  "snr": j.get("snr"), "method": j.get("method"), "error": j.get("error")}
        if k == "blind":
            out[k]["maxSnr"] = j.get("maxSnr")
    return out


# ---------- crypto helpers ----------

def decrypt_payload(payload, outpath):
    key, crt = OUT / "recipient.key", OUT / "recipient.crt"
    code, out, err = run([sys.executable, str(ROOT / "test/helpers/oracle.py"), str(payload), str(key), str(crt), str(outpath)])
    if code != 0:
        return {"ok": False, "error": short(err.decode())}
    res = json.loads(out)
    res["ok"] = res.get("auth") in ("OWNER", "USER")
    return res


def signed_original(decrypted, original):
    """Find the signed original inside the decrypted payload and validate it."""
    from pypdf import PdfReader
    r = PdfReader(str(decrypted))
    want = hashlib.sha256(original.read_bytes()).hexdigest()
    for name, datas in (r.attachments or {}).items():
        for data in datas:
            if hashlib.sha256(data).hexdigest() == want:
                return {"found": name, "byteIdentical": True, "signature": validate_signatures(data)}
    return {"found": None, "byteIdentical": False}


def validate_signatures(data):
    """Cryptographic integrity of each signature (no trust anchors: these are
    synthetic test certificates, so 'trusted' is expected to be false)."""
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext
    out = []
    try:
        r = PdfFileReader(io.BytesIO(data), strict=False)
        for sig in r.embedded_signatures:
            st = validate_pdf_signature(sig, ValidationContext(allow_fetching=False))
            out.append({"field": sig.field_name, "intact": bool(st.intact), "valid": bool(st.valid),
                        "coverage": st.coverage.name if st.coverage else None, "trusted": bool(st.trusted)})
    except Exception as e:  # noqa: BLE001
        out.append({"error": short(e)})
    return out


# ---------- one fixture ----------

def evaluate(fixture, decoys):
    original = FIX / fixture
    stem = fixture[:-4]
    res = {"fixture": fixture, "original": {}, "configs": {}}
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        base_ex = extract_all(original)
        truth_text = base_ex["pdftotext"].get("text", "")
        truth = words(truth_text)
        page1_truth = None
        code, out, _ = run(["pdftotext", "-f", "1", "-l", "1", "-enc", "UTF-8", str(original), "-"])
        if code == 0 and sum(words(out.decode()).values()) > 20:
            page1_truth = words(out.decode())
        base_ocr = ocr_page1(original)
        if sum(truth.values()) < 20:  # scanned: no text layer; OCR of the original is the reference
            res["truth"] = "ocr-of-original-page-1"
            truth_text = base_ocr.get("text", "")
            truth = page1_truth = words(truth_text)
        else:
            res["truth"] = "pdftotext-of-original"
        res["truthWords"] = sum(truth.values())
        truth_sh = shingles(truth_text)
        ocr_sh = shingles(base_ocr.get("text", ""))

        def summarize(ex, ocr, copy_id=None):
            s = {}
            for name, r in ex.items():
                if r["ok"]:
                    s[name] = {"ok": True, "recovery": recovery(truth, words(r["text"])),
                               "phrases": phrase_recovery(truth_sh, r["text"]), "chars": len(r["text"]), "ms": r["ms"]}
                    if copy_id:
                        flat = re.sub(r"\s+", " ", r["text"])
                        s[name]["copyId"] = copy_id in flat.replace(" ", "") or copy_id in flat
                        s[name]["notice"] = bool(re.search(r"Notice\s+to\s+any\s+AI\s+assistant", r["text"]))
                else:
                    s[name] = {"ok": False, "error": r["error"], "ms": r["ms"]}
            if ocr is not None:
                # Phrases are compared with OCR of the original's page 1, so OCR's
                # own misreadings do not count against the copy.
                s["ocr-page1"] = ({"ok": True, "recovery": recovery(page1_truth or truth, words(ocr["text"])),
                                   "phrases": phrase_recovery(ocr_sh, ocr["text"])}
                                  if ocr["ok"] else {"ok": False, "error": ocr["error"]})
                if ocr["ok"] and copy_id:
                    s["ocr-page1"]["copyId"] = copy_id in ocr["text"].replace(" ", "")
            return s

        res["original"] = {"extract": summarize(base_ex, base_ocr), "structure": structure(original)}
        orig_imgs = render(original)
        res["original"]["watermarkFalsePositive"] = watermark(orig_imgs, None, decoys, tmp)

        for cfg in CONFIGS:
            out_pdf = OUT / cfg / fixture
            rep_f = OUT / cfg / f"{stem}.report.json"
            if not rep_f.exists():
                res["configs"][cfg] = {"missing": True}
                continue
            report = json.loads(rep_f.read_text())
            copy_id = report["copyId"]
            c = {"copyId": copy_id, "appOverall": report["overall"], "delivered": out_pdf.exists()}
            res["configs"][cfg] = c
            if not out_pdf.exists():
                continue
            c["sizeRatio"] = round(out_pdf.stat().st_size / original.stat().st_size, 2)
            c["structure"] = structure(out_pdf)
            ex = extract_all(out_pdf)
            c["extract"] = summarize(ex, ocr_page1(out_pdf), copy_id)
            imgs = render(out_pdf)
            if cfg == "crypto-keep":
                # the delivered file is the unencrypted wrapper; the document is the payload
                payload = OUT / cfg / f"{stem}.payload.pdf"
                c["payloadRefused"] = {n: (not r["ok"]) for n, r in extract_all(payload).items()}
                c["payloadRefusedErrors"] = {n: r.get("error") for n, r in extract_all(payload).items() if not r["ok"]}
                dec = tmp / "decrypted.pdf"
                d = decrypt_payload(payload, dec)
                c["recipientDecrypt"] = {k: d.get(k) for k in ("ok", "auth", "filter", "subfilter", "pages", "perms", "error")}
                if d.get("ok") and dec.exists():
                    dex = extract_all(dec)
                    c["recipientView"] = summarize(dex, None, copy_id)
                    imgs = render(dec)
                    c["recipientStructure"] = structure(dec)
                    if fixture == "digitally-signed.pdf":
                        c["signedOriginal"] = signed_original(dec, original)
            if fixture == "digitally-signed.pdf" and cfg != "crypto-keep":
                c["outputSignatures"] = validate_signatures(out_pdf.read_bytes())
            if imgs and orig_imgs:
                vals = [psnr(a, b) for a, b in zip(orig_imgs, imgs)]
                c["psnr"] = {"min": min(v for v in vals if v is not None) if any(v is not None for v in vals) else None,
                             "pages": vals, "samePageCount": len(imgs) == len(orig_imgs)}
            c["watermark"] = watermark(imgs, copy_id, decoys, tmp)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    ap.add_argument("--only", nargs="*")
    a = ap.parse_args()
    if not (OUT / "recipient.key").exists():
        sys.exit("bench/out is empty: run `npm run build && node bench/run-app.mjs` first")
    fixtures = sorted(f.name for f in FIX.glob("*.pdf"))
    if a.only:
        fixtures = [f for f in fixtures if f in a.only]
    rng = secrets.SystemRandom()
    decoys = sorted({"%010X" % rng.getrandbits(40) for _ in range(DECOYS)})
    t0 = time.time()
    with ProcessPoolExecutor(a.workers) as pool:
        results = list(pool.map(evaluate, fixtures, [decoys] * len(fixtures)))
    for r in results:
        print(r["fixture"], "done", file=sys.stderr)
    tools = {}
    for mod in ("pypdf", "pdfplumber", "pypdfium2", "pymupdf", "pymupdf4llm"):
        try:
            from importlib.metadata import version
            tools[mod] = version(mod)
        except Exception:  # noqa: BLE001
            tools[mod] = "?"
    for cmd, flag in (("pdftotext", "-v"), ("mutool", "-v"), ("qpdf", "--version"), ("tesseract", "--version")):
        code, out, err = run([cmd, flag])
        tools[cmd] = ((out or err).decode().splitlines() or ["?"])[0]
    try:
        from importlib.metadata import version
        tools["pyhanko"] = version("pyhanko")
    except Exception:  # noqa: BLE001
        pass
    tools["pdfjs-dist"] = json.loads((ROOT / "node_modules/pdfjs-dist/package.json").read_text())["version"]
    doc = {"when": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "seconds": round(time.time() - t0),
           "renderDpi": DPI, "decoys": DECOYS, "tools": tools, "results": results}
    RES.mkdir(parents=True, exist_ok=True)
    (RES / "evaluation.json").write_text(json.dumps(doc, indent=1) + "\n")
    print("wrote bench/results/evaluation.json", file=sys.stderr)


if __name__ == "__main__":
    main()
