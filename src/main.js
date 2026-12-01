import '@fontsource/libre-caslon-display/400.css';
import '@fontsource-variable/schibsted-grotesk/index.css';
import './style.css';
import { hardenPdf, traceFile, DEFAULT_NOTICE } from './harden.js';
import { coverNote, passwordMessage, PROTECTIVE_ORDER_CLAUSE } from './paperwork.js';
import { newPassword } from './password.js';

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
const usePassword = $('usePassword');
const password = $('password');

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
notice.value = store.get('noticeWording', DEFAULT_NOTICE);
watermark.checked = store.get('watermark', true);
lock.checked = store.get('lockFile', false);
dpi.value = store.get('dpi', '200');
firm.addEventListener('change', () => store.set('firm', firm.value.trim()));
notice.addEventListener('change', () => store.set('noticeWording', notice.value));
watermark.addEventListener('change', () => store.set('watermark', watermark.checked));
lock.addEventListener('change', () => store.set('lockFile', lock.checked));
dpi.addEventListener('change', () => store.set('dpi', dpi.value));
// The password setting is remembered; the password itself is not, so each
// recipient gets a fresh one. A new recipient gets a new password.
usePassword.checked = store.get('usePassword', false);
password.value = newPassword();
const showPassword = () => ($('passwordRow').hidden = !usePassword.checked);
showPassword();
usePassword.addEventListener('change', () => {
  store.set('usePassword', usePassword.checked);
  showPassword();
});
$('newPassword').addEventListener('click', () => (password.value = newPassword()));
recipient.addEventListener('change', () => (password.value = newPassword()));

$('resetNotice').addEventListener('click', () => {
  notice.value = DEFAULT_NOTICE;
  store.set('noticeWording', DEFAULT_NOTICE);
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---- the list of copies -------------------------------------------------------
let ledger = store.get('ledger', []);

function renderLedger(highlight) {
  const body = document.querySelector('#ledger tbody');
  body.replaceChildren(
    ...ledger
      .slice()
      .reverse()
      .map((row) => {
        const tr = el('tr', row.copyId === highlight ? 'hit' : '');
        for (const value of [row.copyId, row.date, row.recipient, row.file]) tr.append(el('td', '', value));
        return tr;
      }),
  );
  const empty = ledger.length === 0;
  $('ledgerEmpty').hidden = !empty;
  document.querySelector('.tablewrap').hidden = empty;
  $('exportLedger').hidden = empty;
  $('clearLedger').hidden = empty;
}

// keep: leave the link working while the page is open, for the protected PDFs
// whose links stay on screen. The browser frees them when the page closes.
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
  const rows = [['copy_id', 'date', 'recipient', 'source_file', 'output_file', 'password']];
  for (const r of ledger) rows.push([r.copyId, r.date, r.recipient, r.file, r.output, r.password ?? '']);
  download(rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'protected_copies.csv', 'text/csv');
});

let clearArmed = false;
$('clearLedger').addEventListener('click', (e) => {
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
  store.set('ledger', ledger);
  clearArmed = false;
  e.target.textContent = 'Clear list';
  renderLedger();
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

function stamp(result, to) {
  $('preview').src = result.check.preview;
  $('preview').alt = `First page of the protected copy, copy ID ${result.copyId}`;
  $('stampId').textContent = `Copy ${result.copyId}`;
  $('stampTo').textContent = to ? `for ${to}` : '';
  setSheet('done');
  void sheet.offsetWidth; // restart the stamp animation for each new file
  sheet.classList.add('stamped');
}

function addResult(name, url, result) {
  const li = el('li');
  const text = el('div');
  text.append(
    el('span', 'result-name', name),
    el('span', 'result-meta', `${result.pages} page${result.pages === 1 ? '' : 's'}, copy ${result.copyId}`),
  );
  if (result.password) text.append(el('span', 'result-password', `Password: ${result.password}`));
  if (!result.check.textOk) {
    text.append(el('span', 'result-warn', 'Could not confirm the result. Look it over before sending.'));
  } else if (result.check.markOk === false) {
    text.append(el('span', 'result-warn', 'The hidden copy ID did not read back. Dark or busy pages can cause this.'));
  }
  const a = el('a', 'button quiet', 'Download');
  a.href = url;
  a.download = name;
  li.append(text, a);
  results.prepend(li);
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
    say('The notice in Settings needs {copy_id} in it.', 'error');
    return;
  }
  if (usePassword.checked && password.value.trim().length < 4) {
    say('Choose a password of at least 4 characters, or click New password.', 'error');
    password.focus();
    return;
  }

  // Read the form once, so edits made while files are processing cannot
  // change what gets written or logged for this batch.
  const job = {
    firm: firm.value.trim(),
    recipient: recipient.value.trim(),
    noticeTemplate: notice.value,
    dpi: Number(dpi.value),
    watermark: watermark.checked,
    lock: lock.checked,
    password: usePassword.checked ? password.value.trim() : '',
  };

  busy = true;
  say('');
  const failed = [];
  const sentFiles = [];
  let made = 0;
  let unconfirmed = 0;

  for (const [index, file] of list.entries()) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      failed.push(
        /\.(docx?|rtf|odt)$/i.test(file.name)
          ? `${file.name} is a Word file. Save it as a PDF first.`
          : `${file.name} isn't a PDF.`,
      );
      continue;
    }
    try {
      const batch = list.length > 1 ? ` (file ${index + 1} of ${list.length})` : '';
      working(file.name, 0, `Reading${batch}`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await hardenPdf(bytes, {
        ...job,
        title: file.name.replace(/\.pdf$/i, ''),
        onProgress: (done, total) => working(file.name, done / total, `Page ${done} of ${total}${batch}`),
        onFinishing: () => working(file.name, 1, `Saving and checking${batch}`),
      });
      const outName = file.name.replace(/\.pdf$/i, '') + '.protected.pdf';
      const url = download(result.bytes, outName, 'application/pdf', { keep: true });
      addResult(outName, url, { ...result, password: job.password });
      stamp(result, job.recipient);
      if (!result.check.textOk) unconfirmed++;
      ledger.push({
        copyId: result.copyId,
        date: new Date().toLocaleDateString('en-CA'),
        recipient: job.recipient || 'Not recorded',
        file: file.name,
        output: outName,
        ...(job.password ? { password: job.password } : {}),
      });
      store.set('ledger', ledger);
      renderLedger();
      made++;
      sentFiles.push(outName);
    } catch (err) {
      failed.push(`${file.name}: ${err.message}`);
    }
  }

  busy = false;
  fileInput.value = '';
  if (!made) setSheet('empty');
  if (made) showNote(job, sentFiles);
  if (failed.length) {
    say(failed.join(' '), 'error');
  } else if (unconfirmed) {
    say('Saved, but one copy could not be confirmed. Look it over before sending.', 'error');
  } else {
    say(made === 1 ? 'Saved to your downloads.' : `${made} copies saved to your downloads.`, 'ok');
  }
}

fileInput.addEventListener('change', () => handle(fileInput.files));

// ---- cover note and protective order clause -------------------------------
function showNote(job, files) {
  $('noteText').textContent = coverNote({ recipient: job.recipient, files, password: job.password });
  $('passwordNote').hidden = !job.password;
  if (job.password) $('passwordText').textContent = passwordMessage({ files, password: job.password });
  $('clauseText').textContent = PROTECTIVE_ORDER_CLAUSE;
  $('note').hidden = false;
}

function copyButton(button, source) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($(source).textContent);
      button.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren($(source));
      button.textContent = 'Selected. Press Ctrl+C';
    }
    setTimeout(() => (button.textContent = label), 2000);
  });
}
copyButton($('copyNote'), 'noteText');
copyButton($('copyClause'), 'clauseText');
copyButton($('copyPassword'), 'passwordText');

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
    const known = [...new Set(ledger.map((r) => r.password).filter(Boolean))];
    const found = await traceFile(file, known);
    if (!found.id) {
      traceStatus.className = 'status error';
      traceStatus.textContent =
        'No copy ID found. Try a sharper picture showing a few inches of the page, held straight.';
    } else {
      const row = ledger.find((r) => r.copyId === found.id);
      traceStatus.className = 'status ok';
      traceStatus.textContent = row
        ? `Copy ${found.id}: sent to ${row.recipient} on ${row.date} (${row.file}).`
        : `Copy ${found.id}. It isn't in this browser's list, so it was made on another computer or the list was cleared.`;
      renderLedger(row ? found.id : undefined);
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
  traceDrop.classList.toggle('over', Boolean(overTrace(e)));
  sheet.classList.toggle('over', !overTrace(e));
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) clearDrag();
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  clearDrag();
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  if (overTrace(e)) trace(files[0]);
  else handle(files);
});

renderLedger();
