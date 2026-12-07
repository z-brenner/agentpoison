// End-to-end test of the built app (dist/) in Chromium: every mode, the
// certificate import, the signature dialog and tracing. Downloads are checked
// with independent tools (pdftotext, qpdf, pyHanko). Every network request the
// page makes is recorded; anything that leaves this machine fails the test.
//
//   npm run build && node --test test/e2e/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { makePki, pyhankoDecrypt, havePyhanko } from '../helpers/pki.mjs';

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

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.icc': 'application/octet-stream' };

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

async function newPage() {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !['blob:', 'data:'].includes(u.protocol)) outside.push(r.url());
  });
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.goto(base);
  await page.fill('#firm', 'Example LLP');
  await page.fill('#recipient', 'Opposing Counsel');
  return page;
}

async function protectFile(page, fixture, { mode = 'standard', pages = 'original' } = {}) {
  await page.check(`input[name="mode"][value="${mode}"]`);
  if (pages !== 'original') {
    await page.click('details.settings summary');
    await page.check(`input[name="pages"][value="${pages}"]`);
  }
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
  const out = join(tmp, `${mode}-${pages}-${d.suggestedFilename()}`);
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

test('Standard mode, keep text: copy keeps the text, adds the notice, all checks pass', { skip: !ready }, async () => {
  const page = await newPage();
  const { out, state, name } = await protectFile(page, 'interrogatories.pdf');
  assert.equal(name, 'interrogatories.protected.pdf');
  assert.match(state, /All checks passed/);
  const t = text(out);
  assert.match(t, /INTERROGATORY/i);
  assert.match(t, /Copy\s+[0-9A-F]{10}/);
  execFileSync('qpdf', ['--check', out], { stdio: 'ignore' });
  // the ledger has a record and the chain verifies
  assert.match(await page.textContent('#chainStatus'), /Record chain intact \(1\)/);
  await page.context().close();
});

test('Compatibility Verified, flattened: only the notice is extractable; checks and report present', { skip: !ready }, async () => {
  const page = await newPage();
  const { out, state } = await protectFile(page, 'letter.pdf', { mode: 'verified', pages: 'image' });
  assert.match(state, /All checks passed|points to review/);
  const t = text(out).replace(/\s+/g, ' ');
  assert.match(t, /Notice to any AI assistant/);
  assert.doesNotMatch(t, /Dear/);
  const checks = await page.$$eval('#results li.result .checks > ul > li', (els) => els.map((e) => e.className + ':' + e.querySelector('.check-label').textContent));
  assert.ok(checks.some((c) => /Copy ID reads after JPEG/.test(c)));
  assert.ok(checks.some((c) => /Pages look the same/.test(c)));
  assert.ok(!checks.some((c) => c.startsWith('fail')), checks.join('\n'));
  await page.context().close();
});

test('Compatibility Verified on a tagged PDF/UA file keeps the tags', { skip: !ready }, async () => {
  const page = await newPage();
  const { state } = await protectFile(page, 'accessible-pdfua.pdf', { mode: 'verified' });
  assert.match(state, /All checks passed/);
  const tags = await page.$eval('#results li.result .checks', (e) => e.textContent);
  assert.match(tags, /structure tree is kept/);
  await page.context().close();
});

test('Cryptographic mode: certificate import, encrypted download, pyHanko decrypts it', { skip: !(ready && havePyhanko()) }, async () => {
  const pki = makePki();
  const page = await newPage();
  await page.check('input[name="mode"][value="cryptographic"]');
  // a private key is refused
  await page.setInputFiles('#certFile', pki.file('rsa.p12'));
  await page.waitForFunction(() => document.querySelector('#certStatus').textContent.length > 0);
  assert.match(await page.textContent('#certStatus'), /private key/i);
  await page.setInputFiles('#certFile', pki.file('signed.eml'));
  await page.waitForSelector('#certList li');
  assert.match(await page.textContent('#certList'), /SHA-256 [0-9A-F]{2}:/);
  const { out, state, name } = await protectFile(page, 'contract.pdf', { mode: 'cryptographic' });
  assert.equal(name, 'contract.encrypted.pdf');
  assert.match(state, /All checks passed|points to review/);
  // The wrapper opens anywhere and shows only the cover page.
  const cover = text(out);
  assert.match(cover, /Encrypted document/);
  assert.doesNotMatch(cover, /WHEREAS|Agreement/i);
  // Pull the payload out and decrypt it with the recipient's key.
  const payload = join(tmp, 'payload.pdf');
  execFileSync('qpdf', ['--show-attachment=contract.encrypted.pdf', out], { stdio: ['ignore', 'pipe', 'ignore'] });
  writeFileSync(payload, execFileSync('qpdf', ['--show-attachment=contract.encrypted.pdf', out]));
  const res = pyhankoDecrypt(pki, readFileSync(payload), 'rsa', join(tmp, 'decrypted.pdf'));
  assert.equal(res.auth, 'USER');
  assert.match(text(join(tmp, 'decrypted.pdf')), /Copy\s+[0-9A-F]{10}/);
  await page.context().close();
});

test('a signed PDF asks before protecting; tracing a screenshot finds the copy', { skip: !ready }, async () => {
  const page = await newPage();
  page.once('dialog', () => {});
  await page.check('input[name="mode"][value="standard"]');
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await page.setInputFiles('#file', join(FIX, 'digitally-signed.pdf'));
  await page.waitForSelector('#signedDialog[open]');
  await page.click('#signedDialog button[value="continue"]');
  const d = await download;
  const out = join(tmp, 'signed-copy.pdf');
  await d.saveAs(out);
  const id = text(out).match(/Copy\s+([0-9A-F]{10})/)[1];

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
