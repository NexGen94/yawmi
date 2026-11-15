// Accessibility + layout audit of local HTML boards.
// Usage: node design/mock/tools/axe.mjs <file.html> [more.html ...]
// For each file, at 1440 light, 390 light and 390 dark: axe-core violations by impact,
// smallest computed font-size of any visible text node, horizontal overflow, and
// elements whose box extends past the viewport at narrow widths.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const files = process.argv.slice(2);
if (!files.length) { console.error('usage: axe.mjs <file.html> [...]'); process.exit(2); }
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const configs = [[1440, 'light'], [390, 'light'], [390, 'dark']];
const browser = await chromium.launch({ executablePath: exe });
const report = [];
for (const file of files) {
  for (const [width, scheme] of configs) {
    const page = await browser.newPage({ viewport: { width, height: width > 600 ? 900 : 844 }, colorScheme: scheme });
    await page.goto(pathToFileURL(path.resolve(file)).href, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.addScriptTag({ content: axeSrc });
    const axe = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } });
      return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length,
        nodes: v.nodes.slice(0, 6).map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 140), summary: (n.failureSummary || '').slice(0, 220) })) }));
    });
    const layout = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const overflow = document.documentElement.scrollWidth - vw;
      let min = Infinity, minSamples = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const latin = [];
      while (w.nextNode()) {
        const t = w.currentNode; const txt = t.textContent.trim(); if (!txt) continue;
        const el = t.parentElement; const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0 || !el.getClientRects().length) continue;
        if (el.closest('[aria-hidden="true"]')) { /* still visible, count it */ }
        const fs = parseFloat(cs.fontSize);
        if (fs < min) { min = fs; minSamples = []; }
        if (fs === min && minSamples.length < 6) minSamples.push(txt.slice(0, 40));
        if (/[A-Za-z]{3,}/.test(txt) && !el.closest('script,style,code,pre')) latin.push(txt.slice(0, 60));
      }
      const wide = [];
      for (const el of document.body.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        if (r.right > vw + 1 || r.left < -1) {
          // ignore if an ancestor clips overflow
          let clipped = false;
          for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
            const o = getComputedStyle(a); if (/(hidden|auto|scroll|clip)/.test(o.overflowX)) { clipped = true; break; }
          }
          if (!clipped) wide.push({ tag: el.tagName.toLowerCase(), cls: (el.className && el.className.baseVal === undefined ? el.className : '').toString().slice(0, 40), left: Math.round(r.left), right: Math.round(r.right) });
        }
      }
      return { overflow, minFont: min, minSamples, latin: [...new Set(latin)].slice(0, 40), latinCount: latin.length, wide: wide.slice(0, 12), wideCount: wide.length };
    });
    const byImpact = { critical: 0, serious: 0, moderate: 0, minor: 0 };
    for (const v of axe) byImpact[v.impact] = (byImpact[v.impact] || 0) + v.count;
    report.push({ file: path.basename(file), width, scheme, byImpact, violations: axe, ...layout });
    await page.close();
  }
}
await browser.close();
console.log(JSON.stringify(report, null, 1));
