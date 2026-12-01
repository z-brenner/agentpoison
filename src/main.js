import { hardenPdf, traceFile, DEFAULT_NOTICE } from './harden.js';
import { coverNote, PROTECTIVE_ORDER_CLAUSE } from './paperwork.js';

const $ = (id) => document.getElementById(id);
const firm = $('firm');
const recipient = $('recipient');
const dpi = $('dpi');
const notice = $('notice');
const watermark = $('watermark');
const lock = $('lock');
const drop = $('drop');
const fileInput = $('file');
const status = $('status');
const results = $('results');
const progress = $('progress');
const bar = $('bar');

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
};

firm.value = store.get('firm', '');
notice.value = store.get('noticeText', DEFAULT_NOTICE);
watermark.checked = store.get('watermark', true);
lock.checked = store.get('lockFile', false);
dpi.value = store.get('dpi', '200');
firm.addEventListener('change', () => store.set('firm', firm.value.trim()));
notice.addEventListener('change', () => store.set('noticeText', notice.value));
watermark.addEventListener('change', () => store.set('watermark', watermark.checked));
lock.addEventListener('change', () => store.set('lockFile', lock.checked));
dpi.addEventListener('change', () => store.set('dpi', dpi.value));
$('resetNotice').addEventListener('click', () => {
  notice.value = DEFAULT_NOTICE;
  store.set('noticeText', DEFAULT_NOTICE);
});

// ---- ledger -----------------------------------------------------------------
let ledger = store.get('ledger', []);

function renderLedger() {
  const body = document.querySelector('#ledger tbody');
  body.replaceChildren(
    ...ledger
      .slice()
      .reverse()
      .map((row) => {
        const tr = document.createElement('tr');
        for (const value of [row.copyId, row.date, row.recipient, row.file]) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        tr.firstChild.className = 'mono';
        return tr;
      }),
  );
  const empty = ledger.length === 0;
  $('ledgerEmpty').hidden = !empty;
  $('ledger').hidden = empty;
  $('exportLedger').disabled = empty;
  $('clearLedger').hidden = empty;
}

// keep: leave the link working for as long as the page is open. Used for the
// protected PDFs, whose links stay on screen. The browser frees them when the
// page closes.
function download(bytes, name, type, { keep = false } = {}) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  if (!keep) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return url;
}

$('exportLedger').addEventListener('click', () => {
  const cell = (v) => `"${String(v).replaceAll('"', '""')}"`;
  const rows = [['copy_id', 'date', 'recipient', 'source_file', 'output_file']];
  for (const r of ledger) rows.push([r.copyId, r.date, r.recipient, r.file, r.output]);
  download(rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'protected_copies.csv', 'text/csv');
});

let clearArmed = false;
$('clearLedger').addEventListener('click', (e) => {
  if (!clearArmed) {
    clearArmed = true;
    e.target.textContent = 'Click again to clear the whole list';
    setTimeout(() => {
      clearArmed = false;
      e.target.textContent = 'Clear list';
    }, 4000);
    return;
  }
  ledger = [];
  store.set('ledger', ledger);
  clearArmed = false;
  e.target.textContent = 'Clear list';
  renderLedger();
});

// ---- processing -------------------------------------------------------------
let busy = false;

function say(text, kind = '') {
  status.textContent = text;
  status.className = `status ${kind}`;
}

function setProgress(fraction) {
  progress.hidden = fraction === null;
  if (fraction !== null) bar.style.width = `${Math.round(fraction * 100)}%`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function addResult(name, url, result) {
  const li = el('li');

  if (result.check.preview) {
    const img = el('img', 'thumb');
    img.src = result.check.preview;
    img.alt = `First page of ${name}`;
    li.append(img);
  }

  const body = el('div', 'resultbody');
  const a = el('a', '', name);
  a.href = url;
  a.download = name;
  const mb = (result.bytes.length / 1048576).toFixed(1);
  const detail = el(
    'span',
    'detail',
    `${result.pages} page${result.pages === 1 ? '' : 's'}, ${mb} MB, copy ID ${result.copyId}`,
  );
  body.append(a, detail);
  if (!result.check.textOk) {
    body.append(el('span', 'verdict warn', 'Could not confirm the result. Look the file over before sending.'));
  } else if (result.check.markOk === false) {
    body.append(el('span', 'verdict warn', 'The hidden copy ID did not read back (dark or busy page). The printed notice still carries it.'));
  } else {
    body.append(el('span', 'verdict ok', 'Checked and ready to send.'));
  }

  li.append(body);
  results.prepend(li);
}

async function handle(files) {
  if (busy) return;
  const list = Array.from(files);
  if (list.length === 0) return;

  if (!firm.value.trim()) {
    say('Enter your name or firm first, then drop the file again.', 'error');
    firm.focus();
    return;
  }
  if (!notice.value.includes('{copy_id}')) {
    say('The notice wording needs {copy_id} in it. Open "Options" to fix it.', 'error');
    return;
  }

  // Read the form once, so edits made while files are processing cannot
  // change what gets printed or logged for this batch.
  const job = {
    firm: firm.value.trim(),
    recipient: recipient.value.trim(),
    noticeTemplate: notice.value,
    dpi: Number(dpi.value),
    watermark: watermark.checked,
    lock: lock.checked,
  };

  busy = true;
  drop.classList.add('busy');
  const failed = [];
  const sentFiles = [];
  let made = 0;
  let unconfirmed = 0;

  for (const [index, file] of list.entries()) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      failed.push(
        /\.(docx?|rtf|odt)$/i.test(file.name)
          ? `${file.name}: save it as a PDF from Word first.`
          : `${file.name}: only PDF files are supported.`,
      );
      continue;
    }
    try {
      say(`Working on ${file.name}...`);
      setProgress(index / list.length);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await hardenPdf(bytes, {
        firm: job.firm,
        recipient: job.recipient,
        noticeTemplate: job.noticeTemplate,
        title: file.name.replace(/\.pdf$/i, ''),
        dpi: job.dpi,
        watermark: job.watermark,
        lock: job.lock,
        onProgress: (done, total) => {
          say(`Working on ${file.name}: page ${done} of ${total}`);
          setProgress((index + done / total) / list.length);
        },
      });
      const outName = file.name.replace(/\.pdf$/i, '') + '.protected.pdf';
      const url = download(result.bytes, outName, 'application/pdf', { keep: true });
      addResult(outName, url, result);
      if (!result.check.textOk) unconfirmed++;
      ledger.push({
        copyId: result.copyId,
        date: new Date().toLocaleDateString('en-CA'),
        recipient: job.recipient || 'Not recorded',
        file: file.name,
        output: outName,
      });
      store.set('ledger', ledger);
      renderLedger();
      made++;
      sentFiles.push(file.name);
    } catch (err) {
      failed.push(`${file.name}: ${err.message}`);
    }
  }

  busy = false;
  drop.classList.remove('busy');
  setProgress(null);
  fileInput.value = '';
  if (made) showNote(job, sentFiles);
  if (failed.length) {
    say(failed.join(' '), 'error');
  } else if (unconfirmed) {
    say('Done, but a copy could not be confirmed. Open it and look it over before sending.', 'error');
  } else {
    say(
      made === 1
        ? 'Done. The protected copy is in your downloads.'
        : `Done. ${made} protected copies are in your downloads.`,
      'ok',
    );
  }
}

fileInput.addEventListener('change', () => handle(fileInput.files));

// ---- cover note and protective order clause -------------------------------
function showNote(job, files) {
  $('noteText').textContent = coverNote({ recipient: job.recipient, files });
  $('clauseText').textContent = PROTECTIVE_ORDER_CLAUSE;
  $('note').hidden = false;
}

function copyButton(button, source) {
  button.addEventListener('click', async () => {
    const label = button.textContent;
    try {
      await navigator.clipboard.writeText($(source).textContent);
      button.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren($(source));
      button.textContent = 'Press Ctrl+C';
    }
    setTimeout(() => (button.textContent = label), 2000);
  });
}
copyButton($('copyNote'), 'noteText');
copyButton($('copyClause'), 'clauseText');

// ---- tracing ----------------------------------------------------------------
const traceDrop = $('traceDrop');
const traceInput = $('traceFile');
const traceStatus = $('traceStatus');

async function trace(file) {
  if (!file || busy) return;
  busy = true;
  traceStatus.className = 'status';
  traceStatus.textContent = `Reading ${file.name}...`;
  try {
    const found = await traceFile(file);
    if (!found.id) {
      traceStatus.className = 'status error';
      traceStatus.textContent =
        'No copy ID found. A screenshot needs to show at least a few inches of the page, upright and not heavily compressed.';
    } else {
      const row = ledger.find((r) => r.copyId === found.id);
      traceStatus.className = 'status ok';
      traceStatus.textContent = row
        ? `Copy ID ${found.id}. Made on ${row.date} from ${row.file} for: ${row.recipient}.`
        : `Copy ID ${found.id}. It is not in the list on this computer, so it was made in another browser or the list was cleared.`;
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
// read for its copy ID; a drop anywhere else is protected.
let dragDepth = 0;
const overTrace = (e) => e.target instanceof Element && e.target.closest('#traceDrop');
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  traceDrop.classList.toggle('over', Boolean(overTrace(e)));
  drop.classList.toggle('over', !overTrace(e));
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    drop.classList.remove('over');
    traceDrop.classList.remove('over');
  }
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  drop.classList.remove('over');
  traceDrop.classList.remove('over');
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  if (overTrace(e)) trace(files[0]);
  else handle(files);
});

renderLedger();
