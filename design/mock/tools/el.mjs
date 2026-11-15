// Screenshot the n-th element matching a selector. Usage: node el.mjs <file> <selector> <n> <out.png> [scheme] [width]
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import path from 'node:path';
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core');
const [file, sel, n, out, scheme = 'dark', width = '1440'] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' });
const p = await b.newPage({ viewport: { width: +width, height: 900 }, colorScheme: scheme });
await p.goto(pathToFileURL(path.resolve(file)).href, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready);
console.log('count', await p.locator(sel).count());
const el = p.locator(sel).nth(+n); await el.scrollIntoViewIfNeeded(); await el.screenshot({ path: out }); await b.close();
