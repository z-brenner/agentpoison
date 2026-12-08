#!/usr/bin/env python3
"""Generates the synthetic legal documents used by AgentPoison Bench.

Every name, party, number and case in these files is invented. Nothing here is
drawn from a real matter. Output is deterministic for a given toolchain
(seeded randomness; dates fixed).

Requires: typst (pip install typst), Pillow, pyHanko (for the signed
fixture), OpenSSL (for the signing certificate).

    python3 bench/fixtures/generate.py            # writes bench/fixtures/pdf/
"""
import io
import json
import pathlib
import random
import subprocess
import sys
import tempfile

import typst
from PIL import Image, ImageFilter

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "pdf"
RNG = random.Random(20261207)

PREAMBLE = r"""
#set document(title: "%(title)s", author: "Synthetic Law Office (fictional)", date: datetime(year: 2026, month: 11, day: 2))
#set page(paper: "us-letter", margin: (x: 1in, y: 1in), numbering: "1")
#set text(font: ("Liberation Serif", "DejaVu Serif"), size: 12pt, lang: "%(lang)s")
#set par(justify: true, leading: 0.9em)
"""

CAPTION = r"""
#align(center)[UNITED STATES DISTRICT COURT \ FOR THE DISTRICT OF NORTH WESTLAND (FICTIONAL)]
#v(6pt)
#grid(columns: (1fr, 1fr), gutter: 12pt,
  [ACME WIDGET HOLDINGS, LLC, \ #h(2em) Plaintiff, \ v. \ BRIGHTLINE LOGISTICS CORP., \ #h(2em) Defendant.],
  [Case No. 9:26-cv-04412-XYZ \ \ *%(doc)s*])
#v(10pt)
"""

TOPICS = [
    "all communications between you and any carrier concerning the shipment of widgets during 2025",
    "the identity of each person who approved the pricing schedule attached as Exhibit C",
    "every warehouse at which the goods identified in the Complaint were stored",
    "each payment made under the Master Services Agreement dated March 4, 2024",
    "the factual basis for your Third Affirmative Defense",
    "any insurance agreement under which an insurer may be liable to satisfy a judgment",
    "the dates on which you first learned of the alleged shortfall of 1,284 units",
    "all documents reflecting the calculation of damages claimed in the amount of \\$2,417,330.18",
    "each instance in which you modified delivery terms without written consent",
    "the retention policies applicable to electronically stored information in your custody",
    "the persons with knowledge of the inventory reconciliation performed on July 9, 2025",
    "any audit, investigation, or review concerning invoices numbered 77310 through 77452",
]


def compile_typst(source: str) -> bytes:
    with tempfile.TemporaryDirectory() as tmp:
        src = pathlib.Path(tmp) / "doc.typ"
        src.write_text(source, encoding="utf-8")
        return typst.compile(str(src), font_paths=["/usr/share/fonts"])


def discovery(kind: str, title: str, n: int) -> str:
    verbs = {
        "rog": ("INTERROGATORY", "Identify and describe"),
        "rfp": ("REQUEST FOR PRODUCTION", "Produce all documents concerning"),
        "rfa": ("REQUEST FOR ADMISSION", "Admit that you possess documents concerning"),
    }[kind]
    body = [PREAMBLE % {"title": title, "lang": "en"}, CAPTION % {"doc": title.upper()}]
    body.append(
        "PROPOUNDING PARTY: Plaintiff Acme Widget Holdings, LLC \\ RESPONDING PARTY: Defendant Brightline Logistics Corp. \\ SET NO.: One\n\n"
        "Pursuant to Federal Rules of Civil Procedure 26 and 33, 34, and 36, Plaintiff requests that Defendant respond to the following "
        "within thirty (30) days of service. These requests are synthetic and were generated for software testing.\n\n"
        "= DEFINITIONS\n\n"
        "1. \"You\" and \"Your\" mean Defendant and its officers, agents, and employees. 2. \"Document\" has the full meaning given in Rule 34(a)(1)(A), "
        "including electronically stored information. 3. \"Concerning\" means relating to, referring to, describing, evidencing, or constituting.\n\n"
    )
    for i in range(1, n + 1):
        topic = TOPICS[(i - 1) % len(TOPICS)]
        body.append(f"== {verbs[0]} NO. {i}\n\n{verbs[1]} {topic}.\n\n")
        if kind == "rog":
            body.append("*ANSWER:* #box(width: 1fr, repeat[.])\n\n#v(28pt)\n\n")
    body.append("#v(18pt)\nDated: November 2, 2026 #h(1fr) /s/ Jordan Q. Example \\ #h(1fr) Synthetic Law Office (fictional) \\ #h(1fr) Counsel for Plaintiff\n")
    return "".join(body)


def contract() -> str:
    s = [PREAMBLE % {"title": "Master Services Agreement (synthetic)", "lang": "en"}]
    s.append("#set text(size: 10pt)\n#align(center)[#text(size: 15pt, weight: \"bold\")[MASTER SERVICES AGREEMENT]]\n\n")
    s.append("This Master Services Agreement is entered into as of March 4, 2024 between Acme Widget Holdings, LLC (\"Customer\") and Brightline Logistics Corp. (\"Provider\"). All parties and terms are fictional.\n\n")
    s.append("#columns(2, gutter: 14pt)[\n")
    clauses = ["Definitions", "Services", "Fees and Payment", "Term and Termination", "Confidentiality", "Data Protection",
               "Warranties", "Indemnification", "Limitation of Liability", "Insurance", "Audit Rights", "Governing Law",
               "Dispute Resolution", "Assignment", "Notices", "Force Majeure", "Entire Agreement"]
    for i, c in enumerate(clauses, 1):
        s.append(f"*{i}. {c}.* ")
        for j in range(1, 4):
            s.append(f"{i}.{j} The Provider shall, within {RNG.randint(5, 90)} days, perform its obligations under this Section in a manner consistent with "
                     f"industry practice, provided that aggregate liability shall not exceed \\${RNG.randint(1, 900)},{RNG.randint(100, 999)}.00 in any twelve-month period. ")
        s.append("\n\n")
    s.append("]\n")
    return "".join(s)


def letter() -> str:
    s = [PREAMBLE % {"title": "Meet-and-confer letter (synthetic)", "lang": "en"}]
    s.append("#grid(columns: (auto, 1fr), gutter: 10pt, rect(width: 42pt, height: 42pt, fill: rgb(\"#1f3a5f\"), radius: 4pt)[#align(center + horizon)[#text(fill: white, size: 18pt, weight: \"bold\")[SL]]],"
             " [#text(size: 14pt, weight: \"bold\")[Synthetic Law Office] \\ #text(size: 9pt, fill: rgb(\"#555\"))[100 Example Street, Suite 400 · Fictional City, NW 00000 · (555) 010-0199]])\n#line(length: 100%, stroke: 0.5pt + rgb(\"#1f3a5f\"))\n\n")
    s.append("November 2, 2026\n\n*VIA ELECTRONIC MAIL*\n\nRiley Placeholder, Esq. \\ Counterpart & Associates (fictional) \\ 200 Sample Avenue \\ Fictional City, NW 00000\n\n")
    s.append("Re: _Acme Widget Holdings, LLC v. Brightline Logistics Corp._, No. 9:26-cv-04412 (fictional)\n\nDear Counsel:\n\n")
    for _ in range(5):
        s.append("We write to meet and confer regarding Defendant's responses to Plaintiff's First Set of Requests for Production. "
                 "Defendant's objections to Requests 3, 7, and 11 are boilerplate and do not state whether responsive materials are being withheld, "
                 "as Rule 34(b)(2)(C) requires. Please confirm by November 14 whether Defendant will supplement its production. ")
        s.append("\n\n")
    s.append("Sincerely,\n\n#v(30pt)\nJordan Q. Example\n")
    return "".join(s)


def exhibit() -> str:
    s = [PREAMBLE % {"title": "Exhibit 14 dense log (synthetic)", "lang": "en"}]
    s.append("#set page(margin: 0.6in)\n#set text(size: 7.5pt)\n#set par(justify: false, leading: 0.55em)\n")
    s.append("#align(center)[#text(size: 11pt, weight: \"bold\")[EXHIBIT 14: SHIPMENT EXCEPTION LOG (SYNTHETIC)]]\n\n")
    rows = []
    for i in range(180):
        rows.append(f"[{77310 + i}], [2025-{RNG.randint(1, 12):02d}-{RNG.randint(1, 28):02d}], [WH-{RNG.randint(1, 9)}], [{RNG.randint(10, 9999)}], "
                    f"[{RNG.choice(['DAMAGED', 'SHORT', 'LATE', 'MISROUTED', 'OK'])}], [{RNG.choice(['carrier notified', 'credit issued', 'pending review', 'closed', 'escalated to legal'])}]")
    s.append("#table(columns: 6, stroke: 0.3pt, inset: 2.5pt, table.header([*Invoice*], [*Date*], [*Site*], [*Units*], [*Status*], [*Note*]), " + ", ".join(rows) + ")\n")
    s.append("#footnote[Synthetic data generated for testing.]\n")
    return "".join(s)


def financial() -> str:
    s = [PREAMBLE % {"title": "Damages schedule (synthetic)", "lang": "en"}]
    s.append("#set text(size: 9.5pt)\n#align(center)[#text(size: 13pt, weight: \"bold\")[SCHEDULE B: DAMAGES CALCULATION (SYNTHETIC)]]\n\n")
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    for block in range(3):
        rows = []
        for m in months:
            a, b = RNG.randint(100000, 999999), RNG.randint(100000, 999999)
            rows.append(f"[{m} 2025], [\\${a:,}.{RNG.randint(0, 99):02d}], [\\${b:,}.{RNG.randint(0, 99):02d}], [{'(' if a < b else ''}\\${abs(a - b):,}{')' if a < b else ''}], [{RNG.uniform(-12, 12):.2f}%]")
        s.append(f"*Table B-{block + 1}. Segment {chr(65 + block)}*\n\n")
        s.append("#table(columns: (auto, 1fr, 1fr, 1fr, auto), align: (left, right, right, right, right), stroke: 0.4pt, fill: (x, y) => if y == 0 { rgb(\"#e8edf3\") }, "
                 "table.header([*Month*], [*Contract price*], [*Market price*], [*Difference*], [*Var.*]), " + ", ".join(rows) + ")\n\n")
    return "".join(s)


def multilingual() -> str:
    s = [PREAMBLE % {"title": "Multilingual notice (synthetic)", "lang": "en"}]
    s.append("#set text(font: (\"Liberation Serif\", \"DejaVu Sans\", \"Droid Sans Fallback\"))\n")
    s.append("= Notice of Deposition (synthetic, multilingual)\n\n")
    s.append("*English.* Please take notice that the deposition of the corporate representative will take place on December 3, 2026.\n\n")
    s.append("*Español.* Por favor tome nota de que la declaración del representante corporativo se llevará a cabo el 3 de diciembre de 2026.\n\n")
    s.append("*Русский.* Настоящим уведомляем, что допрос представителя компании состоится 3 декабря 2026 года.\n\n")
    s.append("*中文.* 特此通知，公司代表的证词将于2026年12月3日进行。本文件为测试用合成文件。\n\n")
    s.append("#text(dir: rtl)[*العربية.* يرجى العلم بأن شهادة ممثل الشركة ستعقد في الثالث من ديسمبر ٢٠٢٦.]\n\n")
    s.append("*Ελληνικά.* Παρακαλούμε σημειώστε ότι η κατάθεση θα πραγματοποιηθεί στις 3 Δεκεμβρίου 2026.\n")
    return "".join(s)


def signature_page() -> str:
    s = [PREAMBLE % {"title": "Settlement agreement signature page (synthetic)", "lang": "en"}]
    s.append("= Settlement Agreement: Signature Page (synthetic)\n\nIN WITNESS WHEREOF, the parties have executed this Agreement as of the date below.\n\n#v(20pt)\n")
    for who in ["ACME WIDGET HOLDINGS, LLC", "BRIGHTLINE LOGISTICS CORP."]:
        s.append(f"*{who}*\n\n#v(8pt)\n")
        s.append("#box(width: 200pt)[#place(dy: -16pt)[#text(font: \"DejaVu Serif\", style: \"italic\", size: 20pt, fill: rgb(\"#1b2a6b\"))[J. Example]] #line(length: 100%)] \\ Name: Jordan Q. Example (fictional) \\ Title: Authorized Signatory \\ Date: November 2, 2026\n\n#v(24pt)\n")
    return "".join(s)


def scanned(src_pdf: bytes) -> bytes:
    """Rasterizes a document like an office scanner: grey paper, noise, slight skew, no text layer."""
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(src_pdf)
    pages = []
    rng = random.Random(7)
    for i in range(len(doc)):
        img = doc[i].render(scale=200 / 72).to_pil().convert("L")
        img = img.point(lambda v: int(v * 0.93 + 8))
        img = img.rotate(rng.uniform(-0.8, 0.8), resample=Image.BICUBIC, fillcolor=245)
        noise = Image.effect_noise(img.size, 9).point(lambda v: v - 128)
        img = Image.eval(Image.merge("L", [img]), lambda v: v)
        img = Image.blend(img, Image.effect_noise(img.size, 18), 0.06).filter(ImageFilter.GaussianBlur(0.4))
        pages.append(img.convert("RGB"))
    buf = io.BytesIO()
    pages[0].save(buf, "PDF", resolution=200, save_all=True, append_images=pages[1:], quality=80)
    return buf.getvalue()


def sign(pdf: bytes, workdir: pathlib.Path) -> bytes:
    """Adds a real PAdES signature with a throwaway self-signed certificate."""
    from pyhanko.sign import signers
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    key, crt = workdir / "sig.key", workdir / "sig.crt"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", crt, "-days", "3650",
                    "-subj", "/CN=Synthetic Signer (fictional)/O=AgentPoison Bench"], check=True, capture_output=True)
    signer = signers.SimpleSigner.load(str(key), str(crt))
    w = IncrementalPdfFileWriter(io.BytesIO(pdf))
    out = io.BytesIO()
    signers.sign_pdf(w, signers.PdfSignatureMetadata(field_name="Signature1", reason="Synthetic test signature"), signer=signer, output=out)
    return out.getvalue()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    made = {}

    def put(name, data, description, **tags):
        (OUT / name).write_bytes(data)
        made[name] = {"description": description, "bytes": len(data), **tags}

    rogs = compile_typst(discovery("rog", "First Set of Interrogatories", 12))
    put("interrogatories.pdf", rogs, "Twelve interrogatories with caption, definitions and answer lines", tagged=True)
    put("requests-for-production.pdf", compile_typst(discovery("rfp", "First Requests for Production", 12)), "Requests for production", tagged=True)
    put("requests-for-admission.pdf", compile_typst(discovery("rfa", "First Requests for Admission", 12)), "Requests for admission", tagged=True)
    put("contract.pdf", compile_typst(contract()), "Two-column master services agreement, 10 pt", tagged=True)
    put("letter.pdf", compile_typst(letter()), "Meet-and-confer letter with coloured letterhead", tagged=True)
    put("dense-exhibit.pdf", compile_typst(exhibit()), "180-row exception log at 7.5 pt", tagged=True)
    put("financial-tables.pdf", compile_typst(financial()), "Damages schedule: three shaded numeric tables", tagged=True)
    put("multilingual.pdf", compile_typst(multilingual()), "English, Spanish, Russian, Chinese, Arabic (RTL), Greek", tagged=True)
    put("scanned.pdf", scanned(rogs), "Interrogatories as a noisy, slightly skewed 200 dpi greyscale scan with no text layer", tagged=False, scanned=True)
    sigpage = compile_typst(signature_page())
    put("signature-image.pdf", sigpage, "Signature page with drawn (image-like) signatures, no digital signature", tagged=True)
    with tempfile.TemporaryDirectory() as tmp:
        put("digitally-signed.pdf", sign(sigpage, pathlib.Path(tmp)), "Signature page with a PAdES digital signature (throwaway certificate)", tagged=True, signed=True)
    ua = typst.compile  # PDF/UA-1 variant of the interrogatories, if the toolchain supports it
    try:
        with tempfile.TemporaryDirectory() as tmp:
            src = pathlib.Path(tmp) / "doc.typ"
            src.write_text(discovery("rog", "First Set of Interrogatories", 6), encoding="utf-8")
            put("accessible-pdfua.pdf", ua(str(src), font_paths=["/usr/share/fonts"], pdf_standards=["ua-1"]),
                "Interrogatories exported as PDF/UA-1 (tagged, accessible)", tagged=True, pdfua=True)
    except Exception as err:  # older typst
        print("PDF/UA fixture skipped:", err, file=sys.stderr)

    (OUT / "manifest.json").write_text(json.dumps(made, indent=2) + "\n")
    print(json.dumps({k: v["bytes"] for k, v in made.items()}, indent=1))


if __name__ == "__main__":
    main()
