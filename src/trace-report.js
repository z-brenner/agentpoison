// The tracing report: what was examined, how the copy ID was read, what the
// register says about that copy, and what the result does and does not show.
// Written for the person who will have to explain the result to someone else
// (opposing counsel, a court, a client), so it states its method, its
// assumptions and its known error rates, and claims nothing more.

import { displayId } from './copy-id.js';

const METHOD = {
  text:
    'The copy ID was found in the text of the file (the confidentiality notice), with its check character, ' +
    'so a character changed in copying or reading would have shown up as an error instead of a different ID.',
  'text-unchecked':
    'The copy ID was found in the text of the file (the confidentiality notice). It was written before check characters were added (version 0.4), so a changed character would not be detected.',
  metadata: 'The copy ID was found in the file’s document information (Keywords field).',
  watermark:
    'The copy ID was read from a faint pattern in the page colours. The page is divided into quarter-inch cells; ' +
    'which cells are slightly darker encodes the 40-bit copy ID and a 16-bit checksum, repeated across the page.',
};

export const fmtBound = (b) => (b == null ? null : b < 1e-12 ? 'less than 1 in a trillion' : b >= 0.01 ? `about ${(b * 100).toFixed(1)}%` : `at most 1 in ${Math.floor(1 / b).toLocaleString('en-US')}`);

/**
 * @param {object} t
 * @param {{name:string, size:number, sha256:string, type:string}} t.examined
 * @param {{id:string|null, how:string, detail?:object, garbled?:string|null}} t.found
 * @param {object|null} t.record       the register entry for the copy ID (latest, if several)
 * @param {number} t.matchingRecords   how many register entries carry this copy ID
 * @param {{ok:boolean, records:number, firstBad:number|null, reason:string|null}} t.chain
 * @param {string} t.chainHead
 * @param {number} t.registerSize
 * @param {string} t.appVersion
 */
export function buildTraceReport(t) {
  const d = t.found.detail ?? {};
  const how = t.found.how === 'text' && d.checked === false ? 'text-unchecked' : t.found.how;
  const exact = !!(t.record?.outputSha256 && t.record.outputSha256 === t.examined.sha256);
  const findings = [];
  if (!t.found.id) findings.push('No copy ID was found.');
  else if (t.record) findings.push(`The examined item carries copy ID ${displayId(t.found.id)}, which this register records as issued to ${t.record.recipient ?? 'an unrecorded recipient'} on ${t.record.time}.`);
  else findings.push(`The examined item appears to carry copy ID ${displayId(t.found.id)}, which is not in this register.`);
  if (exact) findings.push('The examined file is byte-for-byte identical to the protected copy recorded in the register (same SHA-256).');
  else if (t.record?.outputSha256 && t.found.id) findings.push('The examined file is not byte-for-byte identical to the recorded protected copy (different SHA-256): it was re-saved, printed, photographed, cropped or otherwise changed, or it is a picture of the copy.');
  if (t.found.garbled) findings.push(`A copy ID with a wrong check character was also found in the text ("${t.found.garbled}"). It was not used: part of it was altered or misread.`);
  if (t.matchingRecords > 1) findings.push(`The register holds ${t.matchingRecords} entries with this copy ID; the latest is shown.`);
  if (!t.chain.ok) findings.push(`The register's record chain is broken at entry ${t.chain.firstBad + 1} (${t.chain.reason}). Entries from there on may have been changed.`);

  const watermark =
    t.found.how === 'watermark'
      ? {
          method: d.method === 'ledger' ? 'matched against the register' : 'read without the register (checksum only)',
          falseMatchBound: d.falseMatchBound ?? null,
          falseMatchBoundText: fmtBound(d.falseMatchBound),
          boundMeaning:
            d.method === 'ledger'
              ? 'Upper bound on the chance that a picture without this copy’s pattern would match any ID in the register at least this strongly, counting every position, orientation and register entry tried. It assumes only that copy IDs are random, which they are (drawn by the browser’s cryptographic random generator); it holds whatever the picture shows.'
              : 'Upper bound on the chance that a picture without any copy’s pattern passes the 16-bit checksum by chance in one of the positions tried. Blind readings rest on the checksum alone and are reported as possible matches only.',
          signalToNoise: d.snr ?? null,
          unclearBits: d.distance ?? null,
          channel: d.feature ?? null,
          rotation: d.rotation ?? null,
          layout: d.layout ?? null,
          positionsTried: d.trials ?? null,
        }
      : null;

  return {
    format: 'agentpoison-trace-report',
    version: 1,
    created: new Date().toISOString(),
    app: { name: 'AgentPoison', version: t.appVersion },
    environment: { userAgent: typeof navigator === 'object' ? navigator.userAgent : 'node' },
    examined: t.examined,
    result: { copyId: t.found.id, copyIdWithCheck: t.found.id ? displayId(t.found.id) : null, readFrom: t.found.how || null, exactCopy: exact },
    findings,
    method: METHOD[how] ?? null,
    watermark,
    register: {
      entries: t.registerSize,
      chainIntact: t.chain.ok,
      chainHead: t.chainHead,
      record: t.record
        ? {
            seq: t.record.seq,
            time: t.record.time,
            sender: t.record.sender,
            recipient: t.record.recipient,
            file: t.record.file,
            output: t.record.output,
            inputSha256: t.record.inputSha256,
            outputSha256: t.record.outputSha256,
            recordHash: t.record.hash,
            migrated: !!t.record.migrated,
          }
        : null,
    },
    errorRates:
      'Measured error rates for each way of reading a copy ID, under compression, cropping, greyscale, rotation and simulated print-and-scan, and on unmarked pages, are published in docs/error-rates.md of the AgentPoison source, with the code and data to reproduce them.',
    limits: [
      'A match shows which issued copy the examined item came from. It does not show who shared it, how, or where, and it does not show that anyone uploaded it to an AI service.',
      'The copy may have passed through other hands after it was sent: the recipient’s staff, forwarding, a compromised mailbox.',
      'The register is kept by the sender, in the sender’s browser. Its hash chain shows whether earlier entries were changed after later ones were written; it does not prove when an entry was made. Independent evidence of time is the sent e-mail itself: the protected copy attached to it should have the SHA-256 recorded here.',
      'The copy-ID pattern is a public scheme. Someone who knows it can remove it, and could in principle copy one copy’s pattern onto another document.',
    ],
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Standalone HTML: inline styles, no scripts, no external resources. */
export function traceReportHtml(r) {
  const row = (k, v) => (v === null || v === undefined || v === '' ? '' : `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`);
  const rec = r.register.record;
  const w = r.watermark;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>AgentPoison tracing report${r.result.copyIdWithCheck ? ` – copy ${esc(r.result.copyIdWithCheck)}` : ''}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#1b1c20}
h1{font-size:1.4rem}h2{font-size:1.1rem;margin-top:2rem}table{border-collapse:collapse;width:100%}
th,td{text-align:left;vertical-align:top;padding:.35rem .5rem;border-bottom:1px solid #ddd}
th{width:15rem;font-weight:600}td{word-break:break-word}
.findings{padding:.6rem .8rem;border-radius:6px;background:#f2f4f7}
</style></head><body>
<h1>Tracing report</h1>
<div class="findings"><ul>${r.findings.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>
<h2>Item examined</h2>
<table>
${row('File', r.examined.name)}
${row('Type', r.examined.type)}
${row('Size', `${r.examined.size.toLocaleString('en-US')} bytes`)}
${row('SHA-256', r.examined.sha256)}
${row('Examined', r.created)}
${row('Examined with', `${r.app.name} ${r.app.version}, in ${r.environment.userAgent}`)}
</table>
<h2>How the copy ID was read</h2>
<p>${esc(r.method ?? 'No copy ID was found.')}</p>
${
  w
    ? `<table>
${row('Reading', w.method)}
${row('Chance of a false match', w.falseMatchBoundText ? `${w.falseMatchBoundText} (${w.falseMatchBound.toExponential(2)})` : null)}
${row('What that number means', w.boundMeaning)}
${row('Signal-to-noise', w.signalToNoise?.toFixed(1))}
${row('Bits that disagreed', w.unclearBits)}
${row('Colour channel', w.channel)}
${row('Orientation', w.rotation == null ? null : `${Math.round(w.rotation * 10) / 10}°`)}
${row('Pattern layout', w.layout)}
</table>`
    : ''
}
<h2>Register entry</h2>
${
  rec
    ? `<table>
${row('Entry', `${rec.seq + 1} of ${r.register.entries}`)}
${row('Issued', rec.time)}
${row('Sender', rec.sender)}
${row('Recipient', rec.recipient)}
${row('Original file', rec.file)}
${row('Protected copy', rec.output)}
${row('Original SHA-256', rec.inputSha256)}
${row('Protected copy SHA-256', rec.outputSha256)}
${row('Same file as the protected copy?', r.result.exactCopy ? 'Yes, identical SHA-256' : 'No')}
${row('Entry hash', rec.recordHash)}
${row('Migrated from an older list (no file hashes)', rec.migrated ? 'Yes' : '')}
</table>`
    : '<p>No entry for this copy ID in this browser’s register.</p>'
}
<h2>Register</h2>
<table>
${row('Entries', r.register.entries)}
${row('Record chain', r.register.chainIntact ? 'Intact' : 'Broken')}
${row('Chain head (hash of the latest entry)', r.register.chainHead)}
</table>
<h2>Error rates</h2>
<p>${esc(r.errorRates)}</p>
<h2>What this does not show</h2>
<ul>${r.limits.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
<p><small>Produced on this computer. Nothing was uploaded.</small></p>
</body></html>
`;
}
