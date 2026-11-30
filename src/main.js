import { hardenPdf, DEFAULT_NOTICE } from './harden.js';

const $ = (id) => document.getElementById(id);
const firm = $('firm');
const recipient = $('recipient');
const dpi = $('dpi');
const notice = $('notice');
const drop = $('drop');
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
};

firm.value = store.get('firm', '');
notice.value = store.get('notice', DEFAULT_NOTICE);
firm.addEventListener('change', () => store.set('firm', firm.value.trim()));
notice.addEventListener('change', () => store.set('notice', notice.value));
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

function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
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

function addResult(name, url, detail) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.textContent = name;
  const span = document.createElement('span');
  span.textContent = detail;
  li.append(a, span);
  results.prepend(li);
}

async function handle(files) {
  if (busy) return;
  const list = Array.from(files);
  if (list.length === 0) return;

  if (!firm.value.trim()) {
    say('Enter your name or firm first.', 'error');
    firm.focus();
    return;
  }
  if (!recipient.value.trim()) {
    say('Enter the recipient first, so the copy can be traced to them.', 'error');
    recipient.focus();
    return;
  }
  if (!notice.value.includes('{copy_id}')) {
    say('The notice wording needs {copy_id} in it. Open "More options" to fix it.', 'error');
    return;
  }

  busy = true;
  drop.classList.add('busy');
  const failed = [];
  let made = 0;

  for (const file of list) {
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
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await hardenPdf(bytes, {
        firm: firm.value.trim(),
        noticeTemplate: notice.value,
        title: file.name.replace(/\.pdf$/i, ''),
        dpi: Number(dpi.value),
        onProgress: (done, total) => say(`Working on ${file.name}: page ${done} of ${total}`),
      });
      const outName = file.name.replace(/\.pdf$/i, '') + '.protected.pdf';
      const url = download(result.bytes, outName, 'application/pdf');
      const mb = (result.bytes.length / 1048576).toFixed(1);
      addResult(outName, url, `${result.pages} page${result.pages === 1 ? '' : 's'}, ${mb} MB, copy ID ${result.copyId}`);
      ledger.push({
        copyId: result.copyId,
        date: new Date().toLocaleDateString('en-CA'),
        recipient: recipient.value.trim(),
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
  fileInput.value = '';
  if (failed.length) {
    say(failed.join(' '), 'error');
  } else {
    say(
      made === 1
        ? 'Done. The protected copy is in your downloads folder. Open it and check every page before sending.'
        : `Done. ${made} protected copies are in your downloads folder. Open them and check every page before sending.`,
      'ok',
    );
  }
}

fileInput.addEventListener('change', () => handle(fileInput.files));
for (const type of ['dragenter', 'dragover']) {
  drop.addEventListener(type, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
}
for (const type of ['dragleave', 'drop']) {
  drop.addEventListener(type, (e) => {
    e.preventDefault();
    drop.classList.remove('over');
  });
}
drop.addEventListener('drop', (e) => handle(e.dataTransfer.files));
// Stop the browser from opening a PDF dropped outside the box.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

renderLedger();
