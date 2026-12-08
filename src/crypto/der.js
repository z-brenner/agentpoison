// Minimal ASN.1 DER reader and writer.
//
// Only what certificate import and CMS EnvelopedData construction need. The
// reader also accepts BER indefinite lengths, because some mail clients write
// S/MIME signatures that way; everything this project writes is strict DER.

export const TAG = {
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8: 0x0c,
  PRINTABLE: 0x13,
  T61: 0x14,
  IA5: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  BMP: 0x1e,
  SEQUENCE: 0x30,
  SET: 0x31,
};

export class DerError extends Error {}

/**
 * Parses one TLV starting at `offset`.
 * @returns {{tag:number, constructed:boolean, cls:number, num:number,
 *   start:number, contentStart:number, end:number, indefinite:boolean,
 *   bytes:Uint8Array, content:Uint8Array, children:Array|null}}
 */
export function parse(buf, offset = 0, depth = 0) {
  if (depth > 64) throw new DerError('ASN.1 nesting too deep');
  if (offset >= buf.length) throw new DerError('Unexpected end of ASN.1 data');
  const start = offset;
  const tag = buf[offset++];
  if ((tag & 0x1f) === 0x1f) throw new DerError('High tag numbers are not supported');
  const constructed = (tag & 0x20) !== 0;
  const cls = tag >> 6;
  const num = tag & 0x1f;
  if (offset >= buf.length) throw new DerError('Truncated ASN.1 length');
  let len = buf[offset++];
  let indefinite = false;
  if (len === 0x80) {
    if (!constructed) throw new DerError('Indefinite length on a primitive value');
    indefinite = true;
    len = -1;
  } else if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4 || offset + n > buf.length) throw new DerError('Unsupported ASN.1 length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[offset++];
  }
  const contentStart = offset;
  let children = null;
  let end;
  if (indefinite) {
    children = [];
    let p = contentStart;
    for (;;) {
      if (p + 1 >= buf.length) throw new DerError('Unterminated indefinite-length value');
      if (buf[p] === 0 && buf[p + 1] === 0) {
        end = p + 2;
        break;
      }
      const child = parse(buf, p, depth + 1);
      children.push(child);
      p = child.end;
    }
    const node = mk(buf, tag, constructed, cls, num, start, contentStart, end, true, children);
    node.content = buf.subarray(contentStart, end - 2);
    return node;
  }
  end = contentStart + len;
  if (end > buf.length) throw new DerError('ASN.1 value runs past the end of the data');
  if (constructed) {
    children = [];
    let p = contentStart;
    while (p < end) {
      const child = parse(buf, p, depth + 1);
      if (child.end > end) throw new DerError('ASN.1 child runs past its parent');
      children.push(child);
      p = child.end;
    }
  }
  return mk(buf, tag, constructed, cls, num, start, contentStart, end, false, children);
}

function mk(buf, tag, constructed, cls, num, start, contentStart, end, indefinite, children) {
  return {
    tag,
    constructed,
    cls,
    num,
    start,
    contentStart,
    end,
    indefinite,
    bytes: buf.subarray(start, end),
    content: buf.subarray(contentStart, end),
    children,
  };
}

/** Parses a complete buffer that must hold exactly one value. */
export function parseOne(buf) {
  const node = parse(buf, 0);
  if (node.end !== buf.length) throw new DerError('Trailing data after ASN.1 value');
  return node;
}

// ---- value readers ---------------------------------------------------------

export function readOid(node) {
  if (node.tag !== TAG.OID) throw new DerError('Expected an OBJECT IDENTIFIER');
  const b = node.content;
  if (!b.length) throw new DerError('Empty OBJECT IDENTIFIER');
  const parts = [];
  let v = 0n;
  for (let i = 0; i < b.length; i++) {
    v = (v << 7n) | BigInt(b[i] & 0x7f);
    if (!(b[i] & 0x80)) {
      parts.push(v);
      v = 0n;
    }
  }
  const first = parts.shift();
  const a = first < 40n ? 0n : first < 80n ? 1n : 2n;
  return [a, first - a * 40n, ...parts].join('.');
}

export function readBigInt(node) {
  if (node.tag !== TAG.INTEGER) throw new DerError('Expected an INTEGER');
  let v = 0n;
  for (const byte of node.content) v = (v << 8n) | BigInt(byte);
  if (node.content.length && node.content[0] & 0x80) v -= 1n << BigInt(node.content.length * 8);
  return v;
}

export function readString(node) {
  const b = node.content;
  switch (node.tag) {
    case TAG.UTF8:
      return new TextDecoder('utf-8').decode(b);
    case TAG.BMP: {
      let s = '';
      for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
      return s;
    }
    case TAG.PRINTABLE:
    case TAG.IA5:
    case TAG.T61:
    default:
      return Array.from(b, (c) => String.fromCharCode(c)).join('');
  }
}

export function readTime(node) {
  const s = readString(node);
  let m;
  if (node.tag === TAG.UTC_TIME) {
    m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(s);
    if (!m) throw new DerError(`Unsupported UTCTime ${s}`);
    const yy = Number(m[1]);
    return new Date(Date.UTC(yy >= 50 ? 1900 + yy : 2000 + yy, m[2] - 1, m[3], m[4], m[5], m[6] || 0));
  }
  m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/.exec(s);
  if (!m) throw new DerError(`Unsupported GeneralizedTime ${s}`);
  return new Date(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6] || 0));
}

// ---- writer ------------------------------------------------------------------

function lengthBytes(n) {
  if (n < 0x80) return [n];
  const out = [];
  while (n > 0) {
    out.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return [0x80 | out.length, ...out];
}

export function concat(...parts) {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function tlv(tag, content) {
  return concat(Uint8Array.from([tag, ...lengthBytes(content.length)]), content);
}

export const seq = (...items) => tlv(TAG.SEQUENCE, concat(...items));

/** SET OF, sorted by encoding as DER requires (X.690 11.6). */
export function setOf(...items) {
  const sorted = items.slice().sort(compareBytes);
  return tlv(TAG.SET, concat(...sorted));
}

function compareBytes(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export const octets = (bytes) => tlv(TAG.OCTET_STRING, bytes);
export const nullValue = () => Uint8Array.from([0x05, 0x00]);
export const bitString = (bytes, unused = 0) => tlv(TAG.BIT_STRING, concat(Uint8Array.of(unused), bytes));

/** INTEGER from a small non-negative number. */
export function int(n) {
  if (!Number.isInteger(n) || n < 0) throw new DerError('int() takes a non-negative integer');
  const bytes = [];
  do {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  } while (n > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return tlv(TAG.INTEGER, Uint8Array.from(bytes));
}

export function oid(dotted) {
  const parts = dotted.split('.').map((p) => BigInt(p));
  if (parts.length < 2) throw new DerError(`Bad OID ${dotted}`);
  const out = [];
  const arcs = [parts[0] * 40n + parts[1], ...parts.slice(2)];
  for (let arc of arcs) {
    const chunk = [Number(arc & 0x7fn)];
    arc >>= 7n;
    while (arc > 0n) {
      chunk.unshift(Number(arc & 0x7fn) | 0x80);
      arc >>= 7n;
    }
    out.push(...chunk);
  }
  return tlv(TAG.OID, Uint8Array.from(out));
}

/** Context-specific tag. `constructed` is true for EXPLICIT and for IMPLICIT constructed types. */
export const ctx = (n, content, constructed = true) => tlv(0x80 | (constructed ? 0x20 : 0) | n, content);

/** Replaces the tag byte of an encoded value (IMPLICIT tagging of a universal type). */
export function retag(encoded, newTag) {
  const out = encoded.slice();
  out[0] = newTag;
  return out;
}

// ---- small encoding helpers ---------------------------------------------------

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const clean = hex.replace(/[^0-9a-f]/gi, '');
  if (clean.length % 2) throw new DerError('Odd-length hex string');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function fromBase64(text) {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function bytesToBigInt(bytes) {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

export function bigIntToBytes(v, length) {
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  if (v !== 0n) throw new DerError('Integer does not fit in the requested length');
  return out;
}
