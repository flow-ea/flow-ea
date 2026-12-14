import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const DOCS = fileURLToPath(new URL('../docs/dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.xml': 'application/xml', '.txt': 'text/plain',
};

/**
 * Serves the documentation (16.6) under /docs from its build, as nginx does in the image, so that it shares the app's
 * address and port. `npm run dev -w @flow-ea/docs` keeps the build current.
 */
const docs = (): Plugin => ({
  name: 'flow-ea-docs',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === '/docs') { res.writeHead(301, { Location: '/docs/' }).end(); return; }
      if (!url.pathname.startsWith('/docs/')) return next();
      const path = normalize(decodeURIComponent(url.pathname.slice('/docs'.length)));
      const candidates = [path, `${path}/index.html`, `${path}index.html`].map((p) => `${DOCS}${p}`);
      const file = candidates.find((f) => f.startsWith(DOCS) && existsSync(f) && statSync(f).isFile());
      const send = (status: number, f: string) => {
        res.writeHead(status, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(readFileSync(f));
      };
      if (file) send(200, file);
      else if (existsSync(`${DOCS}/404.html`)) send(404, `${DOCS}/404.html`);
      else res.writeHead(503, { 'Content-Type': 'text/plain' }).end('The documentation is still building. Try again in a moment.');
    });
  },
});

export default defineConfig({
  plugins: [react(), docs()],
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:3000', ws: true } } },
});
