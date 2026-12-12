// Retakes the lobby picture in one step: npm run lobby-shot
// Starts a private server (port LOBBY_SHOT_PORT, default 3018) unless a base
// URL is given (node scripts/capture-lobby.js http://localhost:3000), renders
// public/capture.html (the fixed scene in LOBBY_CAPTURE) headless and
// replaces public/img/lobby.png. Prints one line on success.
// Playwright: PLAYWRIGHT_MODULE, an installed playwright(-core), or
// playwright-core installed once into ~/.cache/flag-world-tools. The browser:
// CHROME_PATH, else the newest cached Playwright Chromium, else installed once.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { LOBBY_CAPTURE as C } from '../shared/config.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const output = path.join(root, 'public/img/lobby.png');
const toolDir = path.join(homedir(), '.cache', 'flag-world-tools');
const localCore = path.join(toolDir, 'node_modules', 'playwright-core');
const port = Number(process.env.LOBBY_SHOT_PORT) || 3018;
const started = Date.now();

async function loadPlaywright() {
  if (process.env.PLAYWRIGHT_MODULE) return import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  for (const name of ['playwright', 'playwright-core']) {
    try { return await import(name); } catch { /* not installed here */ }
  }
  if (!existsSync(path.join(localCore, 'index.mjs'))) {
    console.log(`Installing playwright-core into ${toolDir} (once)...`);
    mkdirSync(toolDir, { recursive: true });
    execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund', '--prefix', toolDir, 'playwright-core@1.52.0'],
      { stdio: 'inherit' });
  }
  return import(pathToFileURL(path.join(localCore, 'index.mjs')).href);
}

// The newest Chromium Playwright has already downloaded, if any.
function cachedBrowser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH
    ?? (process.platform === 'darwin' ? path.join(homedir(), 'Library/Caches/ms-playwright')
      : process.platform === 'win32' ? path.join(homedir(), 'AppData/Local/ms-playwright')
        : path.join(homedir(), '.cache/ms-playwright'));
  if (!existsSync(cache)) return undefined;
  const dirs = readdirSync(cache).filter(d => /^chromium(_headless_shell)?-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()));
  const binaries = ['chrome-linux/headless_shell', 'chrome-linux/chrome', 'chrome-mac/headless_shell',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/headless_shell.exe', 'chrome-win/chrome.exe'];
  for (const dir of dirs) for (const binary of binaries) {
    const file = path.join(cache, dir, binary);
    if (existsSync(file)) return file;
  }
  return undefined;
}

async function launch(chromium) {
  const options = { headless: true, args: ['--enable-unsafe-swiftshader'] };
  const executablePath = cachedBrowser();
  try {
    return await chromium.launch({ ...options, executablePath });
  } catch (error) {
    const cli = path.join(localCore, 'cli.js');
    if (executablePath || !existsSync(cli)) throw error;
    console.log('Installing a headless Chromium (once)...');
    execFileSync(process.execPath, [cli, 'install', 'chromium-headless-shell'], { stdio: 'inherit' });
    return chromium.launch(options);
  }
}

// A server of our own, on a port that doesn't clash with a running game.
async function startServer() {
  const log = [];
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => log.push(String(chunk)));
  const stop = () => { if (server.exitCode === null) server.kill(); };
  process.on('exit', stop);
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) break;
    try { if ((await fetch(`${base}/capture.html`)).ok) return { base, stop }; } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  stop();
  throw new Error(`Server did not start on port ${port}:\n${log.join('').slice(-2000)}`);
}

const given = process.argv[2];
const server = given ? { base: given.replace(/\/$/, ''), stop() {} } : await startServer();
let browser;
try {
  const { chromium } = await loadPlaywright();
  browser = await launch(chromium);
  const page = await browser.newPage({ viewport: { width: C.width, height: C.height } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.base}/capture.html`);
  await page.waitForFunction(() => window.captureReady || window.captureError, {}, { timeout: C.timeoutMs });
  const error = await page.evaluate(() => window.captureError);
  if (error) errors.unshift(error);
  if (errors.length) throw new Error(`Lobby capture failed:\n${errors.slice(0, 5).join('\n')}`);
  mkdirSync(path.dirname(output), { recursive: true });
  const temporary = `${output}.tmp.png`;
  await page.screenshot({ path: temporary });
  renameSync(temporary, output);
  const info = await page.evaluate(() => window.captureInfo);
  console.log(`Saved public/img/lobby.png ${C.width}x${C.height} in ${Math.round((Date.now() - started) / 1000)}s`
    + ` (${info.core}, ${info.chunks} chunks)`);
} finally {
  await browser?.close();
  server.stop();
}
