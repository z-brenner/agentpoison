# Error rates for reading a copy ID

This page collects what has been measured about how often a copy ID is read
correctly, read wrongly, or read where there is none. It is written for
someone who has to rely on a tracing result in front of a third party (FRE 702,
*Daubert*: a known or potential error rate). Every number here comes from code
in this repository and can be reproduced with the commands at the end.

**Status at version 0.4.0.** The 0.4 reader (register matching on soft
evidence, two tile layouts) was merged while its full benchmark run was still
in progress. The robustness table below is from the **0.3 reader** on the same
marks the app writes today ("pairs" layout, unchanged in 0.4). The 0.4 rerun
will replace it, and until then each 0.4 claim says what it rests on.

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

**Bound printed with every reading.** For a register match (0.4), the reader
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
number of positions tried divided by 2^16. Blind readings of an ID not in the
register are reported as "possible" only.

**Observed:**

| Test | Reads | False matches |
|---|---|---|
| 0.3 bench, unmarked pages under 20 degradations, blind and with a 1,000-ID register | 340 | 0 blind, 0 register |
| 0.3 app bench, 12 unmarked originals, blind and with a register | 24 | 0 |
| 0.4 unit tests, unmarked crops smaller than a tile against a register | 2 | 0 |

Zero in *n* trials gives a 95% upper bound of about 3/*n* on the per-read rate
(rule of three): about 1 in 110 for the 340 reads. The computed bound above is
the tighter, per-reading figure; the observed counts check that it is not
optimistic.

**Wrong IDs on marked pages** (a marked page read as a *different* copy):
0 in 720 marked reads in the 0.3 bench. Two failure modes found by earlier
benches (a page turned half a turn, a destroyed mark) were fixed before then
and are described in [benchmark-results.md](benchmark-results.md). During 0.4
development, a page marked in one layout and read in the other at 90° gave a
wrong ID at signal-to-noise 5.3. The fix raises the early-stop threshold to 8
and returns nothing when a rival reads at least half as well; the
candidate-choice test in `test/watermark.test.mjs` covers that rule.

## 3. Reading from the page pattern: misses

Page 1 of six fixtures (sparse, dense, coloured, tabular, contract, scanned),
rendered at 200 dpi by PDFium with the app's vector mark, then degraded. Each
row shows correct reads out of 6, blind and with a 1,000-ID register. This is
the **0.3 reader**.

| Condition | Blind | Register |
|---|---|---|
| PNG at 200 dpi; screenshots at 110 and 72 dpi | 6/6 | 6/6 |
| JPEG quality 90, 75, 60 at 150 dpi; quality 75 at 100 dpi | 6/6 | 6/6 |
| JPEG quality 50 at 150 dpi | 3/6 | 3/6 |
| JPEG quality 40 at 150 dpi | 4/6 | 5/6 |
| Crop: top third of the page | 6/6 | 6/6 |
| Crop: 4 × 3 in | 5/6 | 6/6 |
| Crop: 3 × 2 in | 0/6 | 0/6 |
| Crop: 2.5 × 1.5 in | 0/6 | 0/6 |
| Greyscale (PNG, and JPEG quality 75) | 3/6 | 4/6 |
| Rotated 90° and 180°, skewed 1.5° and 3° (with JPEG) | 6/6 | 6/6 |
| Simulated print and scan | 6/6 | 6/6 |

**What 0.4 changes, and what that rests on so far:**

- **Crops smaller than one tile.** The 0.4 register matcher reads a 3 × 2 in crop of a dense synthetic page marked at 150 dpi. The blind reader returns nothing on the same crop, and unmarked crops of the same size return nothing. Source: `test/watermark.test.mjs`, one page. That is evidence the 3 × 2 in row above improves, not a rate.
- **The "cells" layout** (2 × 1.75 in tile) was tested in the app's own checks, which read page 1 blind after re-encoding:

  | Fixture | pairs (shipped) | cells | cells, twice the tint |
  |---|---|---|---|
  | interrogatories | all pass | JPEG 75 and greyscale fail | half-size screenshot fails |
  | accessible-pdfua | all pass | **read-back from the pages fails** (would block the download); blind page 1, JPEG 75, half-size and greyscale fail | half-size screenshot fails |
  | letter | all pass | not run | all pass |

  The app keeps writing "pairs". The reader handles both layouts.

## 4. Other ways of reading

| Way | Error behaviour |
|---|---|
| Notice text, with check character | See section 1. Text is read exactly or reported as garbled |
| Document metadata (Keywords) | Exact. Present only in the PDF itself, and removed by many re-saves |
| Exact copy | The tracing report compares the file's SHA-256 with the copy recorded in the register: identical means the very file issued |

## Reproducing

```bash
python3 bench/watermark/run.py   # robustness, false positives, visibility -> bench/results/watermark.json
```

```bash
node bench/run-app.mjs && python3 bench/evaluate.py && python3 bench/summarize.py   # the app end to end
```

```bash
node --test test/watermark.test.mjs test/copy-id.test.mjs   # bound checks, crop and layout cases
```

See [benchmark-methodology.md](benchmark-methodology.md) for fixtures,
degradations and how each outcome is counted.
