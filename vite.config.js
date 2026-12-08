import { defineConfig } from 'vite';
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

// The offline copy of the app. After the build, every file in dist/ is listed
// in sw.js, which stores them on install and serves them from that store, so
// the installed app opens without a network. The cache name is a hash of
// those files: a new build is a new cache, and the old one is deleted once no
// page uses it. The worker answers same-origin GET requests for the app's own
// files and nothing else; it never sees a document (those stay in memory) and
// never contacts another server.
function serviceWorker() {
  let outDir = 'dist';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const files = [];
      const walk = (dir) => {
        for (const name of readdirSync(dir).sort()) {
          const full = path.join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(full);
        }
      };
      walk(outDir);
      const hash = createHash('sha256');
      const urls = [];
      for (const f of files) {
        const rel = path.relative(outDir, f).split(path.sep).join('/');
        if (rel === 'sw.js') continue;
        hash.update(rel).update(readFileSync(f));
        urls.push(rel === 'index.html' ? './' : `./${rel}`);
      }
      const src = readFileSync(path.resolve('src/sw-template.js'), 'utf8')
        .replace('__CACHE__', JSON.stringify(`agentpoison-${hash.digest('hex').slice(0, 16)}`))
        .replace('__FILES__', JSON.stringify(urls));
      writeFileSync(path.join(outDir, 'sw.js'), src);
    },
  };
}

// The policy below is added to the built page only. It tells the browser to
// refuse any connection to another server, so a document cannot leave the machine.
// 'wasm-unsafe-eval' lets pdf.js compile its bundled image decoders
// (JPEG 2000, JBIG2, colour management); it does not allow JavaScript eval.
// 'unsafe-inline' is for styles only. A <meta> policy cannot set
// frame-ancestors; a host that can send headers should add
// "frame-ancestors 'none'" and the same policy as a header.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' blob: data:",
  "connect-src 'self' blob: data:",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

export default defineConfig(({ command }) => ({
  base: './',
  build: { target: 'esnext' },
  plugins: [
    serviceWorker(),
    {
      name: 'offline-csp',
      transformIndexHtml(html) {
        if (command !== 'build') return html;
        return html.replace(
          '<meta charset="utf-8" />',
          `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
        );
      },
    },
  ],
}));
