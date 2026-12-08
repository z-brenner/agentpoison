import '@fontsource/libre-caslon-display/400.css';
import '@fontsource-variable/schibsted-grotesk/index.css';
import './style.css';
import { protect, traceFile, DEFAULT_NOTICE, ProtectError } from './protect.js';
import { openPdf, renderPage, release } from './pdfjs.js';
import { reportHtml, reportJson, OVERALL_LABEL, STATUS_LABEL } from './report.js';
import {
  importCertificates,
  assessCertificate,
  certificateLabel,
  serializeCertificate,
  deserializeCertificate,
  CertificateImportError,
} from './crypto/x509.js';
import { appendRecord, verifyChain, migrateLegacy, toCsv, toJson, findCopy } from './ledger.js';

const APP_VERSION = '0.2.0';
const $ = (id) => document.getElementById(id);
const firm = $('firm');
const recipient = $('recipient');
const dpi = $('dpi');
const notice = $('notice');
const watermark = $('watermark');
const lock = $('lock');
const sheet = $('drop');
const fileInput = $('file');
const status = $('status');
const results = $('results');

// ---- small saved settings (this browser only) ------------------------------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`agentpoison.${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`agentpoison.${key}`, JSON.stringify(value));
    } catch {
      /* private browsing or storage full: carry on without saving */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(`agentpoison.${key}`);
    } catch {
      /* ignore */
    }
  },
};

const radios = (name) => [...document.querySelectorAll(`input[name="${name}"]`)];
const chosen = (name) => radios(name).find((r) => r.checked)?.value;
const choose = (name, value) => radios(name).forEach((r) => (r.checked = r.value === value));

firm.value = store.get('firm', '');
notice.value = store.get('noticeWording', DEFAULT_NOTICE);
watermark.checked = store.get('watermark', true);
lock.checked = store.get('lockFile', false);
dpi.value = store.get('dpi', '200');
choose('mode', store.get('mode', 'standard'));
choose('pages', store.get('pages', 'original'));
$('allowPrint').checked = store.get('allowPrint', true);
$('allowCopy').checked = store.get('allowCopy', false);

firm.addEventListener('change', () => store.set('firm', firm.value.trim()));
notice.addEventListener('change', () => store.set('noticeWording', notice.value));
watermark.addEventListener('change', () => store.set('watermark', watermark.checked));
lock.addEventListener('change', () => store.set('lockFile', lock.checked));
dpi.addEventListener('change', () => store.set('dpi', dpi.value));
$('allowPrint').addEventListener('change', (e) => store.set('allowPrint', e.target.checked));
$('allowCopy').addEventListener('change', (e) => store.set('allowCopy', e.target.checked));
$('resetNotice').addEventListener('click', () => {
  notice.value = DEFAULT_NOTICE;
  store.set('noticeWording', DEFAULT_NOTICE);
});

function syncMode() {
  const mode = chosen('mode');
  const pages = chosen('pages');
  $('cryptoPanel').hidden = mode !== 'cryptographic';
  $('lockField').hidden = mode === 'cryptographic';
  $('dpiField').hidden = pages !== 'image';
  store.set('mode', mode);
  store.set('pages', pages);
}
radios('mode').forEach((r) => r.addEventListener('change', syncMode));
radios('pages').forEach((r) => r.addEventListener('change', syncMode));
syncMode();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// keep: leave the link working while the page is open, for files whose links
// stay on screen. The browser frees them when the page closes.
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

// ---- recipient certificates (public certificates only, this browser) -------
let certs = []; // {cert, label, sha256, assessment}

async function loadCerts() {
  const saved = store.get('certificates', []);
  for (const s of saved) {
    try {
      const cert = await deserializeCertificate(s);
      certs.push({ cert, label: certificateLabel(cert), sha256: cert.sha256, assessment: assessCertificate(cert) });
    } catch {
      /* unreadable entry: skip it */
    }
  }
  renderCerts();
}

function saveCerts() {
  store.set('certificates', certs.map((c) => serializeCertificate(c.cert)));
}

function renderCerts() {
  const list = $('certList');
  list.replaceChildren(
    ...certs.map((c, i) => {
      const li = el('li', c.assessment.usable ? '' : 'unusable');
      const head = el('div', 'cert-head');
      head.append(el('strong', '', c.label));
      const remove = el('button', 'textbutton', 'Forget');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        certs.splice(i, 1);
        saveCerts();
        renderCerts();
      });
      head.append(remove);
      li.append(head);
      const issuer = c.cert.issuer ? `Issued by ${c.cert.issuer}` : '';
      const until = c.cert.notAfter ? ` · valid until ${new Date(c.cert.notAfter).toLocaleDateString()}` : '';
      li.append(el('span', 'cert-meta', `${issuer}${until} · ${c.cert.key.type === 'ec' ? `EC ${c.cert.key.curve}` : `RSA ${c.cert.key.bits}`}`));
      const fp = el('code', 'fingerprint', `SHA-256 ${c.sha256}`);
      li.append(fp);
      for (const p of c.assessment.problems) li.append(el('span', 'result-warn', `Cannot be used: ${p}`));
      for (const w of c.assessment.warnings) li.append(el('span', 'cert-warn', w));
      return li;
    }),
  );
}

async function addCertFiles(files) {
  const cs = $('certStatus');
  cs.className = 'status';
  const messages = [];
  for (const file of files) {
    try {
      const found = await importCertificates(new Uint8Array(await file.arrayBuffer()));
      // The end-entity certificates; CA certificates bundled with them are not recipients.
      const people = found.filter((c) => !c.isCA || c.selfIssued);
      for (const cert of people) {
        if (certs.some((c) => c.sha256 === cert.sha256)) continue;
        certs.push({ cert, label: certificateLabel(cert), sha256: cert.sha256, assessment: assessCertificate(cert) });
        messages.push(`Added ${certificateLabel(cert)}.`);
      }
      if (!people.length) messages.push(`${file.name} holds only certificate-authority certificates, not a person's.`);
    } catch (err) {
      messages.push(err instanceof CertificateImportError ? `${file.name}: ${err.message}` : `${file.name} could not be read.`);
    }
  }
  saveCerts();
  renderCerts();
  cs.textContent = messages.join(' ');
  $('certFile').value = '';
}
$('certFile').addEventListener('change', () => addCertFiles([...$('certFile').files]));

// ---- the ledger ----------------------------------------------------------------
let ledger = [];

async function loadLedger() {
  const chained = store.get('ledger2', null);
  if (chained) {
    ledger = chained;
  } else {
    const legacy = store.get('ledger', []);
    ledger = legacy.length ? await migrateLegacy(legacy) : [];
    store.set('ledger2', ledger);
    // The old list stays until the user clears it, so nothing is lost if the migration is wrong.
  }
  await renderLedger();
}

async function renderLedger(highlight) {
  const body = document.querySelector('#ledger tbody');
  const mode = { standard: 'Standard', verified: 'Verified', cryptographic: 'Encrypted' };
  body.replaceChildren(
    ...ledger
      .slice()
      .reverse()
      .map((row) => {
        const tr = el('tr', row.copyId === highlight ? 'hit' : '');
        const date = row.time ? new Date(row.time).toLocaleDateString('en-CA') : '';
        for (const value of [row.copyId, date, mode[row.mode] ?? '', row.recipient ?? '', row.file ?? '']) tr.append(el('td', '', value));
        return tr;
      }),
  );
  const empty = ledger.length === 0;
  $('ledgerEmpty').hidden = !empty;
  document.querySelector('.tablewrap').hidden = empty;
  for (const id of ['exportCsv', 'exportJson', 'clearLedger']) $(id).hidden = empty;
  const chain = await verifyChain(ledger);
  const cs = $('chainStatus');
  cs.className = chain.ok ? '' : 'chain-bad';
  cs.textContent = empty ? '' : chain.ok ? `Record chain intact (${chain.records}).` : `Record chain broken at entry ${chain.firstBad + 1}: ${chain.reason}.`;
}

$('exportCsv').addEventListener('click', () => download(toCsv(ledger), 'agentpoison-copies.csv', 'text/csv'));
$('exportJson').addEventListener('click', () => download(toJson(ledger), 'agentpoison-copies.json', 'application/json'));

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
  ledger = [];
  store.set('ledger2', ledger);
  store.remove('ledger');
  clearArmed = false;
  e.target.textContent = 'Clear list';
  await renderLedger();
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
  $('preview').alt = `First page of the protected copy, copy ID ${result.copyId}`;
  $('stampTitle').textContent = result.report.mode === 'cryptographic' ? 'Encrypted' : 'Protected';
  $('stampId').textContent = `Copy ${result.copyId}`;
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

function addResult(result, before, after) {
  const rep = result.report;
  const li = el('li', `result ${rep.overall}`);
  const top = el('div', 'result-top');
  const text = el('div');
  text.append(
    el('span', 'result-name', result.name),
    el('span', 'result-meta', `${rep.modeLabel} · ${result.pages} page${result.pages === 1 ? '' : 's'} · copy ${result.copyId}`),
    el('span', `result-state ${rep.overall}`, OVERALL_LABEL[rep.overall]),
  );
  const actions = el('div', 'result-actions');
  actions.append(link('Download', blobUrl(result.bytes, 'application/pdf'), result.name, 'button'));
  top.append(text, actions);
  li.append(top);

  if (before || after) {
    const pv = el('div', 'previews');
    for (const [label, src] of [['Original', before], [rep.mode === 'cryptographic' ? 'What other readers show' : 'Protected copy', after]]) {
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
  if (result.encryptedOnly) {
    more.append(link('Encrypted file without cover page', blobUrl(result.encryptedOnly.bytes, 'application/pdf'), result.encryptedOnly.name, 'textbutton'));
  }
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

async function handle(files) {
  if (busy) return;
  const list = Array.from(files);
  if (list.length === 0) return;

  if (!firm.value.trim()) {
    say('Add your name or firm first. It goes in the notice.', 'error');
    firm.focus();
    return;
  }
  if (!notice.value.includes('{copy_id}')) {
    say('The notice in Advanced settings needs {copy_id} in it.', 'error');
    return;
  }
  const mode = chosen('mode');
  const usable = certs.filter((c) => c.assessment.usable);
  if (mode === 'cryptographic' && !usable.length) {
    say('Add at least one usable recipient certificate for Cryptographic protection.', 'error');
    $('certDrop').focus();
    return;
  }

  // Read the form once, so edits made while files are processing cannot
  // change what gets written or logged for this batch.
  const job = {
    mode,
    pages: chosen('pages'),
    firm: firm.value.trim(),
    recipient: recipient.value.trim(),
    noticeTemplate: notice.value,
    dpi: Number(dpi.value),
    watermark: watermark.checked,
    lock: lock.checked && mode !== 'cryptographic',
    certificates: usable.map((c) => ({ cert: c.cert, label: c.label, sha256: c.sha256, warnings: c.assessment.warnings })),
    permissions: { print: $('allowPrint').checked, copy: $('allowCopy').checked },
    appVersion: APP_VERSION,
  };

  busy = true;
  say('');
  const failed = [];
  let made = 0;
  let review = 0;

  for (const [index, file] of list.entries()) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      failed.push(/\.(docx?|rtf|odt)$/i.test(file.name) ? `${file.name} is a Word file. Save it as a PDF first.` : `${file.name} isn't a PDF.`);
      continue;
    }
    const batch = list.length > 1 ? ` (file ${index + 1} of ${list.length})` : '';
    try {
      working(file.name, 0, `Reading${batch}`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const run = (extra = {}) =>
        protect(bytes, {
          ...job,
          ...extra,
          fileName: file.name,
          onProgress: (done, total) => working(file.name, done / total, `Page ${done} of ${total}${batch}`),
          onStage: (s) => working(file.name, 1, `${s}${batch}`),
        });
      let result;
      try {
        result = await run();
      } catch (err) {
        if (!(err instanceof ProtectError && err.code === 'signed')) throw err;
        setSheet('empty');
        if (!(await askAboutSignature(file.name, err.detail))) {
          failed.push(`${file.name} was left unprotected because it is signed.`);
          continue;
        }
        result = await run({ acknowledgeSignature: true });
      }

      if (result.report.overall === 'failed') {
        // Keep the report, offer no download.
        addResult({ ...result, bytes: new Uint8Array(), encryptedOnly: null }, '', '');
        results.firstChild.querySelector('.result-actions a.button')?.remove();
        failed.push(`${file.name}: a check failed, so no copy was saved. See its report.`);
        continue;
      }
      const [before, after] = await Promise.all([thumbnail(bytes), thumbnail(result.bytes)]);
      download(result.bytes, result.name, 'application/pdf');
      addResult(result, before, after);
      stamp(after, result, job.recipient);
      if (result.report.overall === 'review') review++;
      ledger = await appendRecord(ledger, {
        copyId: result.copyId,
        mode: job.mode,
        sender: job.firm,
        recipient: job.recipient || null,
        file: file.name,
        output: result.name,
        pages: result.pages,
        inputSha256: result.report.input.sha256,
        outputSha256: result.report.output.sha256,
        certificates: job.mode === 'cryptographic' ? job.certificates.map((c) => c.sha256) : null,
      });
      store.set('ledger2', ledger);
      await renderLedger();
      made++;
    } catch (err) {
      failed.push(`${file.name}: ${err instanceof ProtectError || err?.code ? err.message : 'Something went wrong while protecting it.'}`);
      if (!(err instanceof ProtectError)) console.error(err);
    }
  }

  busy = false;
  fileInput.value = '';
  if (!made && sheet.dataset.state === 'working') setSheet('empty');
  if (failed.length) say(failed.join(' '), 'error');
  else if (review) say(`Saved to your downloads. ${review === 1 ? 'One copy has' : `${review} copies have`} points to review below.`, 'ok');
  else say(made === 1 ? 'Saved to your downloads.' : `${made} copies saved to your downloads.`, 'ok');
}

fileInput.addEventListener('change', () => handle(fileInput.files));

// ---- tracing ----------------------------------------------------------------
const traceDrop = $('traceDrop');
const traceInput = $('traceFile');
const traceStatus = $('traceStatus');

async function trace(file) {
  if (!file || busy) return;
  busy = true;
  traceStatus.className = 'status';
  traceStatus.textContent = `Looking for a copy ID in ${file.name}...`;
  try {
    const knownIds = [...new Set(ledger.map((r) => r.copyId).filter(Boolean))];
    const found = await traceFile(file, { knownIds });
    if (!found.id) {
      traceStatus.className = 'status error';
      traceStatus.textContent = 'No copy ID found. Try a sharper picture showing a few inches of the page, held straight.';
    } else {
      const rows = findCopy(ledger, found.id);
      const row = rows[rows.length - 1];
      const how =
        found.how === 'watermark'
          ? found.detail?.method === 'ledger'
            ? ` Read from the hidden pattern and matched to your list with ${found.detail.distance} unclear bit(s); chance of a false match below ${found.detail.falseMatchBound.toExponential(1)}.`
            : ' Read from the hidden pattern.'
          : found.how === 'metadata'
            ? ' Read from the file’s metadata.'
            : ' Read from the notice text.';
      traceStatus.className = 'status ok';
      traceStatus.textContent =
        (row
          ? `Copy ${found.id}: sent to ${row.recipient ?? 'an unrecorded recipient'} on ${new Date(row.time).toLocaleDateString('en-CA')} (${row.file}).`
          : `Possible copy ${found.id}. It isn't in this browser's list: it was made on another computer, the list was cleared, or this is a false reading${found.detail?.falseMatchBound ? ` (chance at most ${(found.detail.falseMatchBound * 100).toFixed(1)}%)` : ''}.`) +
        how +
        ' This shows which copy the file came from, not who shared it or where.';
      await renderLedger(row ? found.id : undefined);
    }
  } catch (err) {
    traceStatus.className = 'status error';
    traceStatus.textContent = err.message;
  }
  busy = false;
  traceInput.value = '';
}
traceInput.addEventListener('change', () => trace(traceInput.files[0]));

// Files can be dropped anywhere on the page. A drop on the tracing box is
// read for its copy ID, on the certificate box imported as certificates,
// anywhere else protected.
let dragDepth = 0;
const zone = (e) => (e.target instanceof Element ? (e.target.closest('#traceDrop') ? 'trace' : e.target.closest('#certDrop') ? 'cert' : 'sheet') : 'sheet');
const clearDrag = () => {
  sheet.classList.remove('over');
  traceDrop.classList.remove('over');
  $('certDrop').classList.remove('over');
};
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  const z = zone(e);
  traceDrop.classList.toggle('over', z === 'trace');
  $('certDrop').classList.toggle('over', z === 'cert');
  sheet.classList.toggle('over', z === 'sheet');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) clearDrag();
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  const z = zone(e);
  clearDrag();
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  if (z === 'trace') trace(files[0]);
  else if (z === 'cert') addCertFiles([...files]);
  else handle(files);
});

loadCerts();
loadLedger();
