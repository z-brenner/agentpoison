// The per-document report: what was done, what was checked and what was
// found, and what the protection does not do. Exported as standalone HTML
// (no scripts, no external resources) or JSON. Deliberately no numeric
// security score: the checks say what was measured, the limitations say what
// was not.

export const MODE_LABEL = {
  standard: 'Standard',
  verified: 'Protected copy, checked against the original',
  cryptographic: 'Cryptographic',
};

const COMMON = [
  'Anyone who can open the protected copy can read it, take screenshots, retype it, or upload it. Nothing in a PDF can stop that.',
  'The AI notice works only on AI tools that read it and choose to respect it. Many will not.',
  'A copy ID match is evidence of which issued copy a file or picture came from. It is not proof that anyone uploaded it to an AI service, and AgentPoison cannot detect uploads. It sends nothing anywhere.',
  'Someone who knows how the copy ID is written can remove it, for example by forcing the page background to pure white or by heavy compression.',
  'For document productions, agree on the form of production with the other side or follow the ESI order. A form that removes searchability may not be “reasonably usable” (Fed. R. Civ. P. 34(b)(2)(E)(ii)).',
];

const BY_MODE = {
  standard: [
    'This mode is deterrence and provenance, not access control.',
  ],
  verified: [
    'This mode is deterrence and provenance, not access control.',
    'The checks ran in this browser with pdf.js. They do not show how Adobe Acrobat, Apple Preview, Microsoft Edge, Chrome or phone apps display or print the copy; the benchmark results list what was tested in the lab.',
  ],
  cryptographic: [
    'Only holders of the private keys that match the recipient certificates can open the enclosed document, in Adobe Acrobat or Acrobat Reader (version 9 or later; certificates with EC keys need version XI or later) or another reader that supports certificate security. Browsers, Apple Preview and most phone apps show only the cover page.',
    'A recipient who opens it can still print it, take screenshots, and upload what they see. Encryption protects the file in transit and at rest, not what an authorized recipient does with it.',
    'Printing and copying permissions are enforced by the reader program, not by the encryption.',
    'Whether it opens without a password prompt depends on where the recipient keeps their private key. With a .p12 or .pfx file, Acrobat asks for that file’s password.',
    'Some e-mail security gateways hold or flag encrypted attachments.',
    'Check each certificate’s fingerprint with its owner by another channel, such as a phone call, before relying on it.',
    'Never file an encrypted copy with a court: CM/ECF rejects encrypted PDFs and PDFs with attachments.',
  ],
};

const IMAGE_PAGES = [
  'Pages were flattened to pictures: text cannot be selected, searched, or read by screen readers, and links and form fields no longer work. Do not use flattened copies where accessibility or text searchability is required, including court filings.',
];

export const NOT_TESTED = [
  'Adobe Acrobat and Acrobat Reader',
  'Apple Preview, iOS and Android apps',
  'Chrome and Edge built-in PDF viewers (PDFium)',
  'Physical printers',
  'Any AI service',
];

export function limitationsFor(mode, pages) {
  return [...(BY_MODE[mode] ?? []), ...(pages === 'image' ? IMAGE_PAGES : []), ...COMMON];
}

export function overallStatus(checks) {
  if (checks.some((c) => c.status === 'fail')) return 'failed';
  if (checks.some((c) => c.status === 'warn')) return 'review';
  return 'ready';
}

export const STATUS_LABEL = { pass: 'Passed', warn: 'Check', fail: 'Failed', info: 'Note', 'not-tested': 'Not tested' };
export const OVERALL_LABEL = {
  ready: 'All checks passed',
  review: 'Ready, with points to review',
  failed: 'A check failed: do not send this copy',
};

/** Builds the report object. */
export function buildReport(r) {
  return {
    format: 'agentpoison-report',
    version: 1,
    created: new Date().toISOString(),
    app: { name: 'AgentPoison', version: r.appVersion ?? 'dev' },
    environment: { userAgent: typeof navigator === 'object' ? navigator.userAgent : 'node' },
    mode: r.mode,
    modeLabel: MODE_LABEL[r.mode],
    pages: r.pages,
    copyId: r.copyId,
    sender: r.sender || null,
    recipient: r.recipient || null,
    input: r.input,
    output: r.output,
    encryptedOnly: r.encryptedOnly ?? null,
    certificates: r.certificates ?? [],
    notes: r.notes ?? [],
    checks: r.checks,
    overall: overallStatus(r.checks),
    limitations: limitationsFor(r.mode, r.pages),
    notTestedHere: NOT_TESTED,
  };
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Standalone HTML: inline styles, no scripts, no external resources. */
export function reportHtml(rep) {
  const row = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '');
  const kb = (n) => (n == null ? '' : `${(n / 1024).toFixed(0)} KB`);
  const checks = rep.checks
    .map((c) => `<tr class="${esc(c.status)}"><td>${esc(STATUS_LABEL[c.status] ?? c.status)}</td><td>${esc(c.label)}</td><td>${esc(c.detail)}</td></tr>`)
    .join('\n');
  const notes = rep.notes.map((n) => `<li><b>${esc(n.label)}.</b> ${esc(n.detail)}</li>`).join('\n');
  const certs = rep.certificates
    .map((c) => `<li>${esc(c.label)}<br><code>SHA-256 ${esc(c.sha256)}</code>${c.warnings?.length ? `<br><small>${esc(c.warnings.join(' '))}</small>` : ''}</li>`)
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>AgentPoison report – copy ${esc(rep.copyId)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#1b1c20}
h1{font-size:1.4rem}h2{font-size:1.1rem;margin-top:2rem}table{border-collapse:collapse;width:100%}
th,td{text-align:left;vertical-align:top;padding:.35rem .5rem;border-bottom:1px solid #ddd}
th{width:14rem;font-weight:600}code{font-size:.85em;word-break:break-all}
tr.pass td:first-child{color:#11663a}tr.fail td:first-child{color:#a01818;font-weight:700}
tr.warn td:first-child{color:#8a5a00;font-weight:600}tr.info td:first-child,tr.not-tested td:first-child{color:#555}
.overall{padding:.6rem .8rem;border-radius:6px;background:#eef5ef}.overall.failed{background:#fbeaea}.overall.review{background:#fdf5e4}
</style></head><body>
<h1>Protection report</h1>
<p class="overall ${esc(rep.overall)}"><b>${esc(OVERALL_LABEL[rep.overall])}.</b> Protection: ${esc(rep.modeLabel)}.</p>
<table>
${row('Copy ID', rep.copyId)}
${row('Sender', rep.sender)}
${row('Recipient', rep.recipient)}
${row('Pages', rep.pages === 'image' ? 'Flattened to pictures' : 'Text and structure kept')}
${row('Original', `${rep.input?.name ?? ''} · ${kb(rep.input?.size)}`)}
${row('Original SHA-256', rep.input?.sha256)}
${row('Protected copy', `${rep.output?.name ?? ''} · ${kb(rep.output?.size)}`)}
${row('Protected copy SHA-256', rep.output?.sha256)}
${rep.encryptedOnly ? row('Encrypted document SHA-256', rep.encryptedOnly.sha256) : ''}
${row('Made', rep.created)}
${row('Made with', `${rep.app.name} ${rep.app.version}, in ${rep.environment.userAgent}`)}
</table>
${certs ? `<h2>Encrypted for</h2><ul>${certs}</ul>` : ''}
${notes ? `<h2>About this document</h2><ul>${notes}</ul>` : ''}
<h2>Checks run in this browser</h2>
<table><thead><tr><th style="width:6rem">Result</th><th>Check</th><th>Detail</th></tr></thead><tbody>
${checks}
</tbody></table>
<h2>Not checked here</h2>
<ul>${rep.notTestedHere.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
<h2>What this protection does not do</h2>
<ul>${rep.limitations.map((t) => `<li>${esc(t)}</li>`).join('\n')}</ul>
<p><small>Everything in this report was produced on this computer. Nothing was uploaded.</small></p>
</body></html>
`;
}

export const reportJson = (rep) => JSON.stringify(rep, null, 1);
