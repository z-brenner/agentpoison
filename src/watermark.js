// Invisible copy ID for page images.
//
// How it is written
//   The page is covered by a grid of square cells, a quarter inch on a side.
//   Cells are taken in side-by-side pairs, and each pair carries one bit: in
//   one cell of the pair the blue channel of light pixels is lowered by a
//   level or two out of 255, in the other it is left alone. Which side is
//   lowered is the bit. A shift that small in blue is below what the eye
//   picks up on white paper, and cell edges are feathered so there is no
//   outline to see.
//
//   The 10-character copy ID (40 bits) plus a 16-bit checksum fills a tile of
//   7 pairs by 8 rows, 3.5 by 2 inches. The same tile is repeated across the
//   whole page, about thirteen times on a letter page.
//
// How it is read
//   Nothing about the picture is assumed: not its size, not where the page
//   sits in it, not how much of the page it shows. The reader tries a range
//   of cell sizes and grid positions and keeps the ones where pairs one tile
//   apart agree with each other, which is the signature of the repetition. It
//   then tries each way the tile could be lined up and accepts the one whose
//   checksum is right. Repeating one tile to recover position after cropping
//   is the standard approach in the watermarking literature.
//
//   Because it works on averages over cells, it survives resizing,
//   screenshots, and JPEG compression, and because the tile repeats, it can
//   be read from part of a page as long as roughly one tile's worth is shown.
//   It does not handle rotation or photographs taken at an angle.
//
// This is a classical watermark, not a learned one like Google's SynthID. It
// is hidden from the eye, but someone who knows the scheme can remove it.

const CELL_PT = 18; // cell size in points (1/72 inch)
const TILE_PAIRS = 7; // pairs across one tile
const TILE_ROWS = 8; // rows down one tile
const BITS = TILE_PAIRS * TILE_ROWS; // 56 = 40 ID bits + 16 checksum bits
const DELTA = 1.5; // blue levels removed in a tinted cell, on average
const LIGHT = 200; // only pixels at least this bright in red and green are used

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

// Fixed, public layout: which bit each position in the tile carries, and a
// mask that keeps the pattern irregular even for IDs with long runs.
const BIT_AT = (() => {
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

function idToBits(copyId) {
  const bytes = new Uint8Array(7);
  for (let i = 0; i < 5; i++) bytes[i] = parseInt(copyId.slice(i * 2, i * 2 + 2), 16);
  const crc = crc16(bytes.subarray(0, 5));
  bytes[5] = crc >> 8;
  bytes[6] = crc & 0xff;
  const bits = new Uint8Array(BITS);
  for (let i = 0; i < BITS; i++) bits[i] = ((bytes[i >> 3] >> (7 - (i & 7))) & 1) ^ MASK[i];
  return bits;
}

function bitsToId(bits) {
  const bytes = new Uint8Array(7);
  for (let i = 0; i < BITS; i++) bytes[i >> 3] |= (bits[i] ^ MASK[i]) << (7 - (i & 7));
  const crc = (bytes[5] << 8) | bytes[6];
  if (crc16(bytes.subarray(0, 5)) !== crc) return null;
  return Array.from(bytes.subarray(0, 5), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// Position within a cell (0..1) to strength (0..1): full in the middle,
// fading out over the outer fifth on each side.
function feather(t) {
  const edge = 0.2;
  const d = Math.min(t, 1 - t);
  return d >= edge ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * d) / edge);
}

/**
 * Writes the copy ID into the canvas. The change is not visible.
 * @param {HTMLCanvasElement} canvas  the page image
 * @param {string} copyId             ten hex characters
 * @param {number} pxPerPt            canvas pixels per point (dpi / 72)
 */
export function embedWatermark(canvas, copyId, pxPerPt) {
  const { width: W, height: H } = canvas;
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, W, H);
  const px = image.data;
  const bits = idToBits(copyId);
  const cell = CELL_PT * pxPerPt;

  // Which cells of one tile are tinted.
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

  const rand = prng(parseInt(copyId.slice(0, 8), 16));
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / cell;
    const rowBase = (Math.floor(v) % TILE_ROWS) * tileCols;
    const strengthY = feather(v - Math.floor(v));
    let i = y * W * 4;
    for (let x = 0; x < W; x++, i += 4) {
      if (!tinted[rowBase + colOf[x]]) continue;
      if (px[i] < LIGHT || px[i + 1] < LIGHT) continue;
      // Fractional amounts are spread over neighbouring pixels at random.
      const amount = Math.floor(DELTA * strengthX[x] * strengthY + rand());
      px[i + 2] = Math.max(0, px[i + 2] - amount);
    }
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * Looks for a copy ID in a picture of a page or part of a page.
 * Returns the ID, or null if none can be read.
 */
export function detectWatermark(source) {
  // Work on a copy no larger than 1600 px on its long side.
  const shrink = Math.min(1, 1600 / Math.max(source.width, source.height));
  const W = Math.max(1, Math.round(source.width * shrink));
  const H = Math.max(1, Math.round(source.height * shrink));
  const work = document.createElement('canvas');
  work.width = W;
  work.height = H;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  work.width = work.height = 0;

  // Running totals, so the average tint of any rectangle is four lookups.
  const stride = W + 1;
  const sum = new Float64Array(stride * (H + 1));
  const count = new Float64Array(stride * (H + 1));
  for (let y = 0; y < H; y++) {
    let rowSum = 0;
    let rowCount = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (px[i] >= LIGHT && px[i + 1] >= LIGHT) {
        rowSum += px[i + 2] - (px[i] + px[i + 1]) / 2;
        rowCount++;
      }
      const at = (y + 1) * stride + x + 1;
      sum[at] = sum[at - stride] + rowSum;
      count[at] = count[at - stride] + rowCount;
    }
  }

  // Tint difference (right cell minus left cell) for the pair whose left
  // cell starts at (x, y). NaN if either cell has too few light pixels.
  const pairDiff = (x, y, cell) => {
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

  // Two ways to score a cell size and grid position.
  //   repeat: pairs one tile apart carry the same bit, so their differences
  //     agree in sign when the grid is lined up. Random noise does not, and
  //     averages away. This is the stronger test, but it needs the picture
  //     to show more than one tile across or down.
  //   contrast: when the grid is lined up, every pair differs by about
  //     DELTA. Works on smaller crops, but noise inflates it.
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
        const v = d === d ? Math.max(-2 * DELTA, Math.min(2 * DELTA, d)) : NaN;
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

  // Stage 1: coarse search over cell size and grid position.
  const byRepeat = [];
  const byContrast = [];
  const minCell = 8;
  const maxCell = Math.min(90, Math.min(W / (TILE_PAIRS * 2), H / 3));
  for (let cell = minCell; cell <= maxCell; cell *= 1.01) {
    for (let ox = 0; ox < 2 * cell; ox += cell / 4) {
      for (let oy = 0; oy < cell; oy += cell / 4) {
        const sc = score(cell, ox, oy);
        if (sc.repeat > 0.1 * DELTA * DELTA) byRepeat.push({ cell, ox, oy, score: sc.repeat, kind: 'repeat' });
        if (sc.contrast > 0.25 * DELTA) byContrast.push({ cell, ox, oy, score: sc.contrast, kind: 'contrast' });
      }
    }
  }
  const distinct = (list, limit) => {
    list.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const c of list) {
      const near = kept.some(
        (k) =>
          Math.abs(k.cell / c.cell - 1) < 0.006 &&
          Math.abs(k.ox - c.ox) < c.cell / 3 &&
          Math.abs(k.oy - c.oy) < c.cell / 3,
      );
      if (!near) kept.push(c);
      if (kept.length >= limit) break;
    }
    return kept;
  };
  const candidates = [...distinct(byRepeat, 6), ...distinct(byContrast, 5)];

  // Stage 2: sharpen the best few, then line up the tile and check the sum.
  const decode = ({ cell, ox, oy }) => {
    const soft = new Float64Array(BITS * BITS);
    let row = 0;
    for (let y = oy; y + cell <= H; y += cell, row++) {
      let pair = 0;
      for (let x = ox; x + 2 * cell <= W; x += 2 * cell, pair++) {
        const d = pairDiff(x, y, cell);
        if (d !== d) continue;
        const v = Math.max(-2 * DELTA, Math.min(2 * DELTA, d));
        // Add this pair's vote under every possible tile alignment.
        for (let b = 0; b < TILE_ROWS; b++) {
          const r = ((row + b) % TILE_ROWS) * TILE_PAIRS;
          for (let a = 0; a < TILE_PAIRS; a++) {
            soft[(b * TILE_PAIRS + a) * BITS + BIT_AT[r + ((pair + a) % TILE_PAIRS)]] += v;
          }
        }
      }
    }
    let best = null;
    const bits = new Uint8Array(BITS);
    for (let phase = 0; phase < BITS; phase++) {
      let strength = 0;
      for (let i = 0; i < BITS; i++) {
        const s = soft[phase * BITS + i];
        bits[i] = s > 0 ? 1 : 0;
        strength += Math.abs(s);
      }
      const id = bitsToId(bits);
      if (id && (!best || strength > best.strength)) best = { id, strength: strength / BITS };
    }
    return best;
  };

  let answer = null;
  for (const start of candidates) {
    let fine = start;
    for (const k of [0.9925, 0.995, 0.9975, 1, 1.0025, 1.005, 1.0075]) {
      const cell = start.cell * k;
      for (let dx = -0.25; dx <= 0.25; dx += 0.0625) {
        for (let dy = -0.25; dy <= 0.25; dy += 0.0625) {
          const ox = (((start.ox + dx * cell) % (2 * cell)) + 2 * cell) % (2 * cell);
          const oy = (((start.oy + dy * cell) % cell) + cell) % cell;
          const value = score(cell, ox, oy)[start.kind];
          if (value > fine.score) fine = { cell, ox, oy, score: value, kind: start.kind };
        }
      }
    }
    const found = decode(fine);
    if (found && found.strength > DELTA && (!answer || found.strength > answer.strength)) answer = found;
  }
  return answer ? answer.id : null;
}
