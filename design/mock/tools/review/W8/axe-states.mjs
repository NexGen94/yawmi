// W8 axe on the states a route sweep never opens: dialogs, the weekly option selected, first-habit steps,
// the install card, an expanded AI line, a selected calendar day, the year grid focused.
// Usage: node design/mock/tools/review/W8/axe-states.mjs   (reads design/mock/dist/mock.html)
// Prints every serious/critical (and moderate, labelled) violation per scenario.
import { chromium, EXE, open, runAxe } from '../a11y/lib.mjs'

const b = await chromium.launch({ executablePath: EXE })
const scenarios = [
  ['habit editor, weekly selected', 'habits/new', 1440, async (p) => { await p.getByRole('radio', { name: /مرات في الأسبوع/ }).click(); await p.waitForTimeout(200) }],
  ['habit editor, weekly selected (phone)', 'habits/new', 390, async (p) => { await p.getByRole('radio', { name: /مرات في الأسبوع/ }).click(); await p.waitForTimeout(200) }],
  ['first habit, step 1', 'habits/first', 390, async () => {}],
  ['first habit, step 2', 'habits/first', 390, async (p) => { await p.getByRole('button', { name: 'الجسم' }).click(); await p.waitForTimeout(150) }],
  ['first habit, step 3', 'habits/first', 390, async (p) => { await p.getByRole('button', { name: 'الجسم' }).click(); await p.getByRole('button', { name: /كوب ماء/ }).click(); await p.waitForTimeout(150) }],
  ['shortcuts dialog', 'home', 1440, async (p) => { await p.keyboard.press('?'); await p.waitForTimeout(250) }],
  ['rest-day dialog', 'habits', 390, async (p) => { await p.getByRole('button', { name: 'يوم راحة' }).first().click(); await p.waitForTimeout(250) }],
  ['rest-day dialog (desk)', 'habits', 1440, async (p) => { await p.getByRole('button', { name: 'يوم راحة' }).first().click(); await p.waitForTimeout(250) }],
  ['install card after first tick', 'home', 390, async (p) => { await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(400) }],
  ['AI lines expanded (review)', 'review', 1440, async (p) => { for (const w of await p.locator('.rt-lines .ai-why').all()) await w.click(); await p.waitForTimeout(150) }],
  ['AI lines expanded (home, consent on)', 'home?ai=morning', 390, async (p) => { for (const w of await p.locator('.ai-why').all()) await w.click(); await p.waitForTimeout(150) }],
  ['calendar month, day selected', 'calendar?view=month&d=2026-11-21', 1440, async () => {}],
  ['calendar week (phone, dark)', 'calendar?view=week', 390, async () => {}, 'dark'],
  ['calendar rest dialog', 'calendar?view=month&d=2026-11-21', 1440, async (p) => { await p.getByRole('button', { name: 'يوم راحة لهذا اليوم' }).click(); await p.waitForTimeout(250) }],
  ['year grid focused', 'habits/english-min', 1440, async (p) => { await p.locator('.yg [role=gridcell][tabindex="0"]').focus(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150) }],
  ['habit row celebration (motion on)', 'home', 390, async (p) => { await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(200) }],
]
let serious = 0
for (const [name, route, width, act, scheme = 'light'] of scenarios) {
  const { ctx, page: p } = await open(b, route, { width, scheme, reduced: name.includes('motion on') ? false : true })
  try {
    await act(p)
    const r = await runAxe(p)
    const app = r.violations.map((v) => ({ ...v, nodes: v.nodes.filter((n) => n.where === 'app' || n.where === 'unknown') })).filter((v) => v.nodes.length)
    const bad = app.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    serious += bad.reduce((a, v) => a + v.nodes.length, 0)
    console.log(`${bad.length ? 'FAIL' : 'ok  '} ${name} | ${scheme} ${width}: serious/critical ${bad.reduce((a, v) => a + v.nodes.length, 0)}, other ${app.filter((v) => !bad.includes(v)).map((v) => `${v.impact}:${v.id}×${v.nodes.length}`).join(' ') || '0'}`)
    for (const v of bad) for (const n of v.nodes.slice(0, 3)) console.log(`     - ${v.id} ${n.target} | ${n.html.slice(0, 110)} | ${n.summary.replace(/\n/g, ' ').slice(0, 160)}`)
  } catch (e) { serious++; console.log(`FAIL ${name}: ${String(e.message).split('\n')[0].slice(0, 160)}`) }
  await ctx.close()
}
console.log(`\nserious/critical total: ${serious}`)
await b.close()
process.exit(serious ? 1 : 0)
