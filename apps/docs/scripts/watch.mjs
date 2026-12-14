// Builds the documentation (16.6) and builds it again whenever a page, style or setting changes, for npm run dev
// and npm run trial. The web app's dev server serves the result under /docs, as nginx does in the image: Astro's
// own dev server cannot be proxied there, because it loads its scripts from root paths that are the app's.
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let running = false;
let again = false;

function build() {
  if (running) { again = true; return; }
  running = true;
  const started = Date.now();
  const astro = spawn('npx', ['astro', 'build', '--silent'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  astro.on('exit', (code) => {
    running = false;
    console.log(code === 0 ? `Documentation built in ${Date.now() - started} ms, at /docs/ on the app's address` : 'Documentation build failed, see above');
    if (again) { again = false; build(); }
  });
}

let timer;
for (const path of ['src', 'public', 'astro.config.mjs']) {
  watch(`${root}${path}`, { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(build, 300); });
}
build();
