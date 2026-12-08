// Invisible copy ID: canvas adapter over watermark-core.js, which holds the
// scheme, its limits and the reading statistics.

import { embedRGBA, detectRGBA, detectKnownGrid } from './watermark-core.js';

export { MIN_SNR, LEDGER_MAX_BOUND, KNOWN_GRID_TRIALS, ledgerFalseMatchBound, blindFalseMatchBound } from './watermark-core.js';

function pixels(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return { ctx, img: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}

/**
 * Writes the copy ID into a rendered page.
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas
 * @param {string} copyId   ten hex characters
 * @param {number} pxPerPt  canvas pixels per PDF point (dpi / 72)
 * @param {{version?:1|2}} [opts]
 */
export function embedWatermark(canvas, copyId, pxPerPt, opts = {}) {
  const { ctx, img } = pixels(canvas);
  embedRGBA(img, copyId, pxPerPt, opts);
  ctx.putImageData(img, 0, 0);
}

/**
 * Reads a copy ID from a picture of unknown scale and position.
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas
 * @param {{knownIds?:string[], rotations?:boolean}} [opts]
 * @returns {null | {id, method, distance, snr, feature, rotation, trials, falseMatchBound}}
 */
export function detectWatermark(canvas, opts = {}) {
  return detectRGBA(pixels(canvas).img, opts);
}

/**
 * Reads a copy ID from PDF pages rendered at a known scale, pooling pages.
 * @param {(HTMLCanvasElement|OffscreenCanvas)[]} canvases
 * @param {number} pxPerPt
 * @param {{knownIds?:string[]}} [opts]
 */
export function detectWatermarkPages(canvases, pxPerPt, opts = {}) {
  return detectKnownGrid(
    canvases.map((c) => pixels(c).img),
    pxPerPt,
    opts,
  );
}
