// Uses the same external Playwright installation as look-capture.js.
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => 4 }));
  const [size = 'small', lod = '448', detail = '96'] = process.argv.slice(2);
  const query = new URLSearchParams({ seed: '1', size, core: 'crystalCrater', stream: '1', benchmark: '1', detail, lod });
  await page.goto(`${process.env.BASE_URL ?? 'http://localhost:3017'}/look.html?${query}`);
  await page.waitForFunction(() => window.lookReady, {}, { timeout: 180000 });
  const result = await page.evaluate(() => window.look.benchmark());
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(JSON.stringify({ size, ...result }));
} finally { await browser.close(); }
