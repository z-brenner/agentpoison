// Invisible copy ID for page images.
//
// The page is divided into a grid of cells. Cells are taken in side-by-side
// pairs, and each pair carries one bit: in one cell of the pair the blue
// channel of light pixels is lowered by a few levels out of 255, in the other
// it is left alone. Which side is lowered is the bit. A shift that small in
// blue is below what the eye picks up on white paper, and the cell edges are
// feathered so there is no outline to see.
//
// The 10-character copy ID (40 bits) plus a 16-bit checksum is written six
// times over, scattered across the page. To read it back, the average blue
// tint of each cell is measured and the two cells in each pair are compared.
// Because it relies on averages over large areas, it survives resizing,
// screenshots, and JPEG compression. It needs most of a full page to work: a
// crop of a few lines does not carry enough of the grid.
//
// This is a classical watermark, not a learned one like Google's SynthID. It
// is hidden from the eye, but someone who knows the scheme can remove it.

const COLS = 24;
const ROWS = 28;
const PAIRS = (COLS / 2) * ROWS; // 336
const BITS = 56; // 40 ID bits + 16 checksum bits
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

// Fixed, public layout: which bit each pair carries, and a mask that keeps
// the pattern irregular even for IDs with long runs of the same bit.
const BIT_OF_PAIR = (() => {
  const order = Array.from({ length: PAIRS }, (_, i) => i);
  const rand = prng(0x5a17c0de);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const map = new Uint8Array(PAIRS);
  order.forEach((pair, i) => (map[pair] = i % BITS));
  return map;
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

/** Writes the copy ID into the canvas. The change is not visible. */
export function embedWatermark(canvas, copyId) {
  const { width: W, height: H } = canvas;
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, W, H);
  const px = image.data;
  const bits = idToBits(copyId);

  const tinted = new Uint8Array(COLS * ROWS);
  for (let pair = 0; pair < PAIRS; pair++) {
    const row = Math.floor(pair / (COLS / 2));
    const col = (pair % (COLS / 2)) * 2;
    tinted[row * COLS + col + (bits[BIT_OF_PAIR[pair]] ? 0 : 1)] = 1;
  }

  const colOf = new Uint8Array(W);
  const strengthX = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = ((x + 0.5) / W) * COLS;
    colOf[x] = Math.min(COLS - 1, Math.floor(u));
    strengthX[x] = feather(u - Math.floor(u));
  }

  const rand = prng(parseInt(copyId.slice(0, 8), 16));
  for (let y = 0; y < H; y++) {
    const v = ((y + 0.5) / H) * ROWS;
    const row = Math.min(ROWS - 1, Math.floor(v));
    const strengthY = feather(v - Math.floor(v));
    let i = y * W * 4;
    for (let x = 0; x < W; x++, i += 4) {
      if (!tinted[row * COLS + colOf[x]]) continue;
      if (px[i] < LIGHT || px[i + 1] < LIGHT) continue;
      // Fractional amounts are spread over neighbouring pixels at random.
      const amount = Math.floor(DELTA * strengthX[x] * strengthY + rand());
      px[i + 2] = Math.max(0, px[i + 2] - amount);
    }
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * Looks for a copy ID in a canvas showing a full page, or the page image on
 * its own. Returns the ID, or null if none can be read.
 */
export function detectWatermark(source) {
  // Work on a copy no larger than 1400 px on its long side.
  const scale = Math.min(1, 1400 / Math.max(source.width, source.height));
  const W = Math.max(1, Math.round(source.width * scale));
  const H = Math.max(1, Math.round(source.height * scale));
  const work = document.createElement('canvas');
  work.width = W;
  work.height = H;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;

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
  const box = (table, x0, y0, x1, y1) =>
    table[y1 * stride + x1] - table[y0 * stride + x1] - table[y1 * stride + x0] + table[y0 * stride + x0];

  const tryRegion = (rx, ry, rw, rh) => {
    const cw = rw / COLS;
    const ch = rh / ROWS;
    const soft = new Float64Array(BITS);
    for (let pair = 0; pair < PAIRS; pair++) {
      const row = Math.floor(pair / (COLS / 2));
      const col = (pair % (COLS / 2)) * 2;
      const tint = [0, 0];
      let usable = true;
      for (let side = 0; side < 2; side++) {
        const x0 = Math.round(rx + (col + side + 0.25) * cw);
        const x1 = Math.round(rx + (col + side + 0.75) * cw);
        const y0 = Math.round(ry + (row + 0.25) * ch);
        const y1 = Math.round(ry + (row + 0.75) * ch);
        if (x0 < 0 || y0 < 0 || x1 > W || y1 > H || x1 <= x0 || y1 <= y0) {
          usable = false;
          break;
        }
        const n = box(count, x0, y0, x1, y1);
        if (n < 12) {
          usable = false;
          break;
        }
        tint[side] = box(sum, x0, y0, x1, y1) / n;
      }
      // Left cell bluer-deficient than right means the bit is 1.
      if (usable) soft[BIT_OF_PAIR[pair]] += Math.max(-DELTA, Math.min(DELTA, tint[1] - tint[0]));
    }
    const bits = Uint8Array.from(soft, (s) => (s > 0 ? 1 : 0));
    const id = bitsToId(bits);
    if (!id) return null;
    const strength = soft.reduce((a, s) => a + Math.abs(s), 0) / BITS;
    return { id, strength };
  };

  // The page image sits above a thin footer band and is centred, so try a
  // range of band sizes, plus small shifts to forgive a loosely cropped
  // screenshot. The checksum rejects wrong guesses.
  let best = null;
  for (let band = 0; band <= 0.032; band += 0.002) {
    for (const dx of [0, -0.008, 0.008]) {
      for (const dy of [0, -0.008, 0.008]) {
        const rw = W * (1 - band);
        const rh = H * (1 - band);
        const found = tryRegion(W * (band / 2 + dx), H * dy, rw, rh);
        if (found && (!best || found.strength > best.strength)) best = found;
      }
    }
  }
  return best && best.strength > 0.6 ? best.id : null;
}
