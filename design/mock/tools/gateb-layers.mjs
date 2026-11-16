// Gate B captures that the sweep does not cover: home at three times of day, «+» mode and its quick-log sheet,
// the Ask layer opened from the round button and Ctrl+K, pending edits, move date, and glass off.
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import path from 'node:path'; import fs from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core');
const file = path.resolve('design/mock/dist/mock.html'); const out = 'design/mock/shots/gateb/layers'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' });
const log = [];
async function shot(name, size, route, set, act) {
  const ctx = await b.newContext({ viewport: { width: size, height: size === 390 ? 844 : 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 120)));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.continue().catch(() => {}));
  await p.goto(pathToFileURL(file).href + '#' + route, { waitUntil: 'load' });
  await p.waitForFunction(() => !!window.__mock, null, { timeout: 20000 });
  await p.evaluate(s => window.__mock.set({ toolbar: 'off', theme: 'dark', ...s }), set || {});
  await p.waitForTimeout(500);
  let note = 'ok';
  try { if (act) await act(p); } catch (e) { note = 'ACT FAILED: ' + e.message.slice(0, 140); }
  await p.waitForTimeout(600);
  const f = `${out}/${name}-${size}-dark.png`; await p.screenshot({ path: f });
  const layer = await p.evaluate(() => !!document.querySelector('[role="dialog"], .qlog-pop'));
  log.push({ name, size, note, layerOpen: layer, errs }); await ctx.close();
}
const byText = (p, re, role = 'button') => p.getByRole(role, { name: re }).first();
for (const size of [390, 1440]) {
  await shot('home-morning', size, 'home', { time: 'morning' });
  await shot('home-day', size, 'home', { time: 'day' });
  await shot('home-evening', size, 'home', { time: 'evening' });
  await shot('home-plus', size, 'home', { round: 'plus' });
  // a phone: the round «+» opens the sheet; 768/1440: «تسجيل عادة» opens the panel under it (.qlog-pop, gate B)
  await shot('quicklog-sheet', size, 'home', { round: 'plus' }, async p => { await p.locator(size === 390 ? '.roundbtn' : '.y-log, .rail-log').first().click(); await p.waitForSelector('[role="dialog"], .qlog-pop'); });
  await shot('ask-layer-round', size, 'home', { round: 'ask' }, async p => { await byText(p, /^اسأل/).click(); });
  await shot('ask-layer-ctrlk', size, 'habits', {}, async p => { await p.keyboard.press('Control+k'); });
  await shot('goals-pending', size, 'goals', {}, async p => { await byText(p, /مراجعة التعديلات المعلّقة/).click(); });
  await shot('goals-move-date', size, 'goals?view=due', {}, async p => { await byText(p, /نقل/).click(); });
  await shot('glass-solid-home', size, 'home', { glass: 'solid' });
  await shot('glass-solid-day-evening', size, 'day/evening', { glass: 'solid' });
}
fs.writeFileSync(out + '/log.json', JSON.stringify(log, null, 1)); console.table(log.map(l => ({ n: l.name, s: l.size, note: l.note.slice(0, 60), layer: l.layerOpen, e: l.errs.length }))); await b.close();
