// AgentPoison Bench, step 1: drive the built app (dist/) in Chromium and
// protect every synthetic fixture in each configuration, exactly as a user
// would. Saves outputs and the app's own reports under bench/out/ (not
// committed) and timing under bench/results/app-runs.json.
//
//   npm run build && node bench/run-app.mjs
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { makePki } from '../test/helpers/pki.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = resolve(new URL('..', import.meta.url).pathname);
const DIST = join(ROOT, 'dist');
const FIX = join(ROOT, 'bench/fixtures/pdf');
const OUT = join(ROOT, 'bench/out');
const CONFIGS = [
  { key: 'standard-keep', mode: 'standard', pages: 'original' },
  { key: 'verified-keep', mode: 'verified', pages: 'original' },
  { key: 'verified-flat', mode: 'verified', pages: 'image' },
  { key: 'crypto-keep', mode: 'cryptographic', pages: 'original' },
];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

const server = createServer((req, res) => {
  let f = resolve(join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!f.startsWith(DIST)) return res.writeHead(403).end();
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

const pki = makePki();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'recipient.key'), readFileSync(pki.file('rsa.key')));
writeFileSync(join(OUT, 'recipient.crt'), readFileSync(pki.file('rsa.crt')));

const browser = await chromium.launch();
const fixtures = readdirSync(FIX).filter((f) => f.endsWith('.pdf')).sort();
const runs = [];
const outside = [];

for (const cfg of CONFIGS) {
  mkdirSync(join(OUT, cfg.key), { recursive: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !['blob:', 'data:'].includes(u.protocol)) outside.push(r.url());
  });
  await page.goto(base);
  await page.fill('#firm', 'Example LLP');
  await page.fill('#recipient', 'Opposing Counsel');
  await page.check(`input[name="mode"][value="${cfg.mode}"]`);
  await page.click('details.settings summary');
  await page.check(`input[name="pages"][value="${cfg.pages}"]`);
  if (cfg.mode === 'cryptographic') {
    await page.setInputFiles('#certFile', pki.file('rsa.crt'));
    await page.waitForSelector('#certList li');
  }
  for (const fx of fixtures) {
    const t0 = Date.now();
    const before = await page.$$eval('#results li.result', (l) => l.length);
    const dl = page.waitForEvent('download', { timeout: 300_000 }).catch(() => null);
    await page.setInputFiles('#file', join(FIX, fx));
    let asked = 0;
    const first = await Promise.race([dl.then(() => 'done'), page.waitForSelector('#signedDialog[open]', { timeout: 300_000 }).then(() => 'dialog')]);
    if (first === 'dialog') {
      // the time spent on the question is the user's, not the app's
      const q = Date.now();
      await page.click('#signedDialog button[value="continue"]');
      asked = Date.now() - q;
    }
    const d = await dl;
    await page.waitForFunction((n) => document.querySelectorAll('#results li.result').length > n, before, { timeout: 120_000 });
    const ms = Date.now() - t0 - asked;
    let saved = null;
    if (d) {
      saved = join(cfg.key, fx);
      await d.saveAs(join(OUT, saved));
    }
    const reportUrl = await page.$eval('#results li.result a[href][download$=".report.json"]', (a) => a.href);
    const report = JSON.parse(await page.evaluate((u) => fetch(u).then((r) => r.text()), reportUrl));
    writeFileSync(join(OUT, cfg.key, fx.replace(/\.pdf$/, '.report.json')), JSON.stringify(report, null, 1));
    const encLink = await page.$('#results li.result a[download$=".encrypted.pdf"]:not(.button)');
    if (encLink) {
      const href = await encLink.getAttribute('href');
      const b64 = await page.evaluate((u) => fetch(u).then((r) => r.arrayBuffer()).then((b) => { let s = ''; const a = new Uint8Array(b); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }), href);
      writeFileSync(join(OUT, cfg.key, fx.replace(/\.pdf$/, '.payload.pdf')), Buffer.from(b64, 'base64'));
    }
    runs.push({ config: cfg.key, fixture: fx, ms, output: saved, overall: report.overall, copyId: report.copyId, checks: report.checks.map((c) => ({ id: c.id, status: c.status, detail: c.detail })) });
    console.log(cfg.key, fx, ms, 'ms', report.overall);
  }
  await context.close();
}
await browser.close();
server.close();
mkdirSync(join(ROOT, 'bench/results'), { recursive: true });
writeFileSync(join(ROOT, 'bench/results/app-runs.json'), JSON.stringify({ when: new Date().toISOString(), chromium: 'playwright bundled', outsideRequests: outside, runs }, null, 1) + '\n');
console.log('outside requests:', outside.length);
