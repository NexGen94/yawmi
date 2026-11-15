import { chromium, EXE, open } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
for (const [r, trig, w] of [['goals?view=due', 'button[aria-label^="نقل الموعد"]', 390], ['home', '.roundbtn[aria-label="اسأل"]', 390], ['settings?section=ai', 'button:has-text("إعادة ضبط كاملة")', 1440]]) {
  const { ctx, page } = await open(b, r, { width: w })
  const t = page.locator(trig).first()
  await t.evaluate((el) => { el.setAttribute('data-rv-trig', '1'); window.__trig = el })
  await t.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  for (const ms of [50, 300, 1000]) {
    await page.waitForTimeout(ms)
    console.log(r, ms, await page.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, id: a.id, cls: String(a.className).slice(0, 40), connected: window.__trig.isConnected, same: a === window.__trig, inertApp: !!document.querySelector('[inert]'), hidden: window.__trig.closest('[aria-hidden="true"]') ? 'aria-hidden ancestor' : '' } }))
  }
  // mouse click path
  await t.click(); await page.waitForTimeout(500); await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  console.log(' after mouse:', await page.evaluate(() => document.activeElement === window.__trig ? 'trigger' : document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 30)))
  await ctx.close()
}
await b.close()
