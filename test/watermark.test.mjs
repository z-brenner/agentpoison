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
  MAX_SEARCH_TRIALS,
  BIT_AT,
  ledgerFalseMatchBound,
  blindFalseMatchBound,
  registerTail,
  MIN_SNR,
  LEDGER_MAX_BOUND,
  blindTwins,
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
  assert.equal(ledgerFalseMatchBound(1e-3, 1000, 1000), 1);
  assert.ok(ledgerFalseMatchBound(1e-12, 1000, 1000) < ledgerFalseMatchBound(1e-12, 1000, 10000));
});

test('the register tail bound is exact on ID bits and never below the truth', () => {
  // Evidence on 12 ID bits only: the bound must equal the exact tail of a
  // weighted coin-flip sum, up to the rounding the bound adds against itself.
  const s = new Float64Array(BITS);
  const w = [5, 3.2, 2.9, 2.5, 2.2, 1.9, 1.5, 1.2, 0.8, 0.7, 0.4, 0.1];
  w.forEach((v, i) => (s[i * 3] = i % 2 ? v : -v));
  const exact = (score) => {
    let hit = 0;
    for (let m = 0; m < 1 << w.length; m++) {
      let t = 0;
      for (let i = 0; i < w.length; i++) t += (m >> i) & 1 ? w[i] : -w[i];
      if (t >= score - 1e-12) hit++;
    }
    return hit / (1 << w.length);
  };
  for (const score of [0.5, 5, 10, 15, 20, 25, 30]) {
    const b = registerTail(s, score);
    assert.ok(b >= exact(score) - 1e-12, `score ${score}: ${b} < ${exact(score)}`);
    assert.ok(b <= exact(score - 0.1) + 1e-12, `score ${score}: ${b} too loose`);
  }
  assert.equal(registerTail(s, w.reduce((a, b) => a + b) + 0.01), 0);
});

test('the register tail bound holds for random IDs against structured evidence', () => {
  // Evidence shaped like a ruled page: strong, one-signed, on a few bits.
  const s = new Float64Array(BITS);
  for (let i = 0; i < BITS; i++) s[i] = i % 7 === 0 ? 4 : i % 3 === 0 ? -1 : 0.3;
  let rnd = 12345;
  const next = () => ((rnd = (rnd * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const scores = [];
  for (let k = 0; k < 20000; k++) {
    const id = Array.from({ length: 10 }, () => '0123456789ABCDEF'[Math.floor(next() * 16)]).join('');
    const bits = idToBits(id);
    let t = 0;
    for (let i = 0; i < BITS; i++) t += s[i] * (bits[i] ? 1 : -1);
    scores.push(t);
  }
  scores.sort((a, b) => b - a);
  for (const q of [0.001, 0.01, 0.1]) {
    const x = scores[Math.floor(q * scores.length)];
    const empirical = scores.filter((v) => v >= x).length / scores.length;
    assert.ok(registerTail(s, x) >= empirical * 0.8, `quantile ${q}: bound ${registerTail(s, x)} vs ${empirical}`);
  }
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

test('candidate choice: register matches decide, two issued IDs matching give no answer', async () => {
  const { _internal } = await import('../src/watermark-core.js');
  const { pick } = _internal;
  const c = (id, method, snr, p) => ({ id, method, distance: 0, snr, p, rotation: 0, feature: 'chroma' });
  const known = new Set(['CAFEBABE00', '0123456789']);
  // A register match beats an exact blind read of an ID nobody issued.
  assert.equal(pick([c('1234567890', 'blind', 21), c('CAFEBABE00', 'ledger', 3, 1e-15)], 56, 2, known, 6160).id, 'CAFEBABE00');
  // Its bound counts every trial and every issued ID.
  assert.equal(pick([c('CAFEBABE00', 'ledger', 3, 1e-15)], 56, 2, known, 6160).falseMatchBound, 1e-15 * 6160 * 2);
  // A register match too weak for the bound is ignored.
  assert.equal(pick([c('CAFEBABE00', 'ledger', 3, 1e-6)], 56, 2, known, 6160), null);
  // Two different issued IDs both matching: no answer.
  assert.equal(pick([c('CAFEBABE00', 'ledger', 3, 1e-15), c('0123456789', 'ledger', 3, 1e-12)], 56, 2, known, 6160), null);
  // Without a register, two exact blind reads of different IDs are ambiguous.
  assert.equal(pick([c('1234567890', 'blind', 21), c('CAFEBABE00', 'blind', 18)], 112, 0, null), null);
  // A rival blind read at least half as strong as the best gives no answer;
  // a much weaker one does not block it.
  assert.equal(pick([c('1234567890', 'blind', 10), c('CAFEBABE01', 'blind', 5.3)], 56, 0, null), null);
  assert.equal(pick([c('1234567890', 'blind', 12), c('CAFEBABE01', 'blind', 3)], 56, 0, null).id, '1234567890');
  // A blind read is reported when no register match was found.
  assert.equal(pick([c('1234567890', 'blind', 21)], 56, 2, known).id, '1234567890');
  // Weak blind reads are ignored; an unregistered one needs more signal.
  assert.equal(pick([c('1234567890', 'blind', MIN_SNR / 2)], 56, 0, null), null);
  assert.equal(pick([c('1234567890', 'blind', 1.83)], 4000, 0, null), null);
});

test('the register reads a crop smaller than one tile, with a bound, and nothing from unmarked crops', () => {
  const img = page(150, 3);
  embedRGBA(img, 'DEADBEEF01', 150 / 72);
  const many = Array.from({ length: 999 }, (_, i) => (((i + 7) * 2654435761) % 2 ** 40).toString(16).toUpperCase().padStart(10, '0').slice(-10));
  // 3 x 2 inches: 6 of the tile's 7 pairs across. Blind reading cannot work here.
  const small = crop(img, 195, 315, 450, 300);
  assert.equal(detectRGBA(small), null);
  const got = detectRGBA(small, { knownIds: [...many, 'DEADBEEF01'] });
  assert.equal(got?.id, 'DEADBEEF01');
  assert.equal(got.method, 'ledger');
  assert.ok(got.falseMatchBound <= LEDGER_MAX_BOUND);
  for (const seed of [5, 6]) assert.equal(detectRGBA(crop(page(150, seed), 195, 315, 450, 300), { knownIds: [...many, 'DEADBEEF01'] }), null);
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

test('only the layouts the app writes are searched unless asked, and the bound counts each one searched', () => {
  const img = page(150, 11);
  embedRGBA(img, 'C0FFEE1234', 150 / 72, { version: 3 }); // 'cells', never written by the app
  assert.equal(detectRGBA(img, { rotations: false }), null);
  const both = detectRGBA(img, { rotations: false, layouts: ['pairs', 'cells'] });
  assert.equal(both?.id, 'C0FFEE1234');
  assert.equal(both.layout, 'cells');
  const reg = detectRGBA(img, { rotations: false, layouts: ['pairs', 'cells'], knownIds: ['C0FFEE1234', 'ABCDEF0123'] });
  assert.equal(reg?.id, 'C0FFEE1234');
  assert.equal(reg.trials, 2 * MAX_SEARCH_TRIALS);
  assert.throws(() => detectRGBA(img, { layouts: ['nonsense'] }), /unknown layout/);
});

test('an ID with a blind twin reads only with the register, and the twin is the half-turned reading', () => {
  // 1E9D88D929's pattern, turned half round, is 0B17D4F95A's (found in the 0.4 app benchmark).
  assert.deepEqual(blindTwins('1E9D88D929'), ['0B17D4F95A']);
  assert.deepEqual(blindTwins('0B17D4F95A'), ['1E9D88D929']);
  const img = page(150, 7);
  embedRGBA(img, '1E9D88D929', 150 / 72);
  assert.equal(detectRGBA(clone(img), { rotations: false }), null);
  assert.equal(detectRGBA(clone(img), { rotations: false, knownIds: ['1E9D88D929', '0123456789'] })?.id, '1E9D88D929');
});

test('blindTwins agrees with the reader on random IDs', () => {
  // Every ID without twins in a sample reads blind; the rate of IDs with twins is about 1 in 300.
  let twins = 0;
  for (let i = 0; i < 20000; i++) {
    const id = (i * 2654435761 >>> 0).toString(16).padStart(8, '0').toUpperCase() + 'A5';
    if (blindTwins(id).length) twins++;
  }
  assert.ok(twins > 20 && twins < 150, `${twins} of 20000`);
  for (const id of ['0123456789', 'ABCDEF0123', 'C362934333']) {
    assert.deepEqual(blindTwins(id), []);
    const img = page(150, 3);
    embedRGBA(img, id, 150 / 72);
    assert.equal(detectRGBA(img, { rotations: false })?.id, id);
  }
});
