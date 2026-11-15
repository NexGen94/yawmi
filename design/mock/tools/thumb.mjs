// Screenshot the desktop home artboard of a board: the smallest element at least 1000px wide and 600px tall
// containing the given marker text. Usage: node thumb.mjs <file> <out.png> [scheme] [marker]
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import path from 'node:path';
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core');
const [file, out, scheme = 'light', marker = 'تسجيل عادة'] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 });
await p.goto(pathToFileURL(path.resolve(file)).href, { waitUntil: 'networkidle' });
await p.evaluate(() => document.fonts.ready);
const idx = await p.evaluate(m => {
  const all = [...document.querySelectorAll('body *')];
  let best = -1, area = Infinity;
  all.forEach((e, i) => { const r = e.getBoundingClientRect(); if (r.width >= 1000 && r.height >= 600 && m.split('|').every(x => e.textContent.includes(x))) { const a = r.width * r.height; if (a < area) { area = a; best = i; } } });
  if (best >= 0) all[best].setAttribute('data-thumb', '1'); return best; }, marker);
if (idx < 0) { console.error('no artboard found'); process.exit(1); }
const el = p.locator('[data-thumb="1"]');
await el.scrollIntoViewIfNeeded();
await el.screenshot({ path: out });
console.log('ok', out); await b.close();
