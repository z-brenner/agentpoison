import '@fontsource/libre-caslon-display/400.css';
import '@fontsource-variable/schibsted-grotesk/index.css';
import './style.css';
import { protect, traceFile, ProtectError } from './protect.js';
import { openPdf, renderPage, release } from './pdfjs.js';
import { reportHtml, reportJson, OVERALL_LABEL, STATUS_LABEL } from './report.js';
import { appendRecord, verifyChain, migrateLegacy, toCsv, toJson, fromJson, findCopy, chainHead, reconcile, sha256Hex } from './ledger.js';
import { loadRegister, saveRegister, saveMeta, clearRegister, askToPersist, isPersisted, canMirror, chooseMirror, getMirror, forgetMirror, mirrorPermission, writeMirror } from './register-store.js';
import { displayId, parseTypedId } from './copy-id.js';
import { buildTraceReport, traceReportHtml, fmtBound } from './trace-report.js';
import { zip } from './zip.js';
import { splitRecipients, nameFor } from './batch.js';

const APP_VERSION = '0.4.0';
const $ = (id) => document.getElementById(id);
const firm = $('firm');
const recipient = $('recipient');
const sheet = $('drop');
const fileInput = $('file');
const folderInput = $('folder');
const status = $('status');
const results = $('results');

// The firm name is the one setting remembered between visits (this browser only).
const FIRM_KEY = 'agentpoison.firm';
try {
  firm.value = JSON.parse(localStorage.getItem(FIRM_KEY) ?? '""');
} catch {
  /* private browsing: start blank */
}
firm.addEventListener('change', () => {
  try {
    localStorage.setItem(FIRM_KEY, JSON.stringify(firm.value.trim()));
  } catch {
    /* carry on without saving */
  }
});
if (firm.value) $('optional').open = true;

// One way of protecting, the same for everyone: keep the text and structure,
// add the notice and the hidden copy ID, and check the copy against the
// original before saving it. protect() also supports flattened pages and the
// legacy lock; the app deliberately does not offer them.
const SETTINGS = { mode: 'verified', pages: 'original', watermark: true, lock: false };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Links made with blobUrl stay valid while the page is open (the browser
// frees them when it closes), so download links on screen keep working.
function blobUrl(bytes, type) {
  return URL.createObjectURL(new Blob([bytes], { type }));
}
function download(bytes, name, type) {
  const url = blobUrl(bytes, type);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
const today = () => new Date().toLocaleDateString('en-CA');

// ---- the register of copies -------------------------------------------------------
let ledger = [];
let backend = 'indexeddb';
let meta = {};
let mirror = null; // FileSystemFileHandle, Chrome and Edge only
let mirrorState = 'none'; // none | granted | prompt | denied | failed

async function loadLedger() {
  const got = await loadRegister();
  backend = got.backend;
  meta = got.meta ?? {};
  if (got.ledger) ledger = got.ledger;
  else if (got.legacy?.length) {
    // Pre-0.2 list without hashes. The old list stays until the user clears it,
    // so nothing is lost if the migration is wrong.
    ledger = await migrateLegacy(got.legacy);
    await saveRegister(ledger, backend);
  }
  mirror = canMirror() ? await getMirror() : null;
  mirrorState = mirror ? await mirrorPermission(mirror) : 'none';
  await renderLedger();
  await renderStorage();
}

/** Called after the register changes: store it, then update the backup file if there is one. */
async function persistLedger() {
  const saved = await saveRegister(ledger, backend);
  if (mirror && mirrorState === 'granted') {
    try {
      await writeMirror(mirror, toJson(ledger));
      meta = { ...meta, backedUp: ledger.length, backedUpAt: new Date().toISOString(), backedUpHead: chainHead(ledger) };
      await saveMeta(meta, backend);
    } catch {
      mirrorState = 'failed';
    }
  }
  await renderStorage();
  return saved;
}

async function renderLedger(highlight) {
  const body = document.querySelector('#ledger tbody');
  body.replaceChildren(
    ...ledger
      .slice()
      .reverse()
      .map((row) => {
        const tr = el('tr', row.copyId === highlight ? 'hit' : '');
        const date = row.time ? new Date(row.time).toLocaleDateString('en-CA') : '';
        for (const value of [row.copyId ? displayId(row.copyId) : '', date, row.recipient ?? '', row.file ?? '']) tr.append(el('td', '', value));
        return tr;
      }),
  );
  const empty = ledger.length === 0;
  $('ledgerEmpty').hidden = !empty;
  document.querySelector('.tablewrap').hidden = empty;
  for (const id of ['exportCsv', 'exportJson', 'clearLedger', 'lookup']) $(id).hidden = empty;
  const chain = await verifyChain(ledger);
  const cs = $('chainStatus');
  cs.className = chain.ok ? '' : 'chain-bad';
  cs.textContent = empty ? '' : chain.ok ? `Record chain intact (${chain.records}).` : `Record chain broken at entry ${chain.firstBad + 1}: ${chain.reason}.`;
  if (highlight) body.querySelector('tr.hit')?.scrollIntoView({ block: 'nearest' });
}

async function renderStorage() {
  const persisted = await isPersisted();
  const where =
    backend === 'localstorage'
      ? 'Kept in this browser’s basic storage, which it can clear.'
      : persisted
        ? 'Kept in this browser, which has agreed not to clear it on its own.'
        : 'Kept in this browser. Clearing browsing data removes it.';
  $('storageStatus').textContent = where;

  const mb = $('mirrorButton');
  const ms = $('mirrorStatus');
  mb.hidden = !canMirror();
  if (mirror && mirrorState === 'granted') {
    ms.textContent = `Backup file ${mirror.name} is rewritten after every copy.`;
    mb.textContent = 'Stop updating it';
  } else if (mirror) {
    ms.textContent =
      mirrorState === 'failed'
        ? `Backup file ${mirror.name} could not be updated.`
        : `Backup file ${mirror.name} needs your permission again before it can be updated.`;
    mb.textContent = 'Reconnect backup file';
  } else {
    ms.textContent = '';
    mb.textContent = 'Keep a backup file updated';
  }

  // The reminder counts copies made since the last backup of this same list.
  const backedUp = meta.backedUpHead && ledger.some((r) => r.hash === meta.backedUpHead) ? meta.backedUp ?? 0 : 0;
  const pending = ledger.length - backedUp;
  const live = mirror && mirrorState === 'granted';
  const banner = $('backupBanner');
  banner.hidden = live || pending <= 0;
  if (!banner.hidden) {
    $('backupText').textContent =
      `${pending === 1 ? 'One copy is' : `${pending} copies are`} not in a backup yet. ` +
      'If this browser’s data is cleared, the list goes with it, and a copy ID found later cannot be matched to a recipient.';
  }
}

async function saveBackup() {
  download(toJson(ledger), `agentpoison-register-${today()}.json`, 'application/json');
  meta = { ...meta, backedUp: ledger.length, backedUpAt: new Date().toISOString(), backedUpHead: chainHead(ledger) };
  await saveMeta(meta, backend);
  await renderStorage();
}

$('exportCsv').addEventListener('click', () => download(toCsv(ledger), `agentpoison-copies-${today()}.csv`, 'text/csv'));
$('exportJson').addEventListener('click', saveBackup);
$('backupNow').addEventListener('click', saveBackup);

$('mirrorButton').addEventListener('click', async () => {
  const ms = $('mirrorStatus');
  try {
    if (mirror && mirrorState === 'granted') {
      await forgetMirror();
      mirror = null;
      mirrorState = 'none';
    } else if (mirror) {
      mirrorState = await mirrorPermission(mirror, true);
      if (mirrorState === 'granted') await persistLedger();
    } else {
      mirror = await chooseMirror();
      mirrorState = await mirrorPermission(mirror, true);
      if (mirrorState === 'granted') await persistLedger();
    }
  } catch (err) {
    if (err?.name !== 'AbortError') ms.textContent = 'The browser did not allow a backup file here.';
    return;
  }
  await renderStorage();
});

$('restoreFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const out = $('registerMessage');
  try {
    const backup = fromJson(await file.text());
    const { ledger: next, added } = await reconcile(ledger, backup);
    if (added) {
      ledger = next;
      await persistLedger();
      await renderLedger();
    }
    out.className = 'status ok';
    out.textContent = added ? `Restored ${added} ${added === 1 ? 'entry' : 'entries'} from ${file.name}.` : `Nothing to restore: every entry in ${file.name} is already here.`;
  } catch (err) {
    out.className = 'status error';
    out.textContent = err instanceof SyntaxError ? `${file.name} is not a register backup.` : err.message;
  }
});

let clearArmed = false;
$('clearLedger').addEventListener('click', async (e) => {
  if (!clearArmed) {
    clearArmed = true;
    e.target.textContent = 'Click again to clear every entry';
    setTimeout(() => {
      clearArmed = false;
      e.target.textContent = 'Clear list';
    }, 4000);
    return;
  }
  // The backup file is disconnected, not emptied: it keeps the old list.
  await clearRegister();
  await forgetMirror();
  mirror = null;
  mirrorState = 'none';
  ledger = [];
  meta = {};
  await saveMeta(meta, backend);
  clearArmed = false;
  e.target.textContent = 'Clear list';
  await renderLedger();
  await renderStorage();
});

$('lookup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const parsed = parseTypedId($('lookupId').value);
  if (!parsed.id) {
    traceStatus.className = 'status error';
    traceStatus.textContent = parsed.reason;
    return;
  }
  const rows = findCopy(ledger, parsed.id);
  const row = rows[rows.length - 1];
  traceStatus.className = row ? 'status ok' : 'status error';
  traceStatus.textContent = row
    ? `Copy ${displayId(parsed.id)}: sent to ${row.recipient ?? 'an unrecorded recipient'} on ${new Date(row.time).toLocaleDateString('en-CA')} (${row.file}).`
    : `Copy ${displayId(parsed.id)} is not in this browser’s list.`;
  $('traceReport').replaceChildren();
  await renderLedger(row ? parsed.id : undefined);
});

// ---- protecting files -----------------------------------------------------------
let busy = false;

function say(text, kind = '') {
  status.textContent = text;
  status.className = `status ${kind}`;
}

function setSheet(state) {
  sheet.dataset.state = state;
  sheet.classList.remove('stamped');
}

function working(name, fraction, detail) {
  setSheet('working');
  $('workingName').textContent = name;
  $('workingPage').textContent = detail;
  $('scan').style.height = `${Math.round(fraction * 100)}%`;
}

async function thumbnail(bytes, width = 360) {
  try {
    const { task, doc } = await openPdf(bytes);
    const page = await doc.getPage(1);
    const scale = width / page.getViewport({ scale: 1 }).width;
    const canvas = await renderPage(page, scale);
    const url = canvas.toDataURL('image/jpeg', 0.82);
    release(canvas);
    await task.destroy();
    return url;
  } catch {
    return '';
  }
}

function stamp(previewUrl, result, to) {
  $('preview').src = previewUrl;
  $('preview').alt = `First page of the protected copy, copy ID ${displayId(result.copyId)}`;
  $('stampId').textContent = `Copy ${displayId(result.copyId)}`;
  $('stampTo').textContent = to ? `for ${to}` : '';
  setSheet('done');
  void sheet.offsetWidth; // restart the stamp animation for each new file
  sheet.classList.add('stamped');
}

function link(text, url, name, cls = 'button quiet') {
  const a = el('a', cls, text);
  a.href = url;
  if (name) a.download = name;
  return a;
}

/** A Share button where the system share sheet takes files (mostly phones, Safari, Windows). */
function shareButton(bytes, name) {
  try {
    const file = new File([bytes], name, { type: 'application/pdf' });
    if (!navigator.canShare?.({ files: [file] })) return null;
    const b = el('button', 'button quiet', 'Share');
    b.type = 'button';
    b.addEventListener('click', () => navigator.share({ files: [file], title: name }).catch(() => {}));
    return b;
  } catch {
    return null;
  }
}

function addResult(result, before, after, to) {
  const rep = result.report;
  const li = el('li', `result ${rep.overall}`);
  const top = el('div', 'result-top');
  const text = el('div');
  text.append(
    el('span', 'result-name', result.name),
    el('span', 'result-meta', `${result.pages} page${result.pages === 1 ? '' : 's'} · copy ${displayId(result.copyId)}${to ? ` · for ${to}` : ''}`),
    el('span', `result-state ${rep.overall}`, OVERALL_LABEL[rep.overall]),
  );
  const actions = el('div', 'result-actions');
  if (result.bytes.length) {
    actions.append(link('Download', blobUrl(result.bytes, 'application/pdf'), result.name, 'button'));
    const share = shareButton(result.bytes, result.name);
    if (share) actions.append(share);
  }
  top.append(text, actions);
  li.append(top);

  if (before || after) {
    const pv = el('div', 'previews');
    for (const [label, src] of [['Original', before], ['Protected copy', after]]) {
      if (!src) continue;
      const fig = el('figure');
      const img = el('img');
      img.src = src;
      img.alt = `${label}, first page`;
      fig.append(img, el('figcaption', '', label));
      pv.append(fig);
    }
    li.append(pv);
  }

  const more = el('div', 'result-actions secondary');
  const base = result.name.replace(/\.pdf$/i, '');
  more.append(
    link('Report (HTML)', blobUrl(reportHtml(rep), 'text/html'), `${base}.report.html`, 'textbutton'),
    link('Report (JSON)', blobUrl(reportJson(rep), 'application/json'), `${base}.report.json`, 'textbutton'),
  );
  li.append(more);

  const details = el('details', 'checks');
  details.append(el('summary', '', `Checks (${rep.checks.filter((c) => c.status === 'pass').length} passed${rep.checks.some((c) => c.status === 'warn') ? ', some to review' : ''}${rep.checks.some((c) => c.status === 'fail') ? ', some failed' : ''})`));
  const ul = el('ul');
  for (const c of [...rep.notes.map((n) => ({ status: n.level === 'warn' ? 'warn' : 'info', label: n.label, detail: n.detail })), ...rep.checks]) {
    const item = el('li', c.status);
    item.append(el('span', 'check-state', STATUS_LABEL[c.status] ?? c.status), el('span', 'check-label', c.label), el('span', 'check-detail', c.detail));
    ul.append(item);
  }
  const lim = el('details', 'limits');
  lim.append(el('summary', '', 'What this copy does not protect against'));
  const lul = el('ul');
  for (const t of rep.limitations) lul.append(el('li', '', t));
  lim.append(lul);
  details.append(ul, lim);
  li.append(details);
  if (rep.overall !== 'ready') details.open = true;
  results.prepend(li);
}

const signedDialog = $('signedDialog');
function askAboutSignature(name, detail) {
  $('signedText').textContent = detail?.certified
    ? `${name} carries a certification signature.`
    : `${name} carries ${detail?.signatures > 1 ? `${detail.signatures} digital signatures` : 'a digital signature'}.`;
  return new Promise((resolve) => {
    signedDialog.addEventListener('close', () => resolve(signedDialog.returnValue === 'continue'), { once: true });
    signedDialog.showModal();
  });
}

let asked = false;

async function handle(files) {
  if (busy) return;
  const list = Array.from(files);
  if (list.length === 0) return;

  // Read the form once, so edits made while files are processing cannot
  // change what gets written or logged for this batch.
  const recipients = splitRecipients(recipient.value);
  const job = { ...SETTINGS, firm: firm.value.trim(), appVersion: APP_VERSION };

  // The first time, ask the browser to keep the register (a click got us here).
  if (!asked) {
    asked = true;
    askToPersist().then(renderStorage);
  }

  busy = true;
  say('');
  const failed = [];
  const made = [];
  let review = 0;
  const total = list.length * recipients.length;
  let n = 0;

  for (const file of list) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      failed.push(/\.(docx?|rtf|odt)$/i.test(file.name) ? `${file.name} is a Word file. Save it as a PDF first.` : `${file.name} isn't a PDF.`);
      continue;
    }
    let bytes;
    let acknowledged = false;
    let before = null;
    for (const to of recipients) {
      n++;
      const batch = total > 1 ? ` (${n} of ${total})` : '';
      const label = to && recipients.length > 1 ? `${file.name}, for ${to}` : file.name;
      try {
        working(label, 0, `Reading${batch}`);
        bytes ??= new Uint8Array(await file.arrayBuffer());
        const run = () =>
          protect(bytes, {
            ...job,
            recipient: to,
            acknowledgeSignature: acknowledged,
            fileName: file.name,
            onProgress: (done, all) => working(label, done / all, `Page ${done} of ${all}${batch}`),
            onStage: (s) => working(label, 1, `${s}${batch}`),
          });
        let result;
        try {
          result = await run();
        } catch (err) {
          if (!(err instanceof ProtectError && err.code === 'signed') || acknowledged) throw err;
          setSheet('empty');
          if (!(await askAboutSignature(file.name, err.detail))) {
            failed.push(`${file.name} was left unprotected because it is signed.`);
            break;
          }
          acknowledged = true;
          result = await run();
        }
        if (recipients.length > 1) result.name = nameFor(result.name, to);

        if (result.report.overall === 'failed') {
          // Keep the report, offer no download.
          addResult({ ...result, bytes: new Uint8Array() }, '', '', to);
          failed.push(`${label}: a check failed, so no copy was saved. See its report.`);
          continue;
        }
        before ??= await thumbnail(bytes);
        const after = await thumbnail(result.bytes);
        if (total === 1) download(result.bytes, result.name, 'application/pdf');
        addResult(result, before, after, to);
        stamp(after, result, to);
        if (result.report.overall === 'review') review++;
        ledger = await appendRecord(ledger, {
          copyId: result.copyId,
          mode: job.mode,
          sender: job.firm || null,
          recipient: to || null,
          file: file.name,
          output: result.name,
          pages: result.pages,
          inputSha256: result.report.input.sha256,
          outputSha256: result.report.output.sha256,
        });
        if (!(await persistLedger())) failed.push('This browser refused to save the list of copies. Save a backup now.');
        await renderLedger();
        made.push({ name: result.name, bytes: result.bytes });
      } catch (err) {
        failed.push(`${label}: ${err instanceof ProtectError || err?.code ? err.message : 'Something went wrong while protecting it.'}`);
        if (!(err instanceof ProtectError)) console.error(err);
      }
    }
  }

  // Several copies download as one ZIP file instead of a prompt for each.
  if (total > 1 && made.length) download(zip(made), `protected-copies-${today()}.zip`, 'application/zip');

  busy = false;
  fileInput.value = '';
  folderInput.value = '';
  if (!made.length && sheet.dataset.state === 'working') setSheet('empty');
  const where = total > 1 && made.length > 1 ? `${made.length} copies saved to your downloads in one ZIP file.` : 'Saved to your downloads.';
  if (failed.length) say(failed.join(' '), 'error');
  else if (review) say(`${where} ${review === 1 ? 'One copy has' : `${review} copies have`} points to review below.`, 'ok');
  else say(where, 'ok');
}

fileInput.addEventListener('change', () => handle(fileInput.files));
folderInput.addEventListener('change', () => handle(Array.from(folderInput.files).filter((f) => /\.pdf$/i.test(f.name))));

/** Files from a drop, including the PDFs inside dropped folders (and their sub-folders). */
async function droppedFiles(dt) {
  const entries = Array.from(dt.items ?? [])
    .map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null))
    .filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return Array.from(dt.files ?? []);
  const out = [];
  const walk = async (entry, depth) => {
    if (entry.isFile) {
      if (/\.pdf$/i.test(entry.name)) out.push(await new Promise((ok, no) => entry.file(ok, no)));
    } else if (entry.isDirectory && depth < 8) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
        if (!batch.length) break;
        for (const e of batch) await walk(e, depth + 1);
      }
    }
  };
  for (const e of entries) await walk(e, 0);
  return out;
}

// ---- tracing ----------------------------------------------------------------
const traceDrop = $('traceDrop');
const traceInput = $('traceFile');
const traceStatus = $('traceStatus');

function howText(found) {
  const d = found.detail ?? {};
  if (found.how === 'watermark') {
    return d.method === 'ledger'
      ? ` Read from the hidden pattern and matched to your list; chance of a false match ${fmtBound(d.falseMatchBound)}.`
      : ` Read from the hidden pattern, without your list (chance of a false reading ${fmtBound(d.falseMatchBound)}).`;
  }
  if (found.how === 'metadata') return ' Read from the file’s metadata.';
  return d.checked === false ? ' Read from the notice text (made before copy IDs had a check character).' : ' Read from the notice text; its check character matches.';
}

async function trace(file) {
  if (!file || busy) return;
  busy = true;
  traceStatus.className = 'status';
  traceStatus.textContent = `Looking for a copy ID in ${file.name}...`;
  const reportBox = $('traceReport');
  reportBox.replaceChildren();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const knownIds = [...new Set(ledger.map((r) => r.copyId).filter(Boolean))];
    const found = await traceFile(file, { knownIds });
    const rows = found.id ? findCopy(ledger, found.id) : [];
    const row = rows[rows.length - 1];
    if (!found.id) {
      traceStatus.className = 'status error';
      traceStatus.textContent = found.garbled
        ? `A copy ID was found in the text (“${found.garbled}”), but its check character does not match, so part of it was changed or misread. Try the screenshot of a page instead.`
        : 'No copy ID found. Try a sharper picture showing a few inches of the page, held straight.';
    } else {
      traceStatus.className = 'status ok';
      traceStatus.textContent =
        (row
          ? `Copy ${displayId(found.id)}: sent to ${row.recipient ?? 'an unrecorded recipient'} on ${new Date(row.time).toLocaleDateString('en-CA')} (${row.file}).`
          : `Possible copy ${displayId(found.id)}. It isn't in this browser's list: it was made on another computer, the list was cleared, or this is a false reading.`) +
        howText(found) +
        ' This shows which copy the file came from, not who shared it or where.';
      await renderLedger(row ? found.id : undefined);
    }
    const report = buildTraceReport({
      examined: { name: file.name, size: bytes.length, type: file.type || 'unknown', sha256: await sha256Hex(bytes) },
      found,
      record: row ?? null,
      matchingRecords: rows.length,
      chain: await verifyChain(ledger),
      chainHead: chainHead(ledger),
      registerSize: ledger.length,
      appVersion: APP_VERSION,
    });
    const base = `trace-${found.id ? displayId(found.id) : 'none'}-${today()}`;
    reportBox.append(
      link('Tracing report (HTML)', blobUrl(traceReportHtml(report), 'text/html'), `${base}.html`, 'textbutton'),
      link('Tracing report (JSON)', blobUrl(JSON.stringify(report, null, 1), 'application/json'), `${base}.json`, 'textbutton'),
    );
  } catch (err) {
    traceStatus.className = 'status error';
    traceStatus.textContent = err.message;
  }
  busy = false;
  traceInput.value = '';
}
traceInput.addEventListener('change', () => trace(traceInput.files[0]));

// Files can be dropped anywhere on the page. A drop on the tracing box is
// read for its copy ID; anywhere else it is protected.
let dragDepth = 0;
const zone = (e) => (e.target instanceof Element && e.target.closest('#traceDrop') ? 'trace' : 'sheet');
const clearDrag = () => {
  sheet.classList.remove('over');
  traceDrop.classList.remove('over');
};
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  const z = zone(e);
  traceDrop.classList.toggle('over', z === 'trace');
  sheet.classList.toggle('over', z === 'sheet');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) clearDrag();
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  const z = zone(e);
  clearDrag();
  if (!e.dataTransfer?.files?.length) return;
  if (z === 'trace') return trace(e.dataTransfer.files[0]);
  // Entries must be taken from the drop before the first await.
  const files = await droppedFiles(e.dataTransfer);
  if (!files.length) say('No PDFs found in what was dropped.', 'error');
  else handle(files);
});

// ---- installed app ----------------------------------------------------------
// Opening a PDF with the installed app (Chrome and Edge "Open with") hands it here.
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map((h) => h.getFile()));
    handle(files);
  });
}

// The service worker keeps a copy of this app so it opens without a network.
// It caches the app's own files only; documents never pass through it.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

loadLedger();
