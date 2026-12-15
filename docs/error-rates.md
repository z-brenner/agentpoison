# Error rates for reading a copy ID

This page collects what has been measured about how often a copy ID is read
correctly, read wrongly, or read where there is none. It is written for
someone who has to rely on a tracing result in front of a third party (FRE 702,
*Daubert*: a known or potential error rate). Every number here comes from code
in this repository and can be reproduced with the commands at the end.

Measured on 8 December 2026 with the 0.4 reader (`bench/results/watermark.json`),
compared with the 0.3 reader on the same marks (the previous `watermark.json`,
in the git history).

## 1. Reading from text: check character

Copy IDs in the notice are written with a check character (`7F3A9C21E0-5`,
Luhn mod 16, `src/copy-id.js`).

| Error in the ID as read or typed | Detected |
|---|---|
| Any single wrong character | Always (by construction, tested in `test/copy-id.test.mjs`) |
| Two adjacent characters swapped | Always, except a swap of `0` and `F` |
| Other multiple errors | About 15 in 16 (a random wrong ID passes with probability 1/16) |

A detected error is reported as "does not match"; it is never matched to
another copy. IDs from version 0.3 and earlier have no check character and are
reported as unchecked.

## 2. Reading from the page pattern: false matches

A false match is a reading that returns a copy ID from a picture that does
not carry that copy's pattern.

**Bound printed with every reading.** For a register match, the reader
computes the exact probability that a *random* copy ID would correlate with
the evidence at least as strongly as the matched ID. It then multiplies that
by every grid position, orientation and layout tried, and by the number of IDs
in the register.

- It accepts a match only when that product is at most 1 in 1,000.
- It returns nothing if two different issued IDs pass.

The bound assumes only that copy IDs are random, which they are
(`crypto.getRandomValues`), and holds whatever the picture shows. It is
checked in `test/watermark.test.mjs` against brute-force enumeration and
against Monte Carlo on random IDs.

A blind reading (no register) rests on the 16-bit checksum: its bound is the
number of positions tried divided by 2^16, typically a few per cent for a full
search. Blind readings of an ID not in the register are reported as
"possible" only, with that figure.

**Observed with the shipped reader:**

| Test | Reads | False matches |
|---|---|---|
| Unmarked fixture pages and synthetic paper under 6 degradations, blind and with a 1,000-ID register | 340 | 0 blind, 0 register |
| Marked pages, the app's mark, 20 degradations, blind and with a register: a *different* copy's ID returned | 240 | 0 |
| App bench, 12 unmarked originals, blind and with a register | 24 | 0 |

Zero in *n* trials gives a 95% upper bound of about 3/*n* on the per-read rate
(rule of three): about 1 in 110 for the 340 unmarked reads. The computed bound
above is the tighter, per-reading figure; the observed counts check that it is
not optimistic.

**What went wrong during 0.4 development, and why it is fixed.** The first
0.4 benchmark searched both tile layouts ("pairs", which the app writes, and
"cells", tested but never written) on every picture. It returned:

- one false match on an unmarked 4 × 3 in crop (a blind reading in the cells layout, printed false-match bound 7.5%);
- three wrong IDs, all on cells-marked pages.

Searching a layout no copy uses only adds chances for a false match. The reader
now searches only the layouts the app has written (`READ_LAYOUTS` in
`src/watermark-core.js`), and the rerun above has none of these.

When cells-marked pages are read with both layouts, as they would have to be
if that layout were ever shipped, the rerun still gives:

- 5 wrong IDs in 240 reads, all blind, with printed bounds of 7.5–15%;
- 1 wrong ID on a v3 image mark.

The same wrong ID (`E9B21EF724`) came back from unrelated pages, which points
to a systematic bias in the cells layout's blind decoding, not chance. It is
one more reason the cells layout is not shipped.

## 3. Reading from the page pattern: misses

Page 1 of six fixtures (sparse, dense, coloured, tabular, contract, scanned),
rendered at 200 dpi by PDFium with the 0.4 app's vector mark (levels 1, 1, 3;
the 0.5 tint is compared below), then degraded. Each
cell is correct reads out of 6. The register holds the true ID among 1,000.

| Condition | 0.3 blind | 0.3 register | 0.4 blind | **0.4 register** |
|---|---|---|---|---|
| PNG at 200 dpi; screenshots at 110 and 72 dpi | 6/6 | 6/6 | 6/6 | 6/6 |
| JPEG quality 90, 75, 60 at 150 dpi; quality 75 at 100 dpi | 6/6 | 6/6 | 6/6 | 6/6 |
| JPEG quality 50 at 150 dpi | 3/6 | 3/6 | 3/6 | 4/6 |
| JPEG quality 40 at 150 dpi | 4/6 | 5/6 | 4/6 | 6/6 |
| Crop: top third of the page | 6/6 | 6/6 | 6/6 | 6/6 |
| Crop: 4 × 3 in | 5/6 | 6/6 | 5/6 | 6/6 |
| Crop: 3 × 2 in | 0/6 | 0/6 | 0/6 | **6/6** |
| Crop: 2.5 × 1.5 in | 0/6 | 0/6 | 0/6 | 0/6 |
| Greyscale (PNG, and JPEG quality 75) | 3/6 | 4/6 | 3/6 | 5/6 |
| Rotated 90° and 180°, skewed 1.5° and 3° (with JPEG) | 6/6 | 6/6 | 6/6 | 6/6 |
| Simulated print and scan | 6/6 | 6/6 | 6/6 | 6/6 |
| **Total** | 96/120 | 100/120 | 96/120 | **110/120** |

Register matching is what changed. Blind reading is the same as in 0.3.

Whole-document reads (every page of a three-page fixture, rendered at 108 dpi
and read with the page geometry known): interrogatories read at signal-to-noise
43 and dense-exhibit at 23, both correct.

Detection time per picture on this machine (4 cores, one picture per core):

| | Median | 90th percentile | Max |
|---|---|---|---|
| 0.3 | 1.0 s | 3.6 s | 5.8 s |
| 0.4 | 2.4 s | 10.2 s | 31.9 s |

The 0.4 figures include the cells marks read with both layouts and register
matching against 1,000 IDs.

### The cells layout (tested, not shipped)

The cells layout uses a 2 × 1.75 in tile, each bit one cell. Read with both
layouts and a register, it matches smaller crops than the shipped mark: 2.5 ×
1.5 in crops 6/6, against 0/6 for the shipped mark. It loses almost everywhere
else:

| | Blind | Register | Wrong IDs | Mean ΔE00 |
|---|---|---|---|---|
| 0.4 mark (pairs, levels 1, 1, 3) | 96/120 | 110/120 | 0 | 1.03–1.07 |
| Cells, levels 1, 1, 3 | 73/120 | 90/120 | 5 | 1.03–1.07 |
| Cells, levels 2, 2, 3 | 73/120 | 94/120 | 0 | 0.66–0.69 |

"Levels" are how far each channel is below white. Levels 2, 2, 3 change
brightness more but colour less, so their CIEDE2000 difference is *lower* than
the shipped mark's. ΔE00 weighs colour more than lightness.

In the app's own checks (page 1 read blind after re-encoding, pdf.js at 100 dpi):

| Fixture | pairs, 1, 1, 3 (0.4) | cells, 1, 1, 3 | cells, 2, 2, 3 |
|---|---|---|---|
| interrogatories | all pass | JPEG 75 and greyscale fail | half-size screenshot fails |
| accessible-pdfua | all pass | **read-back from the pages fails** (would block the download); blind page 1, JPEG 75, half-size and greyscale fail | half-size screenshot fails |
| letter | all pass | not run | all pass |

### The pairs layout at levels 2, 2, 3 (shipped from 0.5)

Measured on 14 December 2026: two runs of the bench above with the shipped mark
and pairs at levels 2, 2, 3, the two given the same copy ID on each page so that
differences between IDs do not enter the comparison
(`bench/results/watermark-tint-a.json`, `-b.json`; compare with
`python3 bench/watermark/compare_tint.py watermark-tint-a.json watermark-tint-b.json`; in those files `vector` is the 1, 1, 3 mark and `vector-l2` the 2, 2, 3 one).
The app writes 2, 2, 3 from version 0.5. Copies made by 0.3 and 0.4 keep the
old tint; the reader reads both.
Twelve reads per condition per mark:

| Condition | 1, 1, 3 (0.4), blind | 2, 2, 3 (0.5), blind | 1, 1, 3 (0.4), register | 2, 2, 3 (0.5), register |
|---|---|---|---|---|
| PNG, screenshots, JPEG 90/75/60, top-third crop, rotations, skews, print-scan | 12/12 each | 12/12 each | 12/12 each | 12/12 each |
| JPEG quality 50 | 6/12 | 6/12 | 8/12 | 10/12 |
| JPEG quality 40 | 8/12 | 8/12 | 11/12 | 12/12 |
| Crop: 4 × 3 in | **10/12** | **4/12** | 12/12 | 12/12 |
| Crop: 3 × 2 in | 0/12 | 0/12 | 12/12 | 12/12 |
| Crop: 2.5 × 1.5 in | 0/12 | 0/12, 1 wrong | 0/12 | 0/12 |
| Greyscale (PNG) | 6/12 | 9/12 | 10/12 | **12/12** |
| Greyscale (JPEG 75) | 6/12 | 8/12 | 9/12 | **12/12** |
| **Total** | 192/240 | 191/240, 1 wrong | 218/240 | **226/240** |
| Mean ΔE00 | 1.03–1.07 | **0.66–0.69** | | |

Why: the reader mostly uses the colour signal (blue against red and green),
which text, being grey, hardly disturbs. Levels 1, 1, 3 put 2 levels of colour
difference into a tinted cell; 2, 2, 3 put 1, so the colour signal halves
(signal-to-noise 29.4 against 14.7 on every clean page) while the brightness
signal doubles. Brightness is what survives greyscale and heavy JPEG, so those
improve; blind reads of small colour crops, which sit near the 2.5 threshold,
get worse. With the register, 2, 2, 3 read everything the shipped mark read,
and 8 reads more. The one wrong ID was a blind read of an ID nobody issued, at
signal-to-noise 2.81 with a printed false-match bound of 0.046; the app would
show it as "possible copy … or a false reading". One case does not show whether
2, 2, 3 produces such readings more often.

In the app (three runs of the 12 fixtures each, the same machine): "points to
review" on 6 of 36 copies against 10 of 36 with the shipped tint; the greyscale
check passed 31 of 36 against 27; the screen-size check 32 of 36 for both.
Pages compared with the original: PSNR 45.0 dB minimum against 46.9 in the
app's check (pdf.js); in PDFium at 100 dpi, every page of the 12 fixtures,
44.6–45.3 dB against 46.2–47.2. PSNR falls because the change in brightness is
larger, though the perceptual difference (ΔE00) is smaller. Not measured: physical printing, where the lightest tints may be
dropped or dithered differently.

### Copy IDs that cannot be read blind

Looking into one app run in which `letter.pdf` failed even the plain blind read
of page 1 found that its copy ID, `1E9D88D929`, can never be read blind, at any
tint. Turned half round, its pattern reads as another valid ID, `0B17D4F95A`,
exactly as strongly; the reader always reads the half-turned picture as a check
on orientation, and with two equally strong answers it gives none. The same
happens when another alignment of the upright tile passes the CRC. Of 300,000
random IDs, 1,022 (0.34%, about 1 in 294) have such a twin. With the register
they read normally, since only one of the two was issued.

From this change on, the app does not issue such IDs: `newCopyId()` draws again
when `blindTwins()` (in `src/watermark-core.js`) finds a twin. Copies issued
earlier may carry one; for them a blind read gives no answer, never a wrong
one, and the register reads them. The misses in the tables above include such
IDs where they were drawn: the benchmark draws IDs at random.

## 4. Other ways of reading

| Way | Error behaviour |
|---|---|
| Notice text, with check character | See section 1. Text is read exactly or reported as garbled |
| Document metadata (Keywords) | Exact. Present only in the PDF itself, and removed by many re-saves |
| Exact copy | The tracing report compares the file's SHA-256 with the copy recorded in the register: identical means the very file issued |

## Reproducing

```bash
python3 bench/watermark/run.py   # robustness, false positives, visibility -> bench/results/watermark.json (about 50 min on 4 cores)
```

```bash
npm run build && node bench/run-app.mjs && python3 bench/evaluate.py && python3 bench/summarize.py   # the app end to end
```

```bash
node --test test/watermark.test.mjs test/copy-id.test.mjs   # bound checks, crop and layout cases
```

See [benchmark-methodology.md](benchmark-methodology.md) for fixtures,
degradations and how each outcome is counted.
