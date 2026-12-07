// Text helpers shared by the page builders.

/**
 * The built-in PDF fonts cover Western European characters only (WinAnsi).
 * Swap anything else for a close stand-in so one unusual character cannot
 * stop a file from being written.
 */
export function printable(text, font) {
  const swaps = {
    '‘': "'",
    '’': "'",
    '“': '"',
    '”': '"',
    '–': '-',
    '—': '-',
    ' ': ' ',
    '…': '...',
  };
  const known = new Set(font.getCharacterSet());
  let out = '';
  for (const ch of String(text).replace(/\s+/g, ' ')) {
    const c = swaps[ch] ?? ch;
    out += known.has(c.codePointAt(0)) ? c : '?';
  }
  return out.trim();
}

export function wrap(text, font, size, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const trial = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(trial, size) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = trial;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Breaks a long unbroken token (a fingerprint, say) so `wrap` can fit it. */
export function breakable(token, every = 24) {
  const out = [];
  for (let i = 0; i < token.length; i += every) out.push(token.slice(i, i + every));
  return out.join(' ');
}
