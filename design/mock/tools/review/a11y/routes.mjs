import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const file = path.resolve(here, '../../../dist/mock.html')
const exe = 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const b = await chromium.launch({ executablePath: exe })
const p = await b.newPage()
await p.goto(pathToFileURL(file).href + '#index')
await p.waitForFunction(() => !!window.__mock)
console.log(JSON.stringify(await p.evaluate(() => window.__mock.routes().map(r => ({ id: r.id, path: r.path, chrome: r.chrome, index: (r.index || []).map(i => i.to) }))), null, 0))
console.log(await p.evaluate(() => Object.keys(window.__mock)))
await b.close()
