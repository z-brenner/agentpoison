// Invisible copy ID for page images: the pixel-level core.
//
// Pure functions over RGBA buffers ({width, height, data}), so the same code
// runs in the browser and in the Node benchmark. watermark.js adapts it to
// canvases.
//
// Layout (unchanged since the first version, so older copies still trace)
//   The page is covered by a grid of square cells, 18 pt (a quarter inch) on
//   a side, measured from the top-left corner of the page. Cells are taken in
//   side-by-side pairs, and each pair carries one bit: one cell of the pair is
//   tinted, the other is left alone. Which side is tinted is the bit. The
//   40-bit copy ID plus a CRC-16 fills a tile of 7 pairs by 8 rows (3.5 by 2
//   inches), and the tile repeats across the whole page.
//
// Tint
//   v1 lowered only the blue channel of light pixels, by 1.5 levels on
//   average. Grayscale conversion and JPEG chroma subsampling erase most of
//   that. v2 (the default) also lowers red and green by 0.6 levels, which puts
//   about 0.8 levels of signal into brightness, and raises blue to 2.1 so the
//   colour signal stays what v1 had. Both are far below what the eye notices on
//   white paper (benchmark: mean CIEDE2000 under 1 in tinted cells).
//
// Reading
//   Blind: nothing about the picture is assumed. The reader searches cell size
//   and grid position, scoring each by how well pairs one tile apart agree,
//   then tries every tile alignment and accepts one whose CRC is right and
//   whose signal is well above the noise. It looks in the colour signal and in
//   the brightness signal, at 0, 90, 180 and 270 degrees, and after
//   straightening a slightly skewed picture.
//   Known geometry: for a PDF the cell size is known exactly, so the search is
//   skipped and the evidence from several pages is added together.
//   Register-assisted (version 0.4): given the copy IDs the sender issued,
//   the evidence for every bit is correlated with each issued ID's pattern,
//   weighting each bit by how much evidence the picture holds for it. Bits the
//   picture does not show (a crop smaller than one tile) count for nothing
//   instead of being guessed. Each match carries an upper bound on the chance
//   that a picture without that copy's pattern would match as strongly, which
//   rests only on copy IDs being random (see registerTail).
//
// What a match means: this picture carries the pattern written into copy X.
// It is evidence of which issued copy a picture came from. It says nothing
// about who made the picture or what was done with it.
//
// This is a classical watermark, and the scheme is public. Someone who knows
// it can remove it, for example by levelling the paper to pure white.

export const CELL_PT = 18;
export const TILE_PAIRS = 7;
export const TILE_ROWS = 8;
export const BITS = TILE_PAIRS * TILE_ROWS; // 56 = 40 ID bits + 16 CRC bits
export const LIGHT = 200; // pixels used must be at least this bright in red and green

export const TINT = {
  1: { r: 0, g: 0, b: 1.5 },
  2: { r: 0.6, g: 0.6, b: 2.1 },
  3: { r: 0.6, g: 0.6, b: 2.1 },
};

// Two cell layouts, both read by every version from 0.4 on.
//   pairs  every copy made before version 0.4 (image marks v1 and v2): one
//          bit per pair of side-by-side cells, the left cell tinted for a 1,
//          the right for a 0. 7 pairs by 8 rows: a 3.5 by 2 inch tile.
//   cells  version 0.4 (image mark v3, and the vector mark by default): one
//          bit per cell, tinted for a 1. 8 cells by 7 rows: a 2 by 1.75 inch
//          tile, so smaller pieces of a page hold the whole ID. A cell is
//          read against the average of its eight neighbours instead of
//          against its partner.
export const LAYOUTS = {
  pairs: { name: 'pairs', unit: 2, cols: 7, rows: 8 },
  cells: { name: 'cells', unit: 1, cols: 8, rows: 7 },
};
export const LAYOUT_OF_VERSION = { 1: 'pairs', 2: 'pairs', 3: 'cells' };

/** Tile cells to tint, row by row, for a layout. */
export function tilePattern(copyId, layoutName) {
  const L = LAYOUTS[layoutName];
  const bits = idToBits(copyId);
  const cols = L.cols * L.unit;
  const tinted = new Uint8Array(cols * L.rows);
  for (let row = 0; row < L.rows; row++) {
    for (let u = 0; u < L.cols; u++) {
      const bit = bits[BIT_AT[row * L.cols + u]];
      if (L.unit === 2) tinted[row * cols + u * 2 + (bit ? 0 : 1)] = 1;
      else tinted[row * cols + u] = bit;
    }
  }
  return { tinted, cols, rows: L.rows };
}

// Expected pair difference in each detection feature, used to scale clipping
// and thresholds.
const FEATURES = {
  chroma: { delta: 1.5, f: (r, g, b) => b - (r + g) / 2 },
  luma: { delta: 0.78, f: (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b },
};

function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fixed, public layout: which bit each tile position carries, and a mask that
// keeps the pattern irregular even for IDs with long runs.
export const BIT_AT = (() => {
  const order = Uint8Array.from({ length: BITS }, (_, i) => i);
  const rand = prng(0x5a17c0de);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
})();
const MASK = (() => {
  const rand = prng(0x0ddba11);
  return Uint8Array.from({ length: BITS }, () => (rand() < 0.5 ? 0 : 1));
})();

function crc16(bytes) {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function idToBits(copyId) {
  if (!/^[0-9A-F]{10}$/i.test(copyId)) throw new Error('A copy ID is ten hexadecimal characters');
  const bytes = new Uint8Array(7);
  for (let i = 0; i < 5; i++) bytes[i] = parseInt(copyId.slice(i * 2, i * 2 + 2), 16);
  const crc = crc16(bytes.subarray(0, 5));
  bytes[5] = crc >> 8;
  bytes[6] = crc & 0xff;
  const bits = new Uint8Array(BITS);
  for (let i = 0; i < BITS; i++) bits[i] = ((bytes[i >> 3] >> (7 - (i & 7))) & 1) ^ MASK[i];
  return bits;
}

export function bitsToId(bits) {
  const bytes = new Uint8Array(7);
  for (let i = 0; i < BITS; i++) bytes[i >> 3] |= (bits[i] ^ MASK[i]) << (7 - (i & 7));
  const crc = (bytes[5] << 8) | bytes[6];
  if (crc16(bytes.subarray(0, 5)) !== crc) return null;
  return Array.from(bytes.subarray(0, 5), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * IDs that a blind read of copyId's pattern could return just as strongly.
 * A blind read decodes every alignment of the tile (56 of them) and always
 * also reads the half-turned picture, as a check on orientation. If another
 * alignment, upright or half-turned, also passes the CRC, the two readings
 * are equally strong and the reader gives no answer (see pick()): that ID
 * can be read only with the register. About 1 random ID in 300 is like this
 * in the pairs layout. In pairs a half turn reverses rows and pairs and swaps
 * each pair's cells, which inverts the bit; in cells it does not invert.
 * @returns {string[]} the twins, empty for an ID that reads blind unambiguously
 */
export function blindTwins(copyId, layoutName = 'pairs') {
  const L = LAYOUTS[layoutName];
  const R = L.rows;
  const C = L.cols;
  const bits = idToBits(copyId);
  const tile = Uint8Array.from({ length: BITS }, (_, p) => bits[BIT_AT[p]]);
  const flip = L.unit === 2 ? 1 : 0;
  const half = Uint8Array.from({ length: BITS }, (_, p) => flip ^ tile[(R - 1 - Math.floor(p / C)) * C + (C - 1 - (p % C))]);
  const out = new Uint8Array(BITS);
  const twins = new Set();
  for (const pic of [tile, half]) {
    for (let b = 0; b < R; b++) {
      for (let a = 0; a < C; a++) {
        // the mapping collect() uses for alignment (b, a)
        for (let r = 0; r < R; r++) for (let u = 0; u < C; u++) out[BIT_AT[((r + b) % R) * C + ((u + a) % C)]] = pic[r * C + u];
        const id = bitsToId(out);
        if (id && id !== copyId.toUpperCase()) twins.add(id);
      }
    }
  }
  return [...twins];
}

// Position within a cell (0..1) to strength (0..1): full in the middle,
// fading out over the outer fifth on each side, so cells have no edges.
function feather(t) {
  const edge = 0.2;
  const d = Math.min(t, 1 - t);
  return d >= edge ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * d) / edge);
}

/**
 * Writes the copy ID into an RGBA image in place.
 * @param {{width:number, height:number, data:Uint8ClampedArray}} img
 * @param {string} copyId   ten hex characters
 * @param {number} pxPerPt  image pixels per point (dpi / 72)
 * @param {{version?:1|2|3}} [opts]
 */
export function embedRGBA(img, copyId, pxPerPt, { version = 2 } = {}) {
  const { width: W, height: H, data: px } = img;
  const tint = TINT[version];
  const cell = CELL_PT * pxPerPt;
  const { tinted, cols: tileCols, rows: tileRows } = tilePattern(copyId, LAYOUT_OF_VERSION[version]);

  const colOf = new Uint8Array(W);
  const strengthX = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / cell;
    colOf[x] = Math.floor(u) % tileCols;
    strengthX[x] = feather(u - Math.floor(u));
  }

  // Fractional amounts are spread over neighbouring pixels at random (dither),
  // from a seeded generator so the same input gives the same output.
  const rand = prng(parseInt(copyId.slice(0, 8), 16));
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / cell;
    const rowBase = (Math.floor(v) % tileRows) * tileCols;
    const strengthY = feather(v - Math.floor(v));
    let i = y * W * 4;
    for (let x = 0; x < W; x++, i += 4) {
      if (!tinted[rowBase + colOf[x]]) continue;
      if (px[i] < LIGHT || px[i + 1] < LIGHT) continue;
      const s = strengthX[x] * strengthY;
      const d = rand();
      if (tint.r) px[i] = Math.max(0, px[i] - Math.floor(tint.r * s + d));
      if (tint.g) px[i + 1] = Math.max(0, px[i + 1] - Math.floor(tint.g * s + d));
      px[i + 2] = Math.max(0, px[i + 2] - Math.floor(tint.b * s + d));
    }
  }
  return img;
}

// ---- geometry helpers -----------------------------------------------------------

/** Area-averaging downscale so the long side is at most `maxSide`. */
export function shrinkRGBA(img, maxSide = 1600) {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (scale >= 1) return img;
  const W = Math.max(1, Math.round(img.width * scale));
  const H = Math.max(1, Math.round(img.height * scale));
  const out = new Uint8ClampedArray(W * H * 4);
  const sx = img.width / W;
  const sy = img.height / H;
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * img.width + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) {
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          n++;
        }
      }
      const o = (y * W + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { width: W, height: H, data: out };
}

/** Rotation by a multiple of 90 degrees, clockwise. */
export function rotate90RGBA(img, quarterTurns) {
  const q = ((quarterTurns % 4) + 4) % 4;
  if (q === 0) return img;
  const { width: W, height: H, data } = img;
  const OW = q % 2 ? H : W;
  const OH = q % 2 ? W : H;
  const out = new Uint8ClampedArray(OW * OH * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let nx;
      let ny;
      if (q === 1) [nx, ny] = [H - 1 - y, x];
      else if (q === 2) [nx, ny] = [W - 1 - x, H - 1 - y];
      else [nx, ny] = [y, W - 1 - x];
      const s = (y * W + x) * 4;
      const d = (ny * OW + nx) * 4;
      out[d] = data[s];
      out[d + 1] = data[s + 1];
      out[d + 2] = data[s + 2];
      out[d + 3] = 255;
    }
  }
  return { width: OW, height: OH, data: out };
}

/** Rotation by a small angle (degrees, counter-clockwise), bilinear, white fill. */
export function rotateRGBA(img, degrees) {
  const { width: W, height: H, data } = img;
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = W / 2;
  const cy = H / 2;
  const out = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = cos * dx - sin * dy + cx;
      const sy = sin * dx + cos * dy + cy;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      const o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const p00 = data[(y0 * W + x0) * 4 + c];
        const p10 = data[(y0 * W + x0 + 1) * 4 + c];
        const p01 = data[((y0 + 1) * W + x0) * 4 + c];
        const p11 = data[((y0 + 1) * W + x0 + 1) * 4 + c];
        out[o + c] = p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) + p01 * (1 - fx) * fy + p11 * fx * fy;
      }
    }
  }
  return { width: W, height: H, data: out };
}

/**
 * Estimates the skew of a page picture from its text lines: the angle at which
 * a horizontal projection of dark pixels is most sharply peaked.
 * @returns {number} degrees to rotate counter-clockwise to straighten, in [-6, 6]
 */
export function estimateSkew(img) {
  const small = shrinkRGBA(img, 700);
  const { width: W, height: H, data } = small;
  const dark = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (data[i] + data[i + 1] + data[i + 2] < 300) dark.push(x - W / 2, y - H / 2);
    }
  }
  if (dark.length < 200) return 0;
  const score = (deg) => {
    const a = (deg * Math.PI) / 180;
    const s = Math.sin(a);
    const c = Math.cos(a);
    const bins = new Float64Array(H * 2 + 4);
    for (let k = 0; k < dark.length; k += 2) {
      const yy = Math.round(-s * dark[k] + c * dark[k + 1] + H);
      if (yy >= 0 && yy < bins.length) bins[yy]++;
    }
    let v = 0;
    for (const b of bins) v += b * b;
    return v;
  };
  let best = 0;
  let bestScore = score(0);
  for (let d = -6; d <= 6; d += 0.25) {
    const sc = score(d);
    if (sc > bestScore) [best, bestScore] = [d, sc];
  }
  for (let d = best - 0.2; d <= best + 0.2; d += 0.05) {
    const sc = score(d);
    if (sc > bestScore) [best, bestScore] = [d, sc];
  }
  return best;
}

// ---- reading ---------------------------------------------------------------------

/** Running totals of a feature over light pixels, so any rectangle's mean is four lookups. */
function integrals(img, featureName) {
  const { width: W, height: H, data: px } = img;
  const f = FEATURES[featureName].f;
  const stride = W + 1;
  const sum = new Float64Array(stride * (H + 1));
  const count = new Float64Array(stride * (H + 1));
  for (let y = 0; y < H; y++) {
    let rowSum = 0;
    let rowCount = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (px[i] >= LIGHT && px[i + 1] >= LIGHT) {
        rowSum += f(px[i], px[i + 1], px[i + 2]);
        rowCount++;
      }
      const at = (y + 1) * stride + x + 1;
      sum[at] = sum[at - stride] + rowSum;
      count[at] = count[at - stride] + rowCount;
    }
  }
  return { W, H, stride, sum, count };
}

function windowMean({ W, H, stride, sum, count }) {
  // Mean feature value over the middle half of the cell whose corner is at
  // (x, y), or NaN if the window leaves the picture or holds too few light pixels.
  return (x, y, cell) => {
    const x0 = Math.round(x + 0.25 * cell);
    const x1 = Math.round(x + 0.75 * cell);
    const y0 = Math.round(y + 0.25 * cell);
    const y1 = Math.round(y + 0.75 * cell);
    if (x0 < 0 || y0 < 0 || x1 > W || y1 > H || x1 <= x0 || y1 <= y0) return NaN;
    const top = y0 * stride;
    const bottom = y1 * stride;
    const n = count[bottom + x1] - count[top + x1] - count[bottom + x0] + count[top + x0];
    if (n < Math.max(6, (x1 - x0) * (y1 - y0) * 0.3)) return NaN;
    return (sum[bottom + x1] - sum[top + x1] - sum[bottom + x0] + sum[top + x0]) / n;
  };
}

/**
 * The vote of one unit whose top-left corner is at (x, y): positive for a 1.
 *   pairs: right cell minus left cell (a tinted left cell means 1).
 *   cells: the mean of the eight neighbours minus the cell (tinted means 1).
 * NaN when there are too few light pixels to tell.
 */
function makeUnitDiff(ints, L) {
  const mean = windowMean(ints);
  if (L.unit === 2) {
    return (x, y, cell) => {
      const a = mean(x, y, cell);
      if (a !== a) return NaN;
      const b = mean(x + cell, y, cell);
      return b - a;
    };
  }
  return (x, y, cell) => {
    const c = mean(x, y, cell);
    if (c !== c) return NaN;
    let total = 0;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const m = mean(x + dx * cell, y + dy * cell, cell);
        if (m === m) {
          total += m;
          n++;
        }
      }
    }
    return n >= 3 ? total / n - c : NaN;
  };
}

/** Soft evidence for one grid: per alignment ("phase") and bit, the sum, square sum and count of votes. */
function collect(unitDiff, W, H, { cell, ox, oy }, delta, acc, L) {
  const P = BITS; // phases: rows * cols alignments
  const soft = acc?.soft ?? new Float64Array(P * BITS);
  const sq = acc?.sq ?? new Float64Array(BITS); // per tile position, phase-independent
  const cnt = acc?.cnt ?? new Float64Array(BITS);
  const posSum = acc?.posSum ?? new Float64Array(BITS);
  const step = L.unit * cell;
  let row = 0;
  for (let y = oy; y + cell <= H; y += cell, row++) {
    let u = 0;
    for (let x = ox; x + step <= W; x += step, u++) {
      const d = unitDiff(x, y, cell);
      if (d !== d) continue;
      const v = Math.max(-2 * delta, Math.min(2 * delta, d));
      const pos = (row % L.rows) * L.cols + (u % L.cols);
      sq[pos] += v * v;
      cnt[pos]++;
      posSum[pos] += v;
      for (let b = 0; b < L.rows; b++) {
        const r = ((row + b) % L.rows) * L.cols;
        for (let a = 0; a < L.cols; a++) {
          soft[(b * L.cols + a) * BITS + BIT_AT[r + ((u + a) % L.cols)]] += v;
        }
      }
    }
  }
  return { soft, sq, cnt, posSum };
}

/**
 * Turns accumulated evidence into candidate readings.
 * Signal-to-noise `snr`: mean over tile positions of |mean vote| divided by
 * its standard error, with the noise estimated from the spread of votes at
 * each position. On unmarked pictures it varies widely (see MIN_SNR).
 */
function readings(acc, knownBits, delta) {
  const { soft, sq, cnt, posSum } = acc;
  let n = 0;
  let resid = 0;
  for (let i = 0; i < BITS; i++) {
    n += cnt[i];
    if (cnt[i] > 0) resid += sq[i] - (posSum[i] * posSum[i]) / cnt[i];
  }
  // A blind read needs a whole tile of votes; a register match can use part of one.
  if (n < (knownBits ? 16 : BITS)) return { snr: 0, out: [] };
  // With few repeats of the tile the spread of votes says little about the
  // noise, so it is pooled with a prior of 0.6 delta weighted as one tile.
  const prior = 0.6 * delta;
  const sigma = Math.sqrt((resid + BITS * prior * prior) / (n - BITS + BITS));
  let snr = 0;
  for (let i = 0; i < BITS; i++) {
    if (cnt[i] > 0) snr += Math.abs(posSum[i] / cnt[i]) / (sigma / Math.sqrt(cnt[i]));
  }
  snr /= BITS;

  const out = [];
  const bits = new Uint8Array(BITS);
  for (let phase = 0; phase < BITS; phase++) {
    for (let i = 0; i < BITS; i++) bits[i] = soft[phase * BITS + i] > 0 ? 1 : 0;
    const id = bitsToId(bits);
    if (id) out.push({ id, method: 'blind', distance: 0, snr, phase });
  }
  if (knownBits) out.push(...registerCandidates(soft, knownBits, snr));
  return { snr, out };
}

// ---- register-assisted reading -------------------------------------------------

/** Issued IDs as +1/-1 patterns, one row of BITS per ID. */
function registerCodes(knownBits) {
  const codes = new Int8Array(knownBits.length * BITS);
  knownBits.forEach(([, kb], k) => {
    for (let i = 0; i < BITS; i++) codes[k * BITS + i] = kb[i] ? 1 : -1;
  });
  return codes;
}

/**
 * For each alignment, scores every issued ID by the correlation of its
 * pattern with the soft evidence, and returns the two best-scoring IDs over
 * all alignments with their tail probabilities. Two, so that pick() can see
 * when two different IDs both match.
 */
function registerCandidates(soft, knownBits, snr) {
  const codes = knownBits.codes ?? (knownBits.codes = registerCodes(knownBits));
  const N = knownBits.length;
  const best = []; // [{z, k, phase}] distinct k, at most 2
  for (let phase = 0; phase < BITS; phase++) {
    const base = phase * BITS;
    let norm = 0;
    for (let i = 0; i < BITS; i++) norm += soft[base + i] * soft[base + i];
    if (norm === 0) continue;
    norm = Math.sqrt(norm);
    for (let k = 0; k < N; k++) {
      let score = 0;
      const c = k * BITS;
      for (let i = 0; i < BITS; i++) score += soft[base + i] * codes[c + i];
      const z = score / norm;
      if (z <= 0 || (best.length === 2 && z <= best[1].z)) continue;
      const same = best.findIndex((b) => b.k === k);
      if (same >= 0) {
        if (z > best[same].z) best[same] = { z, k, phase, score };
      } else {
        best.push({ z, k, phase, score });
      }
      best.sort((a, b) => b.z - a.z);
      if (best.length > 2) best.length = 2;
    }
  }
  return best.map(({ k, phase, score }) => {
    const s = soft.subarray(phase * BITS, phase * BITS + BITS);
    let distance = 0;
    for (let i = 0; i < BITS; i++) if (s[i] !== 0 && (s[i] > 0 ? 1 : -1) !== codes[k * BITS + i]) distance++;
    return { id: knownBits[k][0], method: 'ledger', distance, snr, phase, p: registerTail(s, score) };
  });
}

// The pattern of a copy ID is an affine function of its 40 random bits: the
// 40 ID bits themselves, plus 16 CRC bits computed from them, all XORed with
// MASK. ROWS[j] says which ID bits pattern bit j depends on.
const ROWS = (() => {
  const toId = (m) => {
    let h = '';
    for (let b = 0; b < 5; b++) {
      let v = 0;
      for (let i = 0; i < 8; i++) v = (v << 1) | m[b * 8 + i];
      h += v.toString(16).padStart(2, '0');
    }
    return h.toUpperCase();
  };
  const zero = idToBits(toId(new Uint8Array(40)));
  const rows = Array.from({ length: BITS }, () => 0n);
  for (let k = 0; k < 40; k++) {
    const m = new Uint8Array(40);
    m[k] = 1;
    const c = idToBits(toId(m));
    for (let j = 0; j < BITS; j++) if (c[j] !== zero[j]) rows[j] |= 1n << BigInt(k);
  }
  return rows;
})();

/**
 * Upper bound on the chance that a randomly chosen copy ID scores at least
 * `score` against the evidence `s` (one value per pattern bit, positive for
 * a 1). Copy IDs are drawn by the browser's cryptographic random generator,
 * so this holds for any picture, however structured: the randomness is in
 * the ID, not in the picture.
 *
 * Forty pattern bits that determine the ID (an "information set") are chosen,
 * preferring bits with the most evidence; for a random ID they are
 * independent fair coin flips, and the other sixteen are counted at their
 * most favourable. The tail of the weighted coin-flip sum is computed exactly
 * by dynamic programming over evidence rounded to a fine grid, with the
 * rounding counted against the match.
 */
export function registerTail(s, score, levels = 400) {
  const order = Array.from({ length: BITS }, (_, i) => i).sort((a, b) => Math.abs(s[b]) - Math.abs(s[a]));
  const basis = []; // [pivotBit, row] in reduced form
  const chosen = [];
  let slack = 0;
  for (const j of order) {
    let r = ROWS[j];
    if (chosen.length < 40) {
      for (const [pivot, row] of basis) if ((r >> pivot) & 1n) r ^= row;
      if (r !== 0n) {
        let pivot = 0n;
        while (!((r >> pivot) & 1n)) pivot++;
        basis.push([pivot, r]);
        chosen.push(j);
        continue;
      }
    }
    slack += Math.abs(s[j]);
  }
  const need = score - slack;
  if (need <= 0) return 1;
  let max = 0;
  for (const j of chosen) max = Math.max(max, Math.abs(s[j]));
  if (max === 0) return 1;
  const unit = max / levels;
  const q = [];
  let roundOff = 0;
  let total = 0;
  for (const j of chosen) {
    const a = Math.abs(s[j]);
    const v = Math.round(a / unit);
    roundOff += Math.abs(a - v * unit);
    if (v) q.push(v);
    total += v;
  }
  // sum of |s_j| e_j <= unit * sum(q_j e_j) + roundOff, with e_j = +-1
  const t = Math.ceil((need - roundOff) / unit - 1e-9);
  if (t > total) return 0;
  if (t <= -total) return 1;
  let dist = new Float64Array(2 * total + 1);
  dist[total] = 1;
  let span = 0;
  for (const v of q) {
    const next = new Float64Array(2 * total + 1);
    for (let x = total - span; x <= total + span; x++) {
      const w = dist[x];
      if (!w) continue;
      next[x + v] += w / 2;
      next[x - v] += w / 2;
    }
    span += v;
    dist = next;
  }
  let tail = 0;
  for (let x = Math.max(0, t + total); x <= 2 * total; x++) tail += dist[x];
  return Math.min(1, tail);
}

// A register match is accepted when the chance bound below, multiplied over
// every issued ID, alignment, grid, colour channel and orientation tried, is
// at most this.
export const LEDGER_MAX_BOUND = 1e-3;
// Minimum signal-to-noise for an answer. This screens out weak, noisy grids;
// it is NOT what keeps unmarked pictures from producing a reading. Measured in
// the benchmark, unmarked pages with tables and rules reach a grid SNR of 26
// (median 2.5), while weakly marked crops read at 1.7-2.3. The guard against
// false readings is the CRC-16 (blind) or the ledger distance (assisted),
// whose bounds are computed below and reported with every reading.
export const MIN_SNR = 1.6;
// A reading at least this strong ends the orientation search early. 8, not 4,
// since version 0.4 reads two layouts: a page marked in one layout, turned a
// quarter turn and read in the other, gave a chance CRC match at
// signal-to-noise 5.3 before the right orientation had been tried.
const STRONG_SNR = 8;
// A different ID read at least this fraction as strongly as the best makes a
// blind reading ambiguous.
const RIVAL_RATIO = 0.5;
// A register match with a bound at least this small also ends it.
const STRONG_BOUND = 1e-6;
// A blind reading of an ID that is not in the register rests on the CRC alone,
// and a full search tries a few thousand grids and alignments, so chance
// matches occur; the benchmark saw them at signal-to-noise 1.6-1.9 on pages
// whose mark had been destroyed. Such readings need at least this much signal.
// (About 5% of correct blind reads in the benchmark were weaker; with a
// register they are still matched.)
export const BLIND_MIN_SNR = 2.5;

/**
 * Upper bound on the chance that a picture without copy X's pattern matches
 * some issued ID at least as strongly as X matched: the per-trial tail
 * probability times the number of trials (alignments and grids tried, times
 * issued IDs). A union bound, so it holds whatever the picture is.
 */
export function ledgerFalseMatchBound(p, trials, ids) {
  return Math.min(1, p * trials * ids);
}

/** Same bound for a blind read: an alignment passes the CRC-16 by chance with probability 2^-16. */
export function blindFalseMatchBound(trials) {
  return Math.min(1, trials / 2 ** 16);
}

function searchGrids(unitDiff, W, H, delta, partial, L) {
  const maxUnits = Math.ceil(W / 8) + 2;
  const maxRows = Math.ceil(H / 8) + 2;
  const grid = new Float32Array(maxUnits * maxRows);
  const score = (cell, ox, oy) => {
    let rows = 0;
    let units = 0;
    let total = 0;
    let n = 0;
    const step = L.unit * cell;
    for (let y = oy; y + cell <= H; y += cell, rows++) {
      let p = 0;
      for (let x = ox; x + step <= W; x += step, p++) {
        const d = unitDiff(x, y, cell);
        const v = d === d ? Math.max(-2 * delta, Math.min(2 * delta, d)) : NaN;
        grid[rows * maxUnits + p] = v;
        if (v === v) {
          total += Math.abs(v);
          n++;
        }
      }
      units = p;
    }
    const contrast = n >= BITS / 2 ? total / n : 0;
    let agree = 0;
    let m = 0;
    for (let r = 0; r < rows; r++) {
      for (let p = 0; p < units; p++) {
        const v = grid[r * maxUnits + p];
        if (v !== v) continue;
        if (p + L.cols < units) {
          const w = grid[r * maxUnits + p + L.cols];
          if (w === w) {
            agree += v * w;
            m++;
          }
        }
        if (r + L.rows < rows) {
          const w = grid[(r + L.rows) * maxUnits + p];
          if (w === w) {
            agree += v * w;
            m++;
          }
        }
      }
    }
    return { contrast, repeat: m >= BITS / 2 ? agree / m : 0 };
  };

  const byRepeat = [];
  const byContrast = [];
  // A blind read needs a whole tile across to see the pattern repeat. With a
  // register, part of a tile is enough, so smaller pictures are searched too.
  const maxCell = Math.min(90, Math.min(W / (partial ? 6 : L.cols * L.unit), H / 3));
  for (let cell = 8; cell <= maxCell; cell *= 1.01) {
    // Half-cell steps: the sampled window is the middle half of each cell, so
    // it stays inside the cell when the true origin is up to a quarter off.
    for (let ox = 0; ox < L.unit * cell; ox += cell / 2) {
      for (let oy = 0; oy < cell; oy += cell / 2) {
        const sc = score(cell, ox, oy);
        if (sc.repeat > 0.1 * delta * delta) byRepeat.push({ cell, ox, oy, score: sc.repeat, kind: 'repeat' });
        if (sc.contrast > 0.25 * delta) byContrast.push({ cell, ox, oy, score: sc.contrast, kind: 'contrast' });
      }
    }
  }
  const distinct = (list, limit) => {
    list.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const c of list) {
      const near = kept.some(
        (k) => Math.abs(k.cell / c.cell - 1) < 0.006 && Math.abs(k.ox - c.ox) < c.cell / 3 && Math.abs(k.oy - c.oy) < c.cell / 3,
      );
      if (!near) kept.push(c);
      if (kept.length >= limit) break;
    }
    return kept;
  };
  const candidates = [...distinct(byRepeat, 6), ...distinct(byContrast, 5)];

  // Sharpen each candidate's cell size and position: a coarse pass, then a
  // finer one around the best point.
  const refine = (start, scales, offsets) => {
    let fine = start;
    for (const k of scales) {
      const cell = start.cell * k;
      for (const dx of offsets) {
        for (const dy of offsets) {
          const span = L.unit * cell;
          const ox = (((start.ox + dx * cell) % span) + span) % span;
          const oy = (((start.oy + dy * cell) % cell) + cell) % cell;
          const value = score(cell, ox, oy)[start.kind];
          if (value > fine.score) fine = { cell, ox, oy, score: value, kind: start.kind };
        }
      }
    }
    return fine;
  };
  return candidates.map((start) => {
    const coarse = refine(start, [0.9925, 0.995, 0.9975, 1, 1.0025, 1.005, 1.0075], [-0.25, -0.125, 0, 0.125, 0.25]);
    return refine(coarse, [0.99875, 1, 1.00125], [-0.0625, 0, 0.0625]);
  });
}

// The most alignments a search can try in one call to detectRGBA: up to 11
// grids for each colour channel and layout in five views (upright, the three
// turns and straightened). Register bounds use this, not the number tried before the
// search stopped, so stopping early cannot make a bound look better.
export const MAX_SEARCH_TRIALS = 11 * 2 * 5 * BITS; // grids, channels, views, alignments (per layout searched)

// The layouts searched unless a caller asks for others: those the app has
// written. Searching a layout no copy uses only adds chances for a false
// match, and its readings can compete with the real one (the 0.4 benchmark
// found both: a chance CRC match in the 'cells' layout on an unmarked crop,
// and a whole-document read blocked by a rival 'cells' reading).
export const READ_LAYOUTS = ['pairs'];
const layoutsOf = (names) => (names ?? READ_LAYOUTS).map((n) => {
  if (!LAYOUTS[n]) throw new Error(`unknown layout ${n}`);
  return LAYOUTS[n];
});

function pick(found, trials, idCount, known, regTrials = trials) {
  // With a register, a register match decides. Its bound counts every
  // alignment that could be tried and every issued ID. Two different issued
  // IDs both matching is no answer.
  if (known) {
    const reg = found
      .filter((f) => f.method === 'ledger')
      .map((f) => ({ ...f, trials: regTrials, falseMatchBound: ledgerFalseMatchBound(f.p, regTrials, idCount) }))
      .filter((f) => f.falseMatchBound <= LEDGER_MAX_BOUND)
      .sort((a, b) => a.falseMatchBound - b.falseMatchBound || b.snr - a.snr);
    if (reg.length) return reg.some((f) => f.id !== reg[0].id) ? null : reg[0];
  }
  // Blind reads rest on the CRC. A blind read of an ID nobody issued needs
  // more signal (BLIND_MIN_SNR); without a register, two different IDs read
  // equally well is no answer.
  const ok = found.filter((f) => f.method === 'blind' && f.snr >= (known?.has(f.id) ? MIN_SNR : BLIND_MIN_SNR));
  if (!ok.length) return null;
  ok.sort((a, b) => b.snr - a.snr);
  const best = ok[0];
  if (ok.some((f) => f.id !== best.id && f.snr >= RIVAL_RATIO * best.snr)) return null;
  return { ...best, trials, falseMatchBound: blindFalseMatchBound(trials) };
}

/**
 * Reads a copy ID from a picture of a page or part of a page.
 * @param {{width,height,data}} input  RGBA
 * @param {object} [opts]
 * @param {string[]} [opts.knownIds]   issued copy IDs, enabling ledger-assisted matching
 * @param {boolean} [opts.rotations]   also try 90/270 degrees and deskewing (default true; 180 is always read, as a check)
 * @param {number} [opts.maxSide]      working resolution (default 1200)
 * @param {boolean} [opts.diagnostics] on no reading, return {id:null, maxSnr, trials} instead of null
 * @param {number} [opts.priorTrials]  alignments an earlier reader already tried on this item
 * @param {string[]} [opts.layouts]    tile layouts to search (default READ_LAYOUTS)
 * @returns {null | {id, method:'blind'|'ledger', distance, snr, feature, rotation, trials, falseMatchBound, p?}}
 */
export function detectRGBA(input, opts = {}) {
  const img = shrinkRGBA(input, opts.maxSide ?? 1200);
  const knownBits = opts.knownIds?.length
    ? opts.knownIds.filter((k) => /^[0-9A-F]{10}$/i.test(k)).map((k) => [k.toUpperCase(), idToBits(k.toUpperCase())])
    : null;
  const idCount = knownBits?.length ?? 0;
  const known = knownBits ? new Set(knownBits.map(([k]) => k)) : null;
  let trials = 0;
  let maxSnr = 0; // largest signal-to-noise seen on any grid, for calibration
  // opts.priorTrials: alignments already tried on the same item by an earlier
  // reader (traceFile reads a PDF with known geometry first), so the bound
  // covers both.
  const layouts = layoutsOf(opts.layouts);
  const regTrials = MAX_SEARCH_TRIALS * layouts.length + (opts.priorTrials ?? 0);

  const gather = (pic, rotation, feature, found) => {
    const delta = FEATURES[feature].delta;
    const ints = integrals(pic, feature);
    for (const L of layouts) {
      const unitDiff = makeUnitDiff(ints, L);
      for (const grid of searchGrids(unitDiff, pic.width, pic.height, delta, !!knownBits, L)) {
        trials += BITS;
        const { snr, out } = readings(collect(unitDiff, pic.width, pic.height, grid, delta, null, L), knownBits, delta);
        if (snr > maxSnr) maxSnr = snr;
        for (const r of out) found.push({ ...r, feature, rotation, cell: grid.cell, layout: L.name });
      }
    }
    return found;
  };

  // A blind reading is a 56-bit word that passes a 16-bit CRC, so each grid
  // and alignment tried passes by chance with probability 2^-16, and a page
  // read at the wrong orientation is structured enough to do so more often.
  // The benchmark found both: an exact misreading of a page turned half a
  // turn, and a weak chance match on a page turned a quarter turn, each
  // returned before the right orientation had been tried. So a search only
  // stops early on a strong reading of a registered (or, without a register,
  // any) ID; otherwise every orientation is read and pick() gives no answer
  // if two different IDs are read equally well.
  const views = new Map();
  const view = (pic, q) => {
    const key = `${pic === img ? 'img' : 'skew'}${q}`;
    if (!views.has(key)) views.set(key, q ? rotate90RGBA(pic, q) : pic);
    return views.get(key);
  };
  const strong = (g) =>
    g && (g.method === 'ledger' ? g.falseMatchBound <= STRONG_BOUND : g.snr >= STRONG_SNR && (!known || known.has(g.id)));
  const search = (pic, base, quarterTurns) => {
    for (const feature of ['chroma', 'luma']) {
      const found = [];
      let got = null;
      for (const pair of quarterTurns) {
        for (const q of pair) gather(view(pic, q), (base + q * 90) % 360, feature, found);
        got = pick(found, trials, idCount, known, regTrials);
        if (strong(got)) return got;
      }
      if (got) return got;
    }
    return null;
  };

  const finish = (got) => (got ? { ...got, maxSnr } : opts.diagnostics ? { id: null, maxSnr, trials } : null);
  const turns = opts.rotations === false ? [[0, 2]] : [[0, 2], [1, 3]];
  let got = search(img, 0, turns);
  if (got || opts.rotations === false) return finish(got);
  const skew = estimateSkew(img);
  if (Math.abs(skew) >= 0.2) got = search(rotateRGBA(img, skew), skew, [[0, 2]]);
  return finish(got);
}

/**
 * Reads a copy ID from whole-page renders whose scale is known (pages of a
 * PDF drawn at `pxPerPt`), adding the evidence of every page together.
 * @param {{width,height,data}[]} pages
 * @param {number} pxPerPt
 * @param {{knownIds?:string[], layouts?:string[]}} [opts]
 */
export const KNOWN_GRID_TRIALS = 2 * BITS; // colour channels, alignments (per layout searched)

export function detectKnownGrid(pages, pxPerPt, opts = {}) {
  const knownBits = opts.knownIds?.length
    ? opts.knownIds.filter((k) => /^[0-9A-F]{10}$/i.test(k)).map((k) => [k.toUpperCase(), idToBits(k.toUpperCase())])
    : null;
  const known = knownBits ? new Set(knownBits.map(([k]) => k)) : null;
  const cell = CELL_PT * pxPerPt;
  const layouts = layoutsOf(opts.layouts);
  for (const feature of ['chroma', 'luma']) {
    const delta = FEATURES[feature].delta;
    const found = [];
    for (const L of layouts) {
      let acc = null;
      for (const page of pages) {
        acc = collect(makeUnitDiff(integrals(page, feature), L), page.width, page.height, { cell, ox: 0, oy: 0 }, delta, acc, L);
      }
      if (!acc) return null;
      found.push(...readings(acc, knownBits, delta).out.map((r) => ({ ...r, feature, rotation: 0, cell, layout: L.name })));
    }
    const got = pick(found, BITS * layouts.length, knownBits?.length ?? 0, known, KNOWN_GRID_TRIALS * layouts.length);
    if (got) return got;
  }
  return null;
}

/** For tests only. */
export const _internal = { pick };
