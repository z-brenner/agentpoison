// The local issue ledger: one record per protected copy, kept in this
// browser only, each record carrying the SHA-256 of the previous one.
//
// The chain makes an edit, deletion or reordering of an earlier record show
// up when the chain is checked. It does not make the ledger tamper-proof: the
// browser's owner can rewrite the whole chain, and nothing outside the
// browser witnesses it. For a record that others can rely on, export it
// regularly and keep the export somewhere with its own dates and access
// history (the firm's document management system, an e-mail to yourself).
//
// Pure functions over arrays; main.js stores the array.

const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(bytes) {
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

// Fields hashed, in this order. Adding a field later means a new record
// version, never a change to how old records hash.
const FIELDS_V1 = [
  'v',
  'seq',
  'time',
  'copyId',
  'mode',
  'sender',
  'recipient',
  'file',
  'output',
  'pages',
  'inputSha256',
  'outputSha256',
  'certificates',
  'notes',
  'migrated',
  'prev',
];

function canonical(record) {
  return JSON.stringify(FIELDS_V1.map((k) => [k, record[k] ?? null]));
}

export const GENESIS = '0'.repeat(64);

/**
 * Appends a record and returns the new ledger (the input is not changed).
 * @param {object[]} ledger
 * @param {object} entry  copyId, mode, sender, recipient, file, output, pages, inputSha256,
 *   outputSha256, certificates (array of certificate SHA-256 fingerprints), notes
 */
export async function appendRecord(ledger, entry) {
  const last = ledger[ledger.length - 1];
  const record = {
    v: 1,
    seq: ledger.length,
    time: entry.time ?? new Date().toISOString(),
    copyId: entry.copyId ?? null,
    mode: entry.mode ?? null,
    sender: entry.sender ?? null,
    recipient: entry.recipient ?? null,
    file: entry.file ?? null,
    output: entry.output ?? null,
    pages: entry.pages ?? null,
    inputSha256: entry.inputSha256 ?? null,
    outputSha256: entry.outputSha256 ?? null,
    certificates: entry.certificates ?? null,
    notes: entry.notes ?? null,
    migrated: entry.migrated ?? false,
    prev: last ? last.hash : GENESIS,
  };
  record.hash = await sha256Hex(enc.encode(canonical(record)));
  return [...ledger, record];
}

/**
 * Checks every link of the chain.
 * @returns {Promise<{ok:boolean, records:number, firstBad:number|null, reason:string|null}>}
 */
export async function verifyChain(ledger) {
  let prev = GENESIS;
  for (let i = 0; i < ledger.length; i++) {
    const r = ledger[i];
    if (r.seq !== i) return { ok: false, records: ledger.length, firstBad: i, reason: 'records are missing or out of order' };
    if (r.prev !== prev) return { ok: false, records: ledger.length, firstBad: i, reason: 'the link to the previous record is broken' };
    const h = await sha256Hex(enc.encode(canonical(r)));
    if (h !== r.hash) return { ok: false, records: ledger.length, firstBad: i, reason: 'the record was changed after it was written' };
    prev = r.hash;
  }
  return { ok: true, records: ledger.length, firstBad: null, reason: null };
}

/**
 * Converts the ledger kept by earlier versions ({copyId, date, recipient,
 * file, output}, newest first) into chained records, marked as migrated:
 * there are no file hashes for those copies.
 */
export async function migrateLegacy(rows) {
  let ledger = [];
  const oldestFirst = [...rows].filter((r) => r && r.copyId).reverse();
  for (const r of oldestFirst) {
    const t = Date.parse(r.date);
    ledger = await appendRecord(ledger, {
      time: Number.isFinite(t) ? new Date(t).toISOString() : null,
      copyId: r.copyId,
      mode: 'standard',
      recipient: r.recipient || null,
      file: r.file || null,
      output: r.output || null,
      migrated: true,
    });
  }
  return ledger;
}

/** Looks a copy ID up. */
export const findCopy = (ledger, copyId) => ledger.filter((r) => r.copyId === copyId);

/** Hash of the last record: one value that commits to the whole register. */
export const chainHead = (ledger) => (ledger.length ? ledger[ledger.length - 1].hash : GENESIS);

export function toJson(ledger) {
  return JSON.stringify(
    { format: 'agentpoison-ledger', version: 1, exported: new Date().toISOString(), count: ledger.length, chainHead: chainHead(ledger), records: ledger },
    null,
    1,
  );
}

/**
 * Restoring a backup. The backup is accepted when its chain is intact and
 * this browser's register is empty or is an earlier state of the same chain
 * (every local record appears, unchanged, at the start of the backup).
 * @returns {Promise<{ledger:object[], added:number}>}
 */
export async function reconcile(local, backup) {
  const check = await verifyChain(backup);
  if (!check.ok) throw new Error(`The backup's record chain is broken at entry ${check.firstBad + 1}: ${check.reason}.`);
  if (local.length > backup.length) {
    const isPrefix = backup.every((r, i) => r.hash === local[i].hash);
    if (isPrefix) return { ledger: local, added: 0 };
    throw new Error('This backup and the list in this browser have different entries. Keep both files; neither was changed.');
  }
  const isPrefix = local.every((r, i) => r.hash === backup[i].hash);
  if (!isPrefix) throw new Error('This backup and the list in this browser have different entries. Keep both files; neither was changed.');
  return { ledger: backup, added: backup.length - local.length };
}

const CSV_COLUMNS = ['seq', 'time', 'copyId', 'mode', 'sender', 'recipient', 'file', 'output', 'pages', 'inputSha256', 'outputSha256', 'certificates', 'migrated', 'hash', 'prev'];

export function toCsv(ledger) {
  const cell = (v) => {
    let s = Array.isArray(v) ? v.join(' ') : v == null ? '' : String(v);
    // Keep spreadsheet programs from treating a value as a formula.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [CSV_COLUMNS.join(','), ...ledger.map((r) => CSV_COLUMNS.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

/** Parses an exported JSON ledger (for checking an export elsewhere). */
export function fromJson(text) {
  const data = JSON.parse(text);
  if (data?.format !== 'agentpoison-ledger' || !Array.isArray(data.records)) throw new Error('This is not an AgentPoison ledger export.');
  return data.records;
}
