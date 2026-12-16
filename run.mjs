#!/usr/bin/env node
/**
 * run.mjs — the program behind the two options Craft Anything checks a build with:
 *
 *   node run.mjs --screenshot <file.png>
 *   node run.mjs --self-test  <file.json>
 *   node run.mjs                            Play: opens the game in a browser window
 *
 * What happens: dist/ is served on 127.0.0.1 (loopback only), a headless Chrome is started
 * on it with ?driver=screenshot or ?driver=selftest, and the page steps the real game loop by
 * hand — 120 frames for the picture, the whole scripted core loop for the self-test — then
 * posts the result back here. This script writes the file and exits.
 *
 * No dependencies: Node's own http / child_process, and Chrome from CHROME_PATH, Puppeteer's
 * cache, or PATH. Nothing is fetched from the internet.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, 'dist');
const DEADLINE_MS = 75_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function parseArgs(argv) {
  const out = { screenshot: null, selfTest: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--screenshot') out.screenshot = argv[++i];
    else if (a === '--self-test' || a === '--selftest') out.selfTest = argv[++i];
    else if (a.startsWith('--screenshot=')) out.screenshot = a.slice('--screenshot='.length);
    else if (a.startsWith('--self-test=')) out.selfTest = a.slice('--self-test='.length);
  }
  return out;
}

/** Where Chrome is: the person's setting first, then the usual caches, then PATH. */
function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;  const names = ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome'];
  const roots = [join(homedir(), '.omp', 'puppeteer', 'chrome'), join(homedir(), '.cache', 'puppeteer', 'chrome')];
  const found = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const dir of safeReaddir(root)) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-headless-shell-linux64/chrome-headless-shell']) {
        const p = join(root, dir, rel);
        if (existsSync(p)) found.push(p);
      }
    }
  }
  found.sort();
  if (found.length) return found[found.length - 1];
  for (const p of ['/usr/bin', '/usr/local/bin', '/snap/bin', join(homedir(), '.local', 'bin')]) {
    for (const n of names) {
      const full = join(p, n);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

/** What findChrome() looked at, for the error message when it found nothing. */
function chromePlaces() {
  return [
    'CHROME_PATH (not set or not a file)',
    join(homedir(), '.cache', 'puppeteer', 'chrome', '*', 'chrome-linux64', 'chrome'),
    '/usr/bin/google-chrome-stable, /usr/bin/chromium, /snap/bin/chromium, …',
  ].join('; ');
}

function safeReaddir(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** dist/index.html is missing or older than the newest source file: rebuild before serving. */
function distIsStale() {
  const index = join(DIST, 'index.html');
  if (!existsSync(index)) return true;
  const built = statSync(index).mtimeMs;
  const roots = ['src', 'index.html', 'vite.config.ts', 'package.json'].map((p) => join(HERE, p));
  const seen = new Set();
  const walk = (p) => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return false;
    }
    if (st.isFile()) {
      if (st.mtimeMs > built) return true;
      return false;
    }
    if (seen.has(p)) return false;
    seen.add(p);
    let names = [];
    try {
      names = readdirSync(p);
    } catch {
      return false;
    }
    return names.some((n) => walk(join(p, n)));
  };
  return roots.some(walk);
}

async function ensureDist() {
  const index = join(DIST, 'index.html');
  if (existsSync(index) && !distIsStale()) return true;
  console.error(existsSync(index) ? 'src/ changed since the last build: rebuilding…' : 'dist/ is missing: running the build first…');
  return await new Promise((res) => {
    const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: HERE, stdio: 'inherit' });
    p.on('exit', (code) => res(code === 0 && existsSync(index)));
    p.on('error', () => res(false));
  });
}

/** Serve dist/ on loopback and hand back the posted result. */
function startServer() {
  let settle;
  const posted = new Promise((res) => {
    settle = res;
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/result') {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 64 * 1024 * 1024) {
          req.destroy();
          break;
        }
        chunks.push(c);
      }
      res.writeHead(204).end();
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (e) {
        body = { error: `the page sent unreadable results: ${String(e)}` };
      }
      settle(body);
      return;
    }
    // Everything else is a file from the build, with SPA-style fallback.
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel.endsWith('/')) rel += 'index.html';
    const file = resolve(join(DIST, rel));
    if (!file.startsWith(resolve(DIST)) || !existsSync(file) || !(await stat(file)).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(await readFile(file));
  });
  return new Promise((res) => {
    server.listen(0, '127.0.0.1', () => res({ server, posted, port: server.address().port }));
  });
}

function startChrome(chrome, url, profile) {
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--force-device-scale-factor=1',
    '--window-size=980,780',
    `--user-data-dir=${profile}`,
    url,
  ];
  const child = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });
  child.stdout.on('data', () => {});
  return { child, stderr: () => stderr };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const target = args.screenshot ?? args.selfTest;
  const kind = args.screenshot ? 'screenshot' : args.selfTest ? 'selftest' : null;
  if (!kind || !target) {
    // No options is how "Play" starts the build: open the game for the person.
    return play();
  }
  const outFile = resolve(target);
  await mkdir(dirname(outFile), { recursive: true });

  const chrome = findChrome();
  if (!chrome) {
    console.error('No Chrome or Chromium found. Set CHROME_PATH to a Chrome binary and run again.');
    console.error(`Looked in: ${chromePlaces()}`);
    process.exit(3);
  }
  if (!(await ensureDist())) {
    console.error('The build in dist/ is missing and `npm run build` did not produce it.');
    process.exit(4);
  }

  const { server, posted, port } = await startServer();
  const profile = await mkdtemp(join(tmpdir(), 'farm-chrome-'));
  const url = `http://127.0.0.1:${port}/index.html?driver=${kind}`;
  const { child, stderr } = startChrome(chrome, url, profile);

  let result;
  let timer;
  try {
    result = await Promise.race([
      posted,
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error(`the game posted nothing within ${DEADLINE_MS / 1000} s`)), DEADLINE_MS);
      }),
    ]);
  } catch (e) {
    console.error(`${e.message}.`);
    const tail = stderr().trim().split('\n').slice(-8).join('\n');
    if (tail) console.error(tail);
    cleanup(child, server, profile, outFile);
    process.exit(5);
  }
  clearTimeout(timer);

  let code = 0;
  if (result.error) {
    console.error(`The game reported a problem: ${result.error}`);
    code = 6;
  }

  if (kind === 'screenshot') {
    if (!result.png || !result.png.startsWith('data:image/png;base64,')) {
      console.error('The page sent no PNG picture.');
      code = 7;
    } else {
      const bytes = Buffer.from(result.png.slice('data:image/png;base64,'.length), 'base64');
      await writeFile(outFile, bytes);
      console.log(`wrote ${outFile} (${bytes.length} bytes, ${result.width ?? '?'}×${result.height ?? '?'}) after ${result.frames ?? 120} frames`);
      if (typeof result.ink === 'number') console.log(`  canvas ink: ${(result.ink * 100).toFixed(1)}% non-background`);
    }
  } else {
    await writeFile(outFile, JSON.stringify(result.report ?? { version: 1, steps: [] }, null, 2));
    const steps = result.report?.steps ?? [];
    const failed = steps.filter((s) => !s.passed);
    console.log(`wrote ${outFile}: ${steps.length - failed.length}/${steps.length} steps passed`);
    for (const s of steps) console.log(`  ${s.passed ? 'PASS' : 'FAIL'}  ${s.step}: ${s.detail}`);
    if (failed.length && code === 0) code = 8;
  }

  cleanup(child, server, profile, null);
  process.exit(code);
}

function cleanup(child, server, profile, outFile) {
  try {
    child.kill('SIGKILL');
  } catch {}
  try {
    server.close();
  } catch {}
  rm(profile, { recursive: true, force: true }).catch(() => {});
}

/**
 * Play: no options. Serve dist/ on loopback and open a window; stay up until the window
 * closes (or Ctrl+C). This is what "Play" starts, so the person gets the real game.
 */
async function play() {
  if (!(await ensureDist())) {
    console.error('the build failed: nothing to play');
    process.exit(3);
  }
  const chrome = findChrome();
  if (!chrome) {
    console.error('No Chrome or Chromium found: set CHROME_PATH, or open dist/index.html in a browser.');
    console.error(`Looked in: ${chromePlaces()}`);
    process.exit(4);
  }
  const { server, port } = await startServer();
  const profile = await mkdtemp(join(tmpdir(), 'subject-farm-play-'));
  const url = `http://127.0.0.1:${port}/index.html`;
  console.log(`playing at ${url}  (close the window to stop)`);
  const child = spawn(
    chrome,
    [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--window-size=980,780',
      '--no-first-run',
      '--no-default-browser-check',
      '--user-data-dir=' + profile,
      url,
    ],
    { stdio: 'ignore' },
  );
  const stop = () => {
    try {
      child.kill('SIGTERM');
    } catch {}
    try {
      server.close();
    } catch {}
    rm(profile, { recursive: true, force: true }).catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.on('exit', stop);
  child.on('error', () => {
    console.error('the browser could not be started');
    stop();
  });
  // Keep the event loop alive while the window is open.
  setInterval(() => {}, 1 << 30);
}

main().catch((e) => {
  console.error(String(e?.stack ?? e));
  process.exit(1);
});
