// Adds the copy ID and the AI notice to the pages of an existing PDF without
// redrawing them, so text, tags, links, form fields and vector sharpness all
// survive.
//
// The copy ID is the same cell pattern as the image watermark
// (watermark-core.js), drawn as vector rectangles in "Multiply" blend mode
// with a colour a level or two below white. Multiply darkens what is under it
// in proportion to its brightness: white paper drops by those one or two
// levels, black text is unchanged. It is drawn on top of the page so filled
// backgrounds and scanned images carry it too, and it is marked as an
// artifact so screen readers and tagged-PDF tools skip it.
//
// The notice is invisible text (rendering mode 3), also an artifact. Text
// extractors pick it up; it puts no ink on the page.

import { PDFName, PDFNumber, StandardFonts, PDFArray } from '@cantoo/pdf-lib';
import { CELL_PT, TILE_PAIRS, TILE_ROWS, BIT_AT, idToBits } from '../watermark-core.js';
import { printable, wrap } from './text.js';

// Levels removed from white paper, per channel. Whole levels round cleanly in
// 8-bit renderers (255 -> 254, 254, 252) and give both a colour and a
// brightness signal, like the image watermark's v2 tint. Blue 3 rather than 2
// after the benchmark: the colour signal had been a third weaker than the
// image watermark's, with visibility to spare (docs/benchmark-results.md).
export const VECTOR_TINT = { r: 1, g: 1, b: 3 };
const INSET = 0.08; // fraction of the cell left untinted on each side

const n = (x) => (Math.round(x * 1000) / 1000).toString();

/** Tinted cells for one page, as rectangles in the page's visual space (points from top left). */
export function tintedCells(copyId, width, height) {
  const bits = idToBits(copyId);
  const cells = [];
  const tileCols = TILE_PAIRS * 2;
  for (let row = 0; row * CELL_PT < height; row++) {
    for (let col = 0; col * CELL_PT < width; col++) {
      const pair = Math.floor((col % tileCols) / 2);
      const bit = bits[BIT_AT[(row % TILE_ROWS) * TILE_PAIRS + pair]];
      const left = col % 2 === 0;
      if (bit ? !left : left) continue; // bit 1: left cell tinted
      const x = col * CELL_PT + INSET * CELL_PT;
      const y = row * CELL_PT + INSET * CELL_PT;
      const s = CELL_PT * (1 - 2 * INSET);
      cells.push([x, y, Math.min(s, width - x), Math.min(s, height - y)]);
    }
  }
  return cells.filter(([, , w, h]) => w > 0 && h > 0);
}

/** Maps a visual-space rectangle (from top left of the displayed page) to user space. */
function toUser([vx, vy, w, h], box, rotation) {
  const [x0, y0, x1, y1] = box;
  switch (rotation) {
    case 90:
      return [x0 + vy, y0 + vx, h, w];
    case 180:
      return [x1 - vx - w, y0 + vy, w, h];
    case 270:
      return [x1 - vy - h, y1 - vx - w, h, w];
    default:
      return [x0 + vx, y1 - vy - h, w, h];
  }
}

function pageBox(page) {
  const b = page.getCropBox();
  return [b.x, b.y, b.x + b.width, b.y + b.height];
}

/**
 * @param {import('@cantoo/pdf-lib').PDFDocument} doc
 * @param {object} o
 * @param {string} o.copyId
 * @param {string} o.notice       full notice, for the first and last page
 * @param {string} o.shortNotice  for the pages between
 * @param {boolean} [o.mark]      draw the copy ID pattern (default true)
 * @returns {Promise<{noticeLines: string[][]}>} the notice text placed on each page
 */
export async function addOverlay(doc, { copyId, notice, shortNotice, mark = true }) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const gs = doc.context.register(doc.context.obj({ Type: 'ExtGState', BM: 'Multiply', ca: 1, CA: 1 }));
  const pages = doc.getPages();
  const fullText = printable(notice, font);
  const shortText = printable(shortNotice, font);
  const placed = [];
  const SIZE = 6;
  const MARGIN = 36;

  pages.forEach((page, i) => {
    page.node.normalize();
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const box = pageBox(page);
    const userW = box[2] - box[0];
    const userH = box[3] - box[1];
    const [visW, visH] = rotation === 90 || rotation === 270 ? [userH, userW] : [userW, userH];
    const gsName = page.node.newExtGState('APmark', gs);
    const fontName = page.node.newFontDictionary('APnote', font.ref);

    const ops = ['Q', '/Artifact BMC', 'q'];
    if (mark) {
      const c = (lv) => n(1 - lv / 255);
      ops.push(`/${gsName.decodeText()} gs`, `${c(VECTOR_TINT.r)} ${c(VECTOR_TINT.g)} ${c(VECTOR_TINT.b)} rg`);
      for (const cell of tintedCells(copyId, visW, visH)) {
        const [x, y, w, h] = toUser(cell, box, rotation);
        ops.push(`${n(x)} ${n(y)} ${n(w)} ${n(h)} re`);
      }
      ops.push('f');
    }
    ops.push('Q', 'q');
    const lines = wrap(i === 0 || i === pages.length - 1 ? fullText : shortText, font, SIZE, Math.max(72, userW - 2 * MARGIN));
    ops.push('BT', '3 Tr', `/${fontName.decodeText()} ${SIZE} Tf`, `${n(SIZE * 1.25)} TL`, `${n(box[0] + MARGIN)} ${n(box[3] - MARGIN)} Td`);
    for (const line of lines) ops.push(`${font.encodeText(line).toString()} Tj T*`);
    ops.push('ET', 'Q', 'EMC');
    placed.push(lines);

    const start = doc.context.register(doc.context.flateStream('q\n'));
    const end = doc.context.register(doc.context.flateStream(ops.join('\n') + '\n'));
    page.node.wrapContentStreams(start, end);
  });
  return { noticeLines: placed };
}

export const _internal = { toUser, PDFArray, PDFName, PDFNumber };
