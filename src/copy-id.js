// Copy IDs: 40 random bits, written as ten hexadecimal characters. Wherever a
// person or a text extractor reads one, it is shown with a check character
// after a hyphen: 7F3A9C21E0-5.
//
// The check character is Luhn mod 16 over the ten characters. It catches every
// single wrong character and almost every swap of two neighbours, so a
// mistyped or misread ID is reported as unreadable instead of being matched to
// a different recipient. The pixel watermark carries its own CRC-16 and does
// not use it. IDs written before version 0.4 have no check character and are
// still accepted.

const HEX = /^[0-9A-F]{10}$/;

/** The Luhn mod 16 check character for a ten-character copy ID. */
export function checkChar(id) {
  if (!HEX.test(id)) throw new Error('A copy ID is ten hexadecimal characters');
  let sum = 0;
  let factor = 2;
  for (let i = id.length - 1; i >= 0; i--) {
    const a = factor * parseInt(id[i], 16);
    sum += Math.floor(a / 16) + (a % 16);
    factor = factor === 2 ? 1 : 2;
  }
  return ((16 - (sum % 16)) % 16).toString(16).toUpperCase();
}

/** 7F3A9C21E0 -> 7F3A9C21E0-5 */
export const displayId = (id) => `${id}-${checkChar(id)}`;

/**
 * Finds copy IDs in extracted text ("Copy 7F3A9C21E0-5", "copy 7F3A9C21E0",
 * "Copy ID 7F3A9C21E0").
 * @returns {{id:string, checked:boolean, ok:boolean, text:string}[]}  ok is false when a check character is present and wrong
 */
export function findCopyIds(text) {
  const out = [];
  const re = /\bcopy(?: ID)?\s+([0-9A-F]{10})(?:-([0-9A-F]))?(?![0-9A-Za-z])/gi;
  for (const m of String(text).matchAll(re)) {
    const id = m[1].toUpperCase();
    const given = m[2]?.toUpperCase();
    out.push({ id, checked: !!given, ok: !given || given === checkChar(id), text: m[0] });
  }
  return out;
}

/**
 * Normalises an ID typed or pasted by a person: strips spaces, takes O for 0
 * and I or L for 1, and checks the check character when there is one.
 * @returns {{id:string|null, reason?:string}}
 */
export function parseTypedId(input) {
  const s = String(input).toUpperCase().replace(/\s+/g, '').replace(/^COPY(ID)?/, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const m = s.match(/^([0-9A-F]{10})(?:-?([0-9A-F]))?$/);
  if (!m) return { id: null, reason: 'A copy ID is ten characters, 0–9 and A–F, usually followed by a hyphen and one more character.' };
  if (m[2] && m[2] !== checkChar(m[1])) return { id: null, reason: 'The last character does not match the rest, so part of this ID is mistyped or misread.' };
  return { id: m[1] };
}
