import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import path from 'node:path';
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core');
const file = process.argv[2] || 'design/mock/dist/mock.html';
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); const errs = [];
p.on('pageerror', e => errs.push('pageerror: ' + e.message.slice(0, 300))); p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
await p.goto(pathToFileURL(path.resolve(file)).href + '#home', { waitUntil: 'load' }); await p.waitForTimeout(4000);
console.log(JSON.stringify({ hasMock: await p.evaluate(() => !!window.__mock), keys: await p.evaluate(() => window.__mock ? Object.keys(window.__mock) : null), text: (await p.evaluate(() => document.body.innerText)).slice(0, 120), errs }, null, 1)); await b.close();
