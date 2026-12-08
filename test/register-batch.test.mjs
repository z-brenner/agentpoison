// The register backup and restore, the ZIP writer, the batch helpers and the
// tracing report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { appendRecord, reconcile, chainHead, toJson, fromJson, GENESIS } from '../src/ledger.js';
import { zip, crc32 } from '../src/zip.js';
import { splitRecipients, nameFor } from '../src/batch.js';
import { buildTraceReport, traceReportHtml, fmtBound } from '../src/trace-report.js';
import { displayId } from '../src/copy-id.js';

async function register(n, start = []) {
  let l = start;
  for (let i = 0; i < n; i++) l = await appendRecord(l, { copyId: `ABCDEF${String(l.length).padStart(4, '0')}`, recipient: `R${l.length}`, file: 'a.pdf' });
  return l;
}

test('ledger: chain head and the backup format', async () => {
  assert.equal(chainHead([]), GENESIS);
  const l = await register(3);
  assert.equal(chainHead(l), l[2].hash);
  const json = JSON.parse(toJson(l));
  assert.equal(json.count, 3);
  assert.equal(json.chainHead, l[2].hash);
  assert.deepEqual(fromJson(toJson(l)), l);
});

test('ledger: restoring a backup', async () => {
  const older = await register(2);
  const newer = await register(2, older);
  // empty browser: take the whole backup
  assert.deepEqual(await reconcile([], newer), { ledger: newer, added: 4 });
  // browser holds an earlier state: take the backup
  assert.deepEqual(await reconcile(older, newer), { ledger: newer, added: 2 });
  // backup is older than the browser: keep the browser's list
  assert.deepEqual(await reconcile(newer, older), { ledger: newer, added: 0 });
  // same list
  assert.equal((await reconcile(newer, newer)).added, 0);
  // two lists that went separate ways are refused, not merged
  const other = await register(3, older);
  await assert.rejects(reconcile(other, newer), /different entries/);
  await assert.rejects(reconcile(newer, other), /different entries/);
  // a backup whose chain was changed is refused
  const tampered = structuredClone(newer);
  tampered[1].recipient = 'Someone else';
  await assert.rejects(reconcile([], tampered), /broken at entry 2/);
});

test('zip: a stored archive that unzip accepts, with UTF-8 names and no duplicates', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const files = [
    { name: 'a.protected.pdf', bytes: new TextEncoder().encode('%PDF-1.7 first') },
    { name: 'a.protected.pdf', bytes: new TextEncoder().encode('%PDF-1.7 second') },
    { name: 'Brief (Müller & Søn).protected.pdf', bytes: new Uint8Array(70_000).map((_, i) => i % 251) },
  ];
  const dir = mkdtempSync(join(tmpdir(), 'ap-zip-'));
  const z = join(dir, 'batch.zip');
  writeFileSync(z, zip(files, new Date(2026, 11, 8, 10, 30)));
  execFileSync('unzip', ['-tq', z]);
  const listing = execFileSync('python3', ['-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[i.filename,i.file_size,i.date_time[:5]] for i in z.infolist()]))', z]).toString();
  const entries = JSON.parse(listing);
  assert.equal(entries.length, 3);
  assert.equal(new Set(entries.map((e) => e[0])).size, 3, 'names made unique');
  assert.ok(entries.some((e) => e[0] === 'Brief (Müller & Søn).protected.pdf'));
  assert.deepEqual(entries[0][2], [2026, 12, 8, 10, 30]);
  execFileSync('unzip', ['-oq', z, '-d', dir]);
  assert.deepEqual(new Uint8Array(readFileSync(join(dir, 'Brief (Müller & Søn).protected.pdf'))), files[2].bytes);
});

test('batch: recipients and file names', () => {
  assert.deepEqual(splitRecipients(''), ['']);
  assert.deepEqual(splitRecipients('  '), ['']);
  assert.deepEqual(splitRecipients('Smith & Jones LLP'), ['Smith & Jones LLP']);
  assert.deepEqual(splitRecipients('A; B ;\nC;; A'), ['A', 'B', 'C']);
  assert.equal(nameFor('brief.protected.pdf', ''), 'brief.protected.pdf');
  assert.equal(nameFor('brief.protected.pdf', 'Smith & Jones LLP'), 'brief (Smith & Jones LLP).protected.pdf');
  assert.equal(nameFor('brief.protected.pdf', 'a/b:c*?'), 'brief (a_b_c__).protected.pdf');
  assert.equal(nameFor('brief.protected.pdf', '../x'), 'brief (_x).protected.pdf');
});

test('trace report: states the method, the bound and the limits; HTML escapes and loads nothing', async () => {
  const l = await register(2);
  const rec = { ...l[1], outputSha256: 'f'.repeat(64) };
  const r = buildTraceReport({
    examined: { name: '<shot>.png', size: 1234, sha256: 'a'.repeat(64), type: 'image/png' },
    found: { id: rec.copyId, how: 'watermark', detail: { method: 'ledger', falseMatchBound: 2.5e-9, snr: 6.2, feature: 'blue', rotation: 90, layout: 'cells' } },
    record: rec,
    matchingRecords: 1,
    chain: { ok: true, records: 2, firstBad: null, reason: null },
    chainHead: chainHead(l),
    registerSize: 2,
    appVersion: '0.4.0',
  });
  assert.equal(r.result.copyIdWithCheck, displayId(rec.copyId));
  assert.equal(r.result.exactCopy, false);
  assert.match(r.findings[0], /issued to R1/);
  assert.match(r.findings[1], /not byte-for-byte identical/);
  assert.match(r.method, /faint pattern/);
  assert.equal(r.watermark.falseMatchBoundText, 'at most 1 in 400,000,000');
  assert.match(r.watermark.boundMeaning, /copy IDs are random/);
  assert.ok(r.limits.some((t) => /does not show who shared it/.test(t)));
  const html = traceReportHtml(r);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<script|<shot>|https?:\/\//);
  assert.match(html, /&lt;shot&gt;\.png/);

  // an exact copy, read from the text, and a garbled ID alongside
  const exact = buildTraceReport({
    examined: { name: 'x.pdf', size: 1, sha256: rec.outputSha256, type: 'application/pdf' },
    found: { id: rec.copyId, how: 'text', detail: { checked: true }, garbled: 'copy ABCDEF0000-0' },
    record: rec,
    matchingRecords: 2,
    chain: { ok: false, records: 2, firstBad: 1, reason: 'hash mismatch' },
    chainHead: chainHead(l),
    registerSize: 2,
    appVersion: '0.4.0',
  });
  assert.equal(exact.result.exactCopy, true);
  assert.equal(exact.watermark, null);
  assert.match(exact.method, /check character/);
  assert.ok(exact.findings.some((f) => /byte-for-byte identical/.test(f)));
  assert.ok(exact.findings.some((f) => /wrong check character/.test(f)));
  assert.ok(exact.findings.some((f) => /2 entries/.test(f)));
  assert.ok(exact.findings.some((f) => /broken at entry 2/.test(f)));

  const none = buildTraceReport({
    examined: { name: 'x.png', size: 1, sha256: 'b'.repeat(64), type: 'image/png' },
    found: { id: null, how: '' },
    record: null,
    matchingRecords: 0,
    chain: { ok: true, records: 0, firstBad: null, reason: null },
    chainHead: GENESIS,
    registerSize: 0,
    appVersion: '0.4.0',
  });
  assert.deepEqual(none.findings, ['No copy ID was found.']);
  assert.match(traceReportHtml(none), /No entry for this copy ID/);

  assert.equal(fmtBound(null), null);
  assert.equal(fmtBound(1e-13), 'less than 1 in a trillion');
  assert.equal(fmtBound(0.05), 'about 5.0%');
});
