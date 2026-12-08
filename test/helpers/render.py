#!/usr/bin/env python3
"""Renders PDF pages to raw RGBA files with PDFium (Chrome's engine).

    render.py in.pdf outdir dpi [first_page last_page]

Prints JSON: [{"in": path, "w": width, "h": height}, ...]
"""
import json
import sys

import pypdfium2 as pdfium

src, outdir, dpi = sys.argv[1], sys.argv[2], float(sys.argv[3])
doc = pdfium.PdfDocument(src)
first = int(sys.argv[4]) if len(sys.argv) > 4 else 0
last = int(sys.argv[5]) if len(sys.argv) > 5 else len(doc) - 1
out = []
for i in range(first, min(last, len(doc) - 1) + 1):
    img = doc[i].render(scale=dpi / 72).to_pil().convert("RGBA")
    path = f"{outdir}/page{i}.rgba"
    with open(path, "wb") as f:
        f.write(img.tobytes())
    out.append({"in": path, "w": img.width, "h": img.height})
print(json.dumps(out))
