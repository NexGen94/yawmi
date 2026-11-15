// Screenshot a local HTML file at given widths and color schemes.
// Usage: node design/mock/tools/shot.mjs <file.html> <outPrefix> [widths=1440,390] [schemes=light,dark] [--full]
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const [file, prefix, w = '1440,390', s = 'light,dark', ...rest] = process.argv.slice(2);
const full = rest.includes('--full');
if (!file || !prefix) { console.error('usage: shot.mjs <file> <outPrefix> [widths] [schemes] [--full]'); process.exit(2); }
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const out = [];
for (const width of w.split(',').map(Number)) {
  for (const scheme of s.split(',')) {
    const page = await browser.newPage({ viewport: { width, height: width > 600 ? 900 : 844 }, colorScheme: scheme, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.resolve(file)).href, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const p = `${prefix}-${width}-${scheme}.png`;
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    // Chromium cannot capture a full page taller than 16384px: it repeats the top instead.
    // Taller pages are captured in parts: <prefix>.png, then <prefix>-2.png, <prefix>-3.png ...
    const MAX = 15000;
    if (full && height > MAX) {
      const parts = [];
      for (let y = 0, i = 1; y < height; y += MAX, i++) {
        const h = Math.min(MAX, height - y);
        await page.setViewportSize({ width, height: h });
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(150);
        const pp = i === 1 ? p : p.slice(0, -4) + `-${i}.png`;
        await page.screenshot({ path: pp });
        parts.push(pp);
      }
      out.push({ file: p, parts, pageHeightPx: height, width, scheme, horizontalOverflowPx: overflow });
    } else {
      await page.screenshot({ path: p, fullPage: full });
      out.push({ file: p, pageHeightPx: height, width, scheme, horizontalOverflowPx: overflow });
    }
    await page.close();
  }
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
