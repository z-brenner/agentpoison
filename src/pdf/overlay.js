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
// Each cell is drawn with its corners cut by 0.6 pt instead of as a plain
// rectangle. MuPDF's text extraction (and so pymupdf4llm, a common feed for
// language models) reads a filled rectangle over text as a highlighter mark
// and splits words at its edges; the benchmark found hundreds of such false
// highlights on the interrogatories fixture, and none with cut corners. The
// change is invisible and does not affect the copy-ID reading.
//
// The notice is invisible text (rendering mode 3), also an artifact. Text
// extractors pick it up; it puts no ink on the page.

import { PDFName, PDFNumber, StandardFonts, PDFArray } from '@cantoo/pdf-lib';
import { CELL_PT, tilePattern } from '../watermark-core.js';
import { printable, wrap } from './text.js';

// Levels removed from white paper, per channel. Whole levels round cleanly in
// 8-bit renderers (255 -> 253, 253, 252) and give both a colour signal (blue
// against red and green) and a brightness signal. 2, 2, 3 since version 0.5;
// 0.3 and 0.4 used 1, 1, 3. The more neutral grey has the lower perceptual
// difference (mean CIEDE2000 0.66-0.69 against 1.03-1.07) and twice the
// brightness signal, so greyscale and heavy JPEG read better with the
// register; the colour signal is half, so blind reads of small colour crops
// read worse (docs/error-rates.md, section 3). The reader reads both.
export const VECTOR_TINT = { r: 2, g: 2, b: 3 };
// 'pairs' (3.5 x 2 in tile). The shorter 'cells' tile (2 x 1.75 in) is
// neither written nor read by default; it is kept for the benchmark, where it
// read worse than 'pairs' and its blind readings returned wrong IDs
// (docs/error-rates.md, section 3).
export const DEFAULT_LAYOUT = 'pairs';
const INSET = 0.08; // fraction of the cell left untinted on each side
const CHAMFER = 0.6; // points cut from each cell corner (see above)

const n = (x) => (Math.round(x * 1000) / 1000).toString();

/**
 * Tinted cells for one page, as rectangles in the page's visual space (points
 * from top left). layout: 'pairs' (what the app writes) or 'cells' (tested
 * for 0.4, not shipped); see watermark-core.js.
 */
export function tintedCells(copyId, width, height, layout = DEFAULT_LAYOUT) {
  const { tinted, cols, rows } = tilePattern(copyId, layout);
  const cells = [];
  for (let row = 0; row * CELL_PT < height; row++) {
    for (let col = 0; col * CELL_PT < width; col++) {
      if (!tinted[(row % rows) * cols + (col % cols)]) continue;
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

/**
 * The matrix taking visual space (points from the top left of the displayed
 * page, y downwards) to user space; the same mapping as toUser, for points.
 */
function visualMatrix(box, rotation) {
  const [x0, y0, x1, y1] = box;
  switch (rotation) {
    case 90:
      return [0, 1, 1, 0, x0, y0];
    case 180:
      return [-1, 0, 0, 1, x1, y0];
    case 270:
      return [0, -1, -1, 0, x1, y1];
    default:
      return [1, 0, 0, -1, x0, y1];
  }
}

/**
 * Content stream drawing every cell of a visW x visH page, in visual space,
 * with cut corners, as ONE path. One path matters: PDFium composites a
 * Multiply-blended object over a backdrop cut to that object's bounding box,
 * and with many small objects the glyphs crossing their edges come out a
 * fraction of a pixel off (measured: 37 dB against 47 dB for one path).
 */
function pageCells(copyId, visW, visH, layout, tint) {
  const c = (lv) => n(1 - lv / 255);
  const ops = [`${c(tint.r)} ${c(tint.g)} ${c(tint.b)} rg`];
  for (const [x, y, w, h] of tintedCells(copyId, visW, visH, layout)) {
    const k = Math.min(CHAMFER, w / 4, h / 4);
    ops.push(
      `${n(x + k)} ${n(y)} m ${n(x + w - k)} ${n(y)} l ${n(x + w)} ${n(y + k)} l ${n(x + w)} ${n(y + h - k)} l ` +
        `${n(x + w - k)} ${n(y + h)} l ${n(x + k)} ${n(y + h)} l ${n(x)} ${n(y + h - k)} l ${n(x)} ${n(y + k)} l h`,
    );
  }
  ops.push('f');
  return ops.join('\n') + '\n';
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
 * @param {'cells'|'pairs'} [o.layout]
 * @param {{r:number,g:number,b:number}} [o.tint]  levels below white
 * @returns {Promise<{noticeLines: string[][]}>} the notice text placed on each page
 */
export async function addOverlay(doc, { copyId, notice, shortNotice, mark = true, layout = DEFAULT_LAYOUT, tint = VECTOR_TINT }) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const gs = doc.context.register(doc.context.obj({ Type: 'ExtGState', BM: 'Multiply', ca: 1, CA: 1 }));
  // The cells of a page, as a form shared by every page of the same size, so
  // a long document stores them once per page size.
  const forms = new Map();
  const cellsForm = (visW, visH) => {
    const key = `${n(visW)}x${n(visH)}`;
    if (!forms.has(key)) {
      forms.set(key, doc.context.register(
        doc.context.flateStream(pageCells(copyId, visW, visH, layout, tint), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, visW, visH] }),
      ));
    }
    return forms.get(key);
  };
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
      const formName = page.node.newXObject('APcells', cellsForm(visW, visH));
      // clip to the visible page, then work in visual space
      ops.push(`${n(box[0])} ${n(box[1])} ${n(userW)} ${n(userH)} re W n`, `/${gsName.decodeText()} gs`);
      ops.push(`${visualMatrix(box, rotation).map(n).join(' ')} cm`, `/${formName.decodeText()} Do`);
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

export const _internal = { toUser, visualMatrix, PDFArray, PDFName, PDFNumber };
