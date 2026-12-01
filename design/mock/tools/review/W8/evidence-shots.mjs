// W8 fix round: 390 light + dark shots of the states the route sweep never opens.
// Usage: node design/mock/tools/review/W8/evidence-shots.mjs   (reads design/mock/dist/mock.html; writes design/mock/shots/W8/ev-*.png)
import fs from 'node:fs'
import { chromium, EXE, open } from '../a11y/lib.mjs'

const OUT = 'design/mock/shots/W8'
fs.mkdirSync(OUT, { recursive: true })
const b = await chromium.launch({ executablePath: EXE })
const shots = [
  ['ev-install-card', 'home', async (p) => { await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(500); await p.locator('.inst').scrollIntoViewIfNeeded() }],
  ['ev-install-steps', 'home', async (p) => { await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(400); await p.getByRole('button', { name: 'كيف أثبّت؟' }).click(); await p.waitForTimeout(200); await p.locator('.inst').scrollIntoViewIfNeeded() }],
  ['ev-ai-line-open', 'home?ai=morning', async (p) => { await p.locator('.ai-why').first().click(); await p.waitForTimeout(200); await p.locator('.sum-ai').first().scrollIntoViewIfNeeded() }],
  ['ev-ai-line-hidden', 'home?ai=morning', async (p) => { await p.locator('.ai-x').first().click(); await p.waitForTimeout(300); await p.locator('.sum-ai').first().scrollIntoViewIfNeeded() }],
  ['ev-weekly-selected', 'habits/new', async (p) => { await p.getByRole('radio', { name: /مرات في الأسبوع/ }).click(); await p.getByRole('button', { name: 'أكثر بمرة' }).click(); await p.waitForTimeout(250) }],
  ['ev-first-habit-step2', 'habits/first', async (p) => { await p.getByRole('button', { name: 'الجسم' }).click(); await p.waitForTimeout(250) }],
  ['ev-first-habit-step3', 'habits/first', async (p) => { await p.getByRole('button', { name: 'الجسم' }).click(); await p.getByRole('button', { name: /كوب ماء/ }).click(); await p.waitForTimeout(250) }],
  ['ev-celebration', 'home', async (p) => { await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(260) }, false],
  ['ev-calendar-week', 'calendar?view=week', async () => {}],
  ['ev-shortcuts', 'home', async (p) => { await p.keyboard.press('?'); await p.waitForTimeout(400) }],
  ['ev-ritual', 'review', async (p) => { await p.locator('.rt-lines').scrollIntoViewIfNeeded(); await p.waitForTimeout(150) }],
]
for (const [name, route, act, reduced = true] of shots) {
  for (const scheme of ['light', 'dark']) {
    const width = name === 'ev-shortcuts' ? 1440 : 390
    const { ctx, page: p } = await open(b, route, { width, scheme, reduced })
    try { await act(p); await p.screenshot({ path: `${OUT}/${name}-${width}-${scheme}.png` }) } catch (e) { console.log('FAIL', name, scheme, String(e.message).split('\n')[0]) }
    await ctx.close()
  }
}
await b.close()
console.log('evidence shots:', fs.readdirSync(OUT).filter((f) => f.startsWith('ev-')).length)
