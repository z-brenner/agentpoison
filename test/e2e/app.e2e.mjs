// End-to-end test of the built app (dist/) in Chromium: dropping a file and
// getting the protected copy, the optional names, the signature dialog and
// tracing. Downloads are checked with independent tools (pdftotext, qpdf). Every network request the
// page makes is recorded; anything that leaves this machine fails the test.
//
//   npm run build && node --test test/e2e/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  chromium = null;
}
const DIST = resolve(new URL('../../dist/', import.meta.url).pathname);
const PDFJS = resolve(new URL('../../node_modules/pdfjs-dist/', import.meta.url).pathname);
const FIX = resolve(new URL('../../bench/fixtures/pdf/', import.meta.url).pathname);
const ready = chromium && existsSync(join(DIST, 'index.html'));

const TYPES = { '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.icc': 'application/octet-stream' };

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    // /__test/ serves pdf.js itself on a page without the app's CSP, so a test
    // can render with the same engine and browser the app uses.
    const root = path.startsWith('/__test/pdfjs/') ? PDFJS : DIST;
    if (path === '/__test/blank') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>t</title>');
    let file = resolve(join(root, path.replace(/^\/__test\/pdfjs\//, '/')));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

let server, browser, base, tmp;
const outside = [];
const consoleErrors = [];

async function newPage({ names = true } = {}) {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !['blob:', 'data:'].includes(u.protocol)) outside.push(r.url());
  });
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.goto(base);
  if (names) {
    await page.click('#optional summary');
    await page.fill('#firm', 'Example LLP');
    await page.fill('#recipient', 'Opposing Counsel');
  }
  return page;
}

async function protectFile(page, fixture) {
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await page.setInputFiles('#file', join(FIX, fixture));
  // The app offers no download when a check fails; report which one instead of
  // timing out.
  const refused = page
    .waitForSelector('#results li.result .result-state.failed', { timeout: 180_000 })
    .then(() => page.$$eval('#results li.result .checks li', (els) => els.map((e) => `${e.className}: ${e.textContent.trim()}`)));
  const first = await Promise.race([download.then((d) => ({ d })), refused.then((checks) => ({ checks }))]);
  if (first.checks) assert.fail(`${fixture}: a check failed, no download:\n${first.checks.join('\n')}`);
  const d = first.d;
  const out = join(tmp, `${Date.now()}-${d.suggestedFilename()}`);
  await d.saveAs(out);
  await page.waitForSelector('#results li.result', { timeout: 60_000 });
  const state = await page.textContent('#results li.result .result-state');
  return { out, state, name: d.suggestedFilename() };
}

const text = (file) => execFileSync('pdftotext', [file, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();

test.before(async () => {
  if (!ready) return;
  tmp = mkdtempSync(join(tmpdir(), 'ap-e2e-'));
  server = await serve();
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => {
  await browser?.close();
  server?.close();
});

test('built page carries a CSP that forbids outside connections', { skip: !ready }, () => {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(csp, 'CSP meta present');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /connect-src 'self' blob: data:/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /https?:/);
});

test('the page offers one way to protect: no modes, no certificates, no settings', { skip: !ready }, async () => {
  const page = await newPage({ names: false });
  for (const sel of ['input[name="mode"]', 'input[name="pages"]', '#certFile', '#lock', '#notice', '#dpi']) {
    assert.equal(await page.$(sel), null, `${sel} should not exist`);
  }
  await page.context().close();
});

test('just drop a file: the protected copy downloads, with every check run and passed', { skip: !ready }, async () => {
  const page = await newPage({ names: false });
  const { out, state, name } = await protectFile(page, 'interrogatories.pdf');
  assert.equal(name, 'interrogatories.protected.pdf');
  assert.match(state, /All checks passed/);
  const t = text(out).replace(/\s+/g, ' ');
  assert.match(t, /INTERROGATORY/i);
  assert.match(t, /Confidentiality notice: copy [0-9A-F]{10}-[0-9A-F] of this document was issued by its author to its recipient/);
  execFileSync('qpdf', ['--check', out], { stdio: 'ignore' });
  // The extended checks ran: the copy was compared with the original page by page.
  const checks = await page.$$eval('#results li.result .checks > ul > li', (els) => els.map((e) => e.className + ':' + e.querySelector('.check-label').textContent));
  assert.ok(checks.some((c) => /Pages look the same/.test(c)), checks.join('\n'));
  assert.ok(!checks.some((c) => c.startsWith('fail')), checks.join('\n'));
  // the ledger has a record and the chain verifies
  assert.match(await page.textContent('#chainStatus'), /Record chain intact \(1\)/);
  await page.context().close();
});

test('the optional names go into the notice', { skip: !ready }, async () => {
  const page = await newPage();
  const { out } = await protectFile(page, 'letter.pdf');
  const t = text(out).replace(/\s+/g, ' ');
  assert.match(t, /issued by Example LLP to Opposing Counsel/);
  assert.match(t, /not authorized by Example LLP/);
  assert.match(await page.textContent('#ledger'), /Opposing Counsel/);
  await page.context().close();
});

test('a tagged PDF/UA file keeps its tags', { skip: !ready }, async () => {
  const page = await newPage();
  const { state } = await protectFile(page, 'accessible-pdfua.pdf');
  assert.match(state, /All checks passed/);
  const tags = await page.$eval('#results li.result .checks', (e) => e.textContent);
  assert.match(tags, /structure tree is kept/);
  await page.context().close();
});

test('a signed PDF asks before protecting; tracing a screenshot finds the copy', { skip: !ready }, async () => {
  const page = await newPage();
  page.once('dialog', () => {});
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await page.setInputFiles('#file', join(FIX, 'digitally-signed.pdf'));
  await page.waitForSelector('#signedDialog[open]');
  await page.click('#signedDialog button[value="continue"]');
  const d = await download;
  const out = join(tmp, 'signed-copy.pdf');
  await d.saveAs(out);
  const id = text(out).match(/copy\s+([0-9A-F]{10})-/i)[1];

  // Screenshot-like picture of page 1 (PDFium render at 96 dpi), then trace it.
  const png = join(tmp, 'shot.png');
  execFileSync('python3', ['-c', `import pypdfium2 as p; p.PdfDocument(${JSON.stringify(out)})[0].render(scale=96/72).to_pil().save(${JSON.stringify(png)})`]);
  await page.setInputFiles('#traceFile', png);
  await page.waitForFunction(() => !/Looking for/.test(document.querySelector('#traceStatus').textContent), null, { timeout: 120_000 });
  const traced = await page.textContent('#traceStatus');
  assert.match(traced, new RegExp(`Copy ${id}`));
  assert.match(traced, /hidden pattern/);
  await page.context().close();
});

test('several recipients: one copy each, with its own copy ID, downloaded as one ZIP file', { skip: !ready }, async () => {
  const page = await newPage();
  await page.fill('#recipient', 'Alpha LLP; Beta & Co');
  const download = page.waitForEvent('download', { timeout: 300_000 });
  await page.setInputFiles('#file', join(FIX, 'letter.pdf'));
  const d = await download;
  assert.match(d.suggestedFilename(), /^protected-copies-\d{4}-\d{2}-\d{2}\.zip$/);
  const dir = mkdtempSync(join(tmp, 'zip-'));
  const z = join(dir, 'batch.zip');
  await d.saveAs(z);
  execFileSync('unzip', ['-q', z, '-d', dir]);
  const names = readdirSync(dir).filter((n) => n.endsWith('.pdf')).sort();
  assert.equal(names.length, 2, names.join(', '));
  assert.match(names[0], /\(Alpha LLP\)\.protected\.pdf$/);
  assert.match(names[1], /\(Beta & Co\)\.protected\.pdf$/);
  const ids = names.map((n) => {
    const t = text(join(dir, n)).replace(/\s+/g, ' ');
    assert.match(t, new RegExp(`issued by Example LLP to ${n.includes('Alpha') ? 'Alpha LLP' : 'Beta & Co'}`));
    return t.match(/copy ([0-9A-F]{10})-/)[1];
  });
  assert.notEqual(ids[0], ids[1]);
  await page.waitForFunction(() => /2 copies saved/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
  assert.equal(await page.$$eval('#ledger tbody tr', (r) => r.length), 2);
  await page.context().close();
});

test('the list survives a reload, reminds about backups, restores from one, and looks up a typed ID', { skip: !ready }, async () => {
  const page = await newPage({ names: false });
  const { out } = await protectFile(page, 'interrogatories.pdf');
  const id = text(out).match(/copy\s+([0-9A-F]{10}-[0-9A-F])/i)[1];
  assert.equal(await page.isVisible('#backupBanner'), true);
  assert.match(await page.textContent('#backupText'), /One copy is not in a backup yet/);

  await page.reload();
  await page.waitForSelector('#ledger tbody tr');
  assert.equal(await page.$$eval('#ledger tbody tr', (r) => r.length), 1);
  assert.equal(await page.isVisible('#backupBanner'), true, 'reminder still shown after reload');

  const saved = page.waitForEvent('download');
  await page.click('#backupNow');
  const backup = join(tmp, 'register-backup.json');
  await (await saved).saveAs(backup);
  assert.equal(JSON.parse(readFileSync(backup, 'utf8')).count, 1);
  await page.waitForSelector('#backupBanner', { state: 'hidden' });

  // typed lookup, with a mistyped check character and with O for 0
  await page.fill('#lookupId', id.replace(/0/g, 'O'));
  await page.click('#lookup button');
  assert.match(await page.textContent('#traceStatus'), /sent to an unrecorded recipient/);
  const wrong = id.slice(0, -1) + (id.endsWith('0') ? '1' : '0');
  await page.fill('#lookupId', wrong);
  await page.click('#lookup button');
  assert.match(await page.textContent('#traceStatus'), /does not match/);

  await page.click('#clearLedger');
  await page.click('#clearLedger');
  await page.waitForSelector('#ledgerEmpty:not([hidden])');
  await page.setInputFiles('#restoreFile', backup);
  await page.waitForFunction(() => /Restored 1 entry/.test(document.querySelector('#registerMessage').textContent));
  assert.equal(await page.$$eval('#ledger tbody tr', (r) => r.length), 1);
  assert.match(await page.textContent('#chainStatus'), /Record chain intact \(1\)/);

  // tracing the copy itself offers a tracing report that names the exact copy
  await page.setInputFiles('#traceFile', out);
  await page.waitForSelector('#traceReport a');
  const rep = page.waitForEvent('download');
  await page.click('#traceReport a[download$=".json"]');
  const report = JSON.parse(readFileSync(await (await rep).path(), 'utf8'));
  assert.equal(report.result.copyIdWithCheck, id);
  assert.equal(report.result.readFrom, 'text');
  assert.equal(report.result.exactCopy, true);
  await page.context().close();
});

test('the app can be installed and opened offline', { skip: !ready }, async () => {
  const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.file_handlers[0].accept, { 'application/pdf': ['.pdf'] });
  const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
  assert.doesNotMatch(sw, /https?:\/\//);
  const page = await newPage({ names: false });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.context().setOffline(true);
  await page.reload();
  assert.match(await page.textContent('h1'), /Protect a PDF/);
  await page.context().close();
});

test('the copy-ID overlay is invisible when pdf.js draws it in this browser', { skip: !ready }, async (t) => {
  const page = await newPage();
  const { out } = await protectFile(page, 'interrogatories.pdf');
  await page.context().close();
  const probe = await browser.newPage();
  await probe.goto(`${base}__test/blank`);
  const b64 = (f) => readFileSync(f).toString('base64');
  const r = await probe.evaluate(
    async ({ a, b }) => {
      // The browser's own canvas: near-white multiplied over black stays black.
      const c = document.createElement('canvas');
      c.width = c.height = 4;
      const x = c.getContext('2d');
      x.fillStyle = '#000';
      x.fillRect(0, 0, 4, 4);
      x.globalCompositeOperation = 'multiply';
      x.fillStyle = 'rgb(250,250,245)';
      x.fillRect(0, 0, 4, 4);
      const canvasMultiply = Array.from(x.getImageData(1, 1, 1, 1).data.slice(0, 3));
      const pdfjs = await import('/__test/pdfjs/build/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = '/__test/pdfjs/build/pdf.worker.min.mjs';
      const draw = async (data) => {
        const doc = await pdfjs.getDocument({
          data: Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)),
          isEvalSupported: false,
          standardFontDataUrl: '/__test/pdfjs/standard_fonts/',
        }).promise;
        const pg = await doc.getPage(1);
        const vp = pg.getViewport({ scale: 1.5 });
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(vp.width);
        cv.height = Math.ceil(vp.height);
        // As src/pdfjs.js renderPage does.
        await pg.render({ canvasContext: cv.getContext('2d', { alpha: true }), viewport: vp, intent: 'print' }).promise;
        shots.push(cv.toDataURL('image/png'));
        return cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      };
      const shots = [];
      const [pa, pb] = [await draw(a), await draw(b)];
      let se = 0, n = 0, visible = 0, darkBefore = 0, lightAfter = 0;
      for (let i = 0; i < pa.length; i += 4) {
        let m = 0;
        for (let k = 0; k < 3; k++) {
          const d = pa[i + k] - pb[i + k];
          se += d * d;
          n++;
          m = Math.max(m, Math.abs(d));
        }
        if (m > 24) visible++;
        if (pa[i] < 100) {
          darkBefore++;
          if (pb[i] > 200) lightAfter++;
        }
      }
      const mse = se / n;
      return {
        canvasMultiply,
        psnr: mse ? 10 * Math.log10((255 * 255) / mse) : 99,
        visible: visible / (pa.length / 4),
        textCovered: darkBefore ? lightAfter / darkBefore : 0,
        shots,
      };
    },
    { a: b64(join(FIX, 'interrogatories.pdf')), b: b64(out) },
  );
  await probe.close();
  const shots = r.shots;
  delete r.shots;
  // Kept for CI to upload when this fails.
  const dir = resolve(new URL('../../test-artifacts/', import.meta.url).pathname);
  mkdirSync(dir, { recursive: true });
  shots.forEach((u, i) => writeFileSync(join(dir, `overlay-${i ? 'copy' : 'original'}.png`), Buffer.from(u.split(',')[1], 'base64')));
  writeFileSync(join(dir, 'overlay-copy.pdf'), readFileSync(out));
  const info = JSON.stringify(r);
  t.diagnostic(info);
  assert.deepEqual(r.canvasMultiply, [0, 0, 0], info);
  assert.ok(r.psnr >= 40, info);
  assert.ok(r.textCovered < 0.01, info);
});

test('no request left this machine and the page logged no errors', { skip: !ready }, () => {
  assert.deepEqual(outside, []);
  assert.deepEqual(consoleErrors.filter((e) => !/favicon/.test(e)), []);
});
