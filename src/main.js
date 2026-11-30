import { hardenPdf, DEFAULT_NOTICE } from './harden.js';

const $ = (id) => document.getElementById(id);
const firm = $('firm');
const recipient = $('recipient');
const dpi = $('dpi');
const notice = $('notice');
const watermark = $('watermark');
const lock = $('lock');
const style = $('style');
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
notice.value = store.get('notice', DEFAULT_NOTICE);
watermark.checked = store.get('watermark', true);
lock.checked = store.get('lock', true);
dpi.value = store.get('dpi', '200');
style.value = store.get('style', 'discreet');
style.addEventListener('change', () => store.set('style', style.value));
firm.addEventListener('change', () => store.set('firm', firm.value.trim()));
notice.addEventListener('change', () => store.set('notice', notice.value));
watermark.addEventListener('change', () => store.set('watermark', watermark.checked));
lock.addEventListener('change', () => store.set('lock', lock.checked));
dpi.addEventListener('change', () => store.set('dpi', dpi.value));
$('resetNotice').addEventListener('click', () => {
  notice.value = DEFAULT_NOTICE;
  store.set('notice', DEFAULT_NOTICE);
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
  download(rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'agentpoison_ledger.csv', 'text/csv');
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
  const verdict = result.check.ok
    ? el('span', 'verdict ok', 'Checked: the only text left in this file is the notice.')
    : el('span', 'verdict warn', 'Could not confirm the result. Open the file and look it over before sending.');
  body.append(a, detail, verdict);

  if (result.check.text) {
    const more = el('details', 'seen');
    more.append(el('summary', '', 'What a text-reading AI tool gets from this file'), el('p', '', result.check.text));
    body.append(more);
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
    recipient: recipient.value.trim() || 'Not recorded',
    noticeTemplate: notice.value,
    dpi: Number(dpi.value),
    watermark: watermark.checked,
    lock: lock.checked,
    style: style.value,
  };

  busy = true;
  drop.classList.add('busy');
  const failed = [];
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
        noticeTemplate: job.noticeTemplate,
        title: file.name.replace(/\.pdf$/i, ''),
        dpi: job.dpi,
        watermark: job.watermark,
        lock: job.lock,
        style: job.style,
        onProgress: (done, total) => {
          say(`Working on ${file.name}: page ${done} of ${total}`);
          setProgress((index + done / total) / list.length);
        },
      });
      const outName = file.name.replace(/\.pdf$/i, '') + '.protected.pdf';
      const url = download(result.bytes, outName, 'application/pdf', { keep: true });
      addResult(outName, url, result);
      if (!result.check.ok) unconfirmed++;
      ledger.push({
        copyId: result.copyId,
        date: new Date().toLocaleDateString('en-CA'),
        recipient: job.recipient,
        file: file.name,
        output: outName,
      });
      store.set('ledger', ledger);
      renderLedger();
      made++;
    } catch (err) {
      failed.push(`${file.name}: ${err.message}`);
    }
  }

  busy = false;
  drop.classList.remove('busy');
  setProgress(null);
  fileInput.value = '';
  if (failed.length) {
    say(failed.join(' '), 'error');
  } else if (unconfirmed) {
    say('Done, but a copy could not be confirmed. Open it and look it over before sending.', 'error');
  } else {
    say(
      made === 1
        ? 'Done. The protected copy is in your downloads folder.'
        : `Done. ${made} protected copies are in your downloads folder.`,
      'ok',
    );
  }
}

fileInput.addEventListener('change', () => handle(fileInput.files));

// Files can be dropped anywhere on the page, not only on the box.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  drop.classList.add('over');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) drop.classList.remove('over');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  drop.classList.remove('over');
  if (e.dataTransfer?.files?.length) handle(e.dataTransfer.files);
});

renderLedger();
