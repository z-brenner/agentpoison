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
//   Ledger-assisted: given the copy IDs the sender issued, a reading with up to
//   three wrong bits is matched to the nearest issued ID, with a computed
//   upper bound on the chance of a false match.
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
};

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
 * @param {{version?:1|2}} [opts]
 */
export function embedRGBA(img, copyId, pxPerPt, { version = 2 } = {}) {
  const { width: W, height: H, data: px } = img;
  const tint = TINT[version];
  const bits = idToBits(copyId);
  const cell = CELL_PT * pxPerPt;

  const tileCols = TILE_PAIRS * 2;
  const tinted = new Uint8Array(tileCols * TILE_ROWS);
  for (let row = 0; row < TILE_ROWS; row++) {
    for (let pair = 0; pair < TILE_PAIRS; pair++) {
      const bit = bits[BIT_AT[row * TILE_PAIRS + pair]];
      tinted[row * tileCols + pair * 2 + (bit ? 0 : 1)] = 1;
    }
  }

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
    const rowBase = (Math.floor(v) % TILE_ROWS) * tileCols;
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

function makePairDiff({ W, H, stride, sum, count }) {
  // Tint difference (right cell minus left cell, so a tinted left cell, which
  // means bit 1, is positive) for the pair whose left cell starts at (x, y). NaN if either cell has too few
  // light pixels.
  return (x, y, cell) => {
    const y0 = Math.round(y + 0.25 * cell);
    const y1 = Math.round(y + 0.75 * cell);
    const xa0 = Math.round(x + 0.25 * cell);
    const xa1 = Math.round(x + 0.75 * cell);
    const xb0 = Math.round(x + 1.25 * cell);
    const xb1 = Math.round(x + 1.75 * cell);
    if (xa0 < 0 || y0 < 0 || xb1 > W || y1 > H || xa1 <= xa0 || y1 <= y0) return NaN;
    const top = y0 * stride;
    const bottom = y1 * stride;
    const minPixels = Math.max(6, (xa1 - xa0) * (y1 - y0) * 0.3);
    const na = count[bottom + xa1] - count[top + xa1] - count[bottom + xa0] + count[top + xa0];
    if (na < minPixels) return NaN;
    const nb = count[bottom + xb1] - count[top + xb1] - count[bottom + xb0] + count[top + xb0];
    if (nb < minPixels) return NaN;
    const a = (sum[bottom + xa1] - sum[top + xa1] - sum[bottom + xa0] + sum[top + xa0]) / na;
    const b = (sum[bottom + xb1] - sum[top + xb1] - sum[bottom + xb0] + sum[top + xb0]) / nb;
    return b - a;
  };
}

/** Soft evidence for one grid: per alignment ("phase") and bit, the sum, square sum and count of votes. */
function collect(pairDiff, W, H, { cell, ox, oy }, delta, acc) {
  const P = BITS; // phases: TILE_ROWS * TILE_PAIRS alignments
  const soft = acc?.soft ?? new Float64Array(P * BITS);
  const sq = acc?.sq ?? new Float64Array(BITS); // per tile position, phase-independent
  const cnt = acc?.cnt ?? new Float64Array(BITS);
  const posSum = acc?.posSum ?? new Float64Array(BITS);
  let row = 0;
  for (let y = oy; y + cell <= H; y += cell, row++) {
    let pair = 0;
    for (let x = ox; x + 2 * cell <= W; x += 2 * cell, pair++) {
      const d = pairDiff(x, y, cell);
      if (d !== d) continue;
      const v = Math.max(-2 * delta, Math.min(2 * delta, d));
      const pos = (row % TILE_ROWS) * TILE_PAIRS + (pair % TILE_PAIRS);
      sq[pos] += v * v;
      cnt[pos]++;
      posSum[pos] += v;
      for (let b = 0; b < TILE_ROWS; b++) {
        const r = ((row + b) % TILE_ROWS) * TILE_PAIRS;
        for (let a = 0; a < TILE_PAIRS; a++) {
          soft[(b * TILE_PAIRS + a) * BITS + BIT_AT[r + ((pair + a) % TILE_PAIRS)]] += v;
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
  if (n < BITS) return { snr: 0, out: [] };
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
    if (knownBits) {
      for (const [kid, kb] of knownBits) {
        let dist = 0;
        for (let i = 0; i < BITS && dist <= LEDGER_RADIUS; i++) dist += kb[i] !== bits[i];
        if (dist <= LEDGER_RADIUS) out.push({ id: kid, method: 'ledger', distance: dist, snr, phase });
      }
    }
  }
  return { snr, out };
}

export const LEDGER_RADIUS = 3;
// Minimum signal-to-noise for an answer. This screens out weak, noisy grids;
// it is NOT what keeps unmarked pictures from producing a reading. Measured in
// the benchmark, unmarked pages with tables and rules reach a grid SNR of 26
// (median 2.5), while weakly marked crops read at 1.7-2.3. The guard against
// false readings is the CRC-16 (blind) or the ledger distance (assisted),
// whose bounds are computed below and reported with every reading.
export const MIN_SNR = 1.6;
// A reading at least this strong ends the orientation search early.
const STRONG_SNR = 4;
// A blind reading of an ID that is not in the register rests on the CRC alone,
// and a full search tries a few thousand grids and alignments, so chance
// matches occur; the benchmark saw them at signal-to-noise 1.6-1.9 on pages
// whose mark had been destroyed. Such readings need at least this much signal.
// (About 5% of correct blind reads in the benchmark were weaker; with a
// register they are still matched.)
export const BLIND_MIN_SNR = 2.5;

function binom(n, k) {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * Upper bound on the probability that unmarked input yields a false ledger
 * match, by a union bound over every alignment tried, assuming bits read from
 * unmarked input are uniformly random. trials × ids × V(56, r) / 2^56.
 */
export function ledgerFalseMatchBound(trials, ids, radius = LEDGER_RADIUS) {
  let v = 0;
  for (let k = 0; k <= radius; k++) v += binom(BITS, k);
  return Math.min(1, (trials * ids * v) / 2 ** BITS);
}

/** Same bound for a blind read: an alignment passes the CRC-16 by chance with probability 2^-16. */
export function blindFalseMatchBound(trials) {
  return Math.min(1, trials / 2 ** 16);
}

function searchGrids(pairDiff, W, H, delta) {
  const maxPairs = Math.ceil(W / 16) + 2;
  const maxRows = Math.ceil(H / 8) + 2;
  const grid = new Float32Array(maxPairs * maxRows);
  const score = (cell, ox, oy) => {
    let rows = 0;
    let pairs = 0;
    let total = 0;
    let n = 0;
    for (let y = oy; y + cell <= H; y += cell, rows++) {
      let p = 0;
      for (let x = ox; x + 2 * cell <= W; x += 2 * cell, p++) {
        const d = pairDiff(x, y, cell);
        const v = d === d ? Math.max(-2 * delta, Math.min(2 * delta, d)) : NaN;
        grid[rows * maxPairs + p] = v;
        if (v === v) {
          total += Math.abs(v);
          n++;
        }
      }
      pairs = p;
    }
    const contrast = n >= BITS / 2 ? total / n : 0;
    let agree = 0;
    let m = 0;
    for (let r = 0; r < rows; r++) {
      for (let p = 0; p < pairs; p++) {
        const v = grid[r * maxPairs + p];
        if (v !== v) continue;
        if (p + TILE_PAIRS < pairs) {
          const w = grid[r * maxPairs + p + TILE_PAIRS];
          if (w === w) {
            agree += v * w;
            m++;
          }
        }
        if (r + TILE_ROWS < rows) {
          const w = grid[(r + TILE_ROWS) * maxPairs + p];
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
  const maxCell = Math.min(90, Math.min(W / (TILE_PAIRS * 2), H / 3));
  for (let cell = 8; cell <= maxCell; cell *= 1.01) {
    // Half-cell steps: the sampled window is the middle half of each cell, so
    // it stays inside the cell when the true origin is up to a quarter off.
    for (let ox = 0; ox < 2 * cell; ox += cell / 2) {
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

  // Sharpen each candidate's cell size and position.
  // Sharpen each candidate's cell size and position: a coarse pass, then a
  // finer one around the best point.
  const refine = (start, scales, offsets) => {
    let fine = start;
    for (const k of scales) {
      const cell = start.cell * k;
      for (const dx of offsets) {
        for (const dy of offsets) {
          const ox = (((start.ox + dx * cell) % (2 * cell)) + 2 * cell) % (2 * cell);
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

function pick(found, trials, idCount, known) {
  // Prefer an exact blind read; then the closest ledger match. Ties on
  // different IDs are ambiguous and give no answer. With a register, readings
  // of registered IDs win over a blind read of an ID nobody issued.
  let ok = found.filter((f) => f.snr >= (f.method === 'blind' && !known?.has(f.id) ? BLIND_MIN_SNR : MIN_SNR));
  if (known) {
    const registered = ok.filter((f) => known.has(f.id));
    if (registered.length) ok = registered;
  }
  if (!ok.length) return null;
  ok.sort((a, b) => a.distance - b.distance || b.snr - a.snr);
  const best = ok[0];
  const rival = ok.find((f) => f.id !== best.id && f.distance <= best.distance);
  if (rival) return null;
  const blind = best.method === 'blind';
  return {
    ...best,
    trials,
    falseMatchBound: blind ? blindFalseMatchBound(trials) : ledgerFalseMatchBound(trials, idCount),
  };
}

/**
 * Reads a copy ID from a picture of a page or part of a page.
 * @param {{width,height,data}} input  RGBA
 * @param {object} [opts]
 * @param {string[]} [opts.knownIds]   issued copy IDs, enabling ledger-assisted matching
 * @param {boolean} [opts.rotations]   also try 90/270 degrees and deskewing (default true; 180 is always read, as a check)
 * @param {number} [opts.maxSide]      working resolution (default 1200)
 * @param {boolean} [opts.diagnostics] on no reading, return {id:null, maxSnr, trials} instead of null
 * @returns {null | {id, method:'blind'|'ledger', distance, snr, feature, rotation, trials, falseMatchBound}}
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

  const gather = (pic, rotation, feature, found) => {
    const delta = FEATURES[feature].delta;
    const ints = integrals(pic, feature);
    const pairDiff = makePairDiff(ints);
    for (const grid of searchGrids(pairDiff, pic.width, pic.height, delta)) {
      trials += BITS;
      const { snr, out } = readings(collect(pairDiff, pic.width, pic.height, grid, delta), knownBits, delta);
      if (snr > maxSnr) maxSnr = snr;
      for (const r of out) found.push({ ...r, feature, rotation, cell: grid.cell });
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
  const strong = (g) => g && g.snr >= STRONG_SNR && (!known || known.has(g.id));
  const search = (pic, base, quarterTurns) => {
    for (const feature of ['chroma', 'luma']) {
      const found = [];
      let got = null;
      for (const pair of quarterTurns) {
        for (const q of pair) gather(view(pic, q), (base + q * 90) % 360, feature, found);
        got = pick(found, trials, idCount, known);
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
 * @param {{knownIds?:string[]}} [opts]
 */
export function detectKnownGrid(pages, pxPerPt, opts = {}) {
  const knownBits = opts.knownIds?.length
    ? opts.knownIds.filter((k) => /^[0-9A-F]{10}$/i.test(k)).map((k) => [k.toUpperCase(), idToBits(k.toUpperCase())])
    : null;
  const cell = CELL_PT * pxPerPt;
  for (const feature of ['chroma', 'luma']) {
    const delta = FEATURES[feature].delta;
    let acc = null;
    for (const page of pages) {
      acc = collect(makePairDiff(integrals(page, feature)), page.width, page.height, { cell, ox: 0, oy: 0 }, delta, acc);
    }
    if (!acc) return null;
    const got = pick(
      readings(acc, knownBits, delta).out.map((r) => ({ ...r, feature, rotation: 0, cell })),
      BITS,
      knownBits?.length ?? 0,
      knownBits ? new Set(knownBits.map(([k]) => k)) : null,
    );
    if (got) return got;
  }
  return null;
}

/** For tests only. */
export const _internal = { pick };
