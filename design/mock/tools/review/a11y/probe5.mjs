import { chromium, EXE, open } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
{ const { ctx, page } = await open(b, 'settings?section=reminders', { width: 390 })
  const sw = page.locator('button[role="switch"]:not([disabled])').first()
  console.log('switches', await page.locator('[role="switch"]').count())
  await sw.focus()
  const g = () => page.evaluate(() => { const a = document.activeElement; return `${a.getAttribute('role')} «${(a.getAttribute('aria-label') || a.textContent).trim().slice(0, 30)}» checked=${a.getAttribute('aria-checked')} desc=${a.getAttribute('aria-describedby') ? 'yes' : 'no'}` })
  console.log(await g()); await page.keyboard.press('Space'); await page.waitForTimeout(100); console.log('space', await g()); await page.keyboard.press('Enter'); await page.waitForTimeout(100); console.log('enter', await g())
  await ctx.close() }
{ const { ctx, page } = await open(b, 'ask?q=2&consent=1', { width: 390, scheme: 'light' })
  await page.waitForTimeout(3000)
  let n = 0, found = false
  for (let i = 0; i < 80; i++) { await page.keyboard.press('Tab'); n++; const t = await page.evaluate(() => document.activeElement.textContent.trim().slice(0, 20)); if (/حفظ في الذاكرة/.test(t)) { found = true; break } }
  console.log('ask: reached «حفظ في الذاكرة» after wait:', found, n)
  await ctx.close() }
await b.close()
