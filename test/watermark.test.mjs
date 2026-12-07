import test from 'node:test';
import assert from 'node:assert/strict';
import {
  embedRGBA,
  detectRGBA,
  detectKnownGrid,
  shrinkRGBA,
  rotate90RGBA,
  rotateRGBA,
  idToBits,
  bitsToId,
  BITS,
  BIT_AT,
  ledgerFalseMatchBound,
  blindFalseMatchBound,
  MIN_SNR,
} from '../src/watermark-core.js';

// A synthetic letter page at `dpi`: off-white paper with dark "text" bars.
function page(dpi = 150, seed = 1) {
  const W = Math.round(8.5 * dpi);
  const H = Math.round(11 * dpi);
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const lineH = Math.round(dpi / 6);
  for (let y = dpi; y < H - dpi; y += lineH) {
    let x = dpi;
    while (x < W - dpi) {
      const w = Math.round((0.2 + rand() * 0.6) * dpi);
      if (x + w > W - dpi) break;
      for (let yy = y; yy < y + lineH * 0.55; yy++) {
        for (let xx = x; xx < x + w; xx++) {
          const i = (yy * W + xx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 30;
        }
      }
      x += w + Math.round(dpi / 12);
    }
  }
  return { width: W, height: H, data };
}

const clone = (img) => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });
const crop = (img, x0, y0, w, h) => {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) out.data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + w) * 4), y * w * 4);
  return out;
};
const grayscale = (img) => {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  return img;
};

test('bits round-trip and the CRC rejects a flipped bit', () => {
  const bits = idToBits('0123456789');
  assert.equal(bits.length, BITS);
  assert.equal(bitsToId(bits), '0123456789');
  for (let i = 0; i < BITS; i++) {
    const b = Uint8Array.from(bits);
    b[i] ^= 1;
    assert.equal(bitsToId(b), null, `flip ${i}`);
  }
  assert.deepEqual([...BIT_AT].sort((a, b) => a - b), Array.from({ length: BITS }, (_, i) => i));
});

test('reads a marked page blind, with a signal far above the threshold', () => {
  const img = page(150);
  embedRGBA(img, 'A1B2C3D4E5', 150 / 72);
  const got = detectRGBA(img, { rotations: false });
  assert.equal(got?.id, 'A1B2C3D4E5');
  assert.equal(got.method, 'blind');
  assert.ok(got.snr > 3 * MIN_SNR, `snr ${got.snr}`);
  assert.ok(got.falseMatchBound < 0.05);
});

test('v1 copies (blue only) still read', () => {
  const img = page(150);
  embedRGBA(img, '00FF00FF00', 150 / 72, { version: 1 });
  assert.equal(detectRGBA(img, { rotations: false })?.id, '00FF00FF00');
});

test('v2 survives grayscale conversion; v1 does not', () => {
  const v2 = page(150);
  embedRGBA(v2, '1122334455', 150 / 72, { version: 2 });
  const got = detectRGBA(grayscale(v2), { rotations: false });
  assert.equal(got?.id, '1122334455');
  assert.equal(got.feature, 'luma');
  const v1 = page(150);
  embedRGBA(v1, '1122334455', 150 / 72, { version: 1 });
  assert.equal(detectRGBA(grayscale(v1), { rotations: false }), null);
});

test('reads after downscaling to screen size and from a crop', () => {
  const img = page(200);
  embedRGBA(img, 'DEADBEEF01', 200 / 72);
  assert.equal(detectRGBA(shrinkRGBA(clone(img), 800), { rotations: false })?.id, 'DEADBEEF01');
  // 5 x 4 inch crop from the middle of a densely set page. (A 4 x 3 inch crop
  // of this page holds barely one 3.5 x 2 inch tile, half of it under text,
  // and is not reliably read: see docs/benchmark-results.md.)
  assert.equal(detectRGBA(crop(img, 260, 420, 1000, 800), { rotations: false })?.id, 'DEADBEEF01');
});

test('reads a picture turned 90 or 180 degrees and a slightly skewed one', () => {
  const img = shrinkRGBA(page(150), 1000);
  embedRGBA(img, 'CAFEBABE00', 1000 / 792);
  const r90 = detectRGBA(rotate90RGBA(img, 1));
  assert.equal(r90?.id, 'CAFEBABE00');
  assert.notEqual(r90.rotation, 0);
  assert.equal(detectRGBA(rotate90RGBA(img, 2))?.id, 'CAFEBABE00');
  assert.equal(detectRGBA(rotateRGBA(img, 1.2))?.id, 'CAFEBABE00');
});

test('unmarked pages and flat paper give no reading', () => {
  for (const seed of [1, 2, 3]) assert.equal(detectRGBA(shrinkRGBA(page(150, seed), 900)), null);
  const blank = { width: 600, height: 800, data: new Uint8ClampedArray(600 * 800 * 4).fill(250) };
  assert.equal(detectRGBA(blank), null);
});

test('ledger-assisted reading matches a known ID and only a known ID', () => {
  const img = shrinkRGBA(page(150), 1000);
  embedRGBA(img, '5555555555', 1000 / 792);
  const known = ['0000000001', '5555555555', 'FFFFFFFFFF'];
  const got = detectRGBA(img, { knownIds: known, rotations: false });
  assert.equal(got?.id, '5555555555');
  // An unmarked page does not match any of a thousand IDs.
  const many = Array.from({ length: 1000 }, (_, i) => (i * 2654435761).toString(16).toUpperCase().padStart(10, '0').slice(-10));
  assert.equal(detectRGBA(shrinkRGBA(page(150, 7), 900), { knownIds: many, rotations: false }), null);
});

test('known-grid reading pools pages', () => {
  const pages = [1, 2, 3].map((s) => {
    const p = page(100, s);
    embedRGBA(p, '0A0B0C0D0E', 100 / 72);
    return p;
  });
  assert.equal(detectKnownGrid(pages, 100 / 72)?.id, '0A0B0C0D0E');
  assert.equal(detectKnownGrid([page(100, 9)], 100 / 72), null);
});

test('false-match bounds are computed, monotone and capped', () => {
  assert.equal(blindFalseMatchBound(2 ** 16), 1);
  assert.ok(blindFalseMatchBound(56) < 0.001);
  // V(56,3) = 1 + 56 + 1540 + 27720 = 29317
  assert.ok(Math.abs(ledgerFalseMatchBound(1, 1) - 29317 / 2 ** 56) < 1e-25);
  assert.ok(ledgerFalseMatchBound(1000, 1000) < ledgerFalseMatchBound(1000, 10000));
});

test('embedding changes only light pixels and by at most a few levels', () => {
  const img = page(100);
  const before = clone(img);
  embedRGBA(img, 'ABCDEF0123', 100 / 72);
  let changed = 0;
  for (let i = 0; i < img.data.length; i++) {
    const d = before.data[i] - img.data[i];
    assert.ok(d >= 0 && d <= 3, `pixel change ${d}`);
    if (d) {
      changed++;
      const p = i - (i % 4);
      assert.ok(before.data[p] >= 200 && before.data[p + 1] >= 200);
    }
  }
  assert.ok(changed > 0);
});

test('candidate choice: registered IDs win, and two different IDs read equally well give no answer', async () => {
  const { _internal } = await import('../src/watermark-core.js');
  const { pick } = _internal;
  const c = (id, method, distance, snr, rotation = 0) => ({ id, method, distance, snr, rotation, feature: 'chroma' });
  // A blind read of an ID nobody issued must not beat a register match, even
  // when the blind read is exact. (The benchmark caught exactly this case: a
  // structured misreading of a page turned half a turn passed the CRC.)
  const known = new Set(['CAFEBABE00']);
  assert.equal(pick([c('1234567890', 'blind', 0, 21), c('CAFEBABE00', 'ledger', 1, 18, 180)], 56, 1, known).id, 'CAFEBABE00');
  // Without a register, two exact reads of different IDs are ambiguous.
  assert.equal(pick([c('1234567890', 'blind', 0, 21), c('CAFEBABE00', 'blind', 0, 18, 180)], 112, 0, null), null);
  // A blind read is still reported when no registered ID was read.
  assert.equal(pick([c('1234567890', 'blind', 0, 21)], 56, 1, known).id, '1234567890');
  // Weak readings are ignored, and a blind reading of an unregistered ID needs
  // more signal than a register match.
  assert.equal(pick([c('1234567890', 'blind', 0, MIN_SNR / 2)], 56, 0, null), null);
  assert.equal(pick([c('1234567890', 'blind', 0, 1.83)], 4000, 0, null), null);
  assert.equal(pick([c('1234567890', 'blind', 0, 1.83)], 4000, 1, known), null);
  assert.equal(pick([c('CAFEBABE00', 'ledger', 2, 1.83)], 4000, 1, known).id, 'CAFEBABE00');
});

test('a page turned a quarter turn whose upright read has a chance CRC match gives no wrong ID', () => {
  // Found by a stress run: read upright, this page gives a weak (SNR 1.6)
  // exact match on 0E452A6ABD, a 2^-16 chance event among ~1200 trials, and
  // the detector used to stop there.
  const img = shrinkRGBA(page(150, 7), 1000);
  embedRGBA(img, '9142E4AF78', 1000 / 792);
  for (const q of [1, 3]) {
    const got = detectRGBA(rotate90RGBA(img, q));
    assert.ok(!got || got.id === '9142E4AF78', `quarter turns ${q}: read ${got?.id}`);
    const reg = detectRGBA(rotate90RGBA(img, q), { knownIds: ['9142E4AF78'] });
    assert.equal(reg?.id, '9142E4AF78');
  }
});
