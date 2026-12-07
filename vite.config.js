import { defineConfig } from 'vite';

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
