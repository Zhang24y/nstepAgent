// Measure text contrast on the walkthrough's pages: every visible text run against its effective
// background, in the light theme and in the dark one. Run it after nstep-walk.mjs, which leaves the pages
// it visits. It also saves the pages in the dark theme as `today-dark.png`, `conversation-dark.png`, and
// `goal-dark.png`, and the Settings dialog in dark as `settings-dark.png`; the settings dialog is measured
// in both themes. The last line is CONTRAST_OK or CONTRAST_FAILED.
//   node nstep-contrast.mjs <outDir>
import { mkdirSync } from 'node:fs'
import { launch, pageUrl } from './lib.mjs'

const [, , outDir = 'walk-shots'] = process.argv
mkdirSync(outDir, { recursive: true })
const url = pageUrl()
if (!url) {
  console.log('CONTRAST_FAILED: no server log with a ready line; run nstep-up.sh first')
  process.exit(1)
}
const browser = await launch()

const measure = (page, rootSelector) => page.evaluate((rootSelector) => {
  const parse = (value) => {
    const m = /rgba?\(([^)]+)\)/.exec(value)
    if (!m) return null
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number)
    return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }
  }
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 })
  const lum = (c) => {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
  }
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
  const backgroundOf = (node) => {
    const layers = []
    for (let n = node; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor)
      if (c && c.a > 0) { layers.push(c); if (c.a === 1) break }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 }
    for (const layer of layers.reverse()) base = over(layer, base)
    return base
  }
  const root = document.querySelector(rootSelector) ?? document.body
  const rows = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim()
    if (text === '') continue
    const el = node.parentElement
    if (!el || el.closest('[aria-hidden="true"], script, style, .sr-only')) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') continue
    const box = el.getBoundingClientRect()
    if (box.width === 0 || box.height === 0) continue
    const color = parse(style.color)
    const bg = backgroundOf(el)
    const size = Number.parseFloat(style.fontSize)
    rows.push({ text: text.slice(0, 40), ratio: Number(ratio(color, bg).toFixed(2)), size, weight: Number(style.fontWeight), color: style.color, cls: String(el.className?.baseVal ?? el.className).slice(0, 40) })
  }
  return rows
}, rootSelector)

/** Text runs measured below 4.5:1 over every page, for the last line. */
let failed = 0

const report = (name, rows) => {
  const seen = new Map()
  for (const row of rows) if (!seen.has(row.text)) seen.set(row.text, row)
  const all = [...seen.values()]
  const small = all.filter(row => !(row.size >= 24 || (row.size >= 18.66 && row.weight >= 700)))
  const failing = small.filter(row => row.ratio < 4.5).sort((a, b) => a.ratio - b.ratio)
  console.log(`\n== ${name}: ${all.length} text runs, ${failing.length} below 4.5:1`)
  failed += failing.length
  for (const row of failing) console.log(`   ${row.ratio}\t${row.size}px/${row.weight}\t${row.color}\t${row.text}`)
}

const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' })
await page.goto(url, { waitUntil: 'load' })
await page.waitForSelector('[data-slot]', { timeout: 30000 }).catch(() => {})
await page.waitForTimeout(1500)
report('Today 1440 light', await measure(page, 'body'))
await page.locator('[data-learning-recent] li button').first().click()
await page.waitForTimeout(1500)
report('conversation 1440 light (with status column)', await measure(page, 'body'))
await page.getByRole('button', { name: '目标', exact: true }).first().click()
await page.waitForTimeout(1000)
report('Goal page 1440 light', await measure(page, 'body'))
await page.getByRole('button', { name: '设置', exact: true }).first().click()
await page.waitForTimeout(900)
report('settings light', await measure(page, '[role="dialog"]'))
await page.keyboard.press('Escape')
// Dark theme: the appearance control on the general settings page.
await page.getByRole('button', { name: '设置', exact: true }).first().click()
await page.waitForTimeout(700)
const dark = page.getByRole('dialog').getByRole('radio', { name: /深色/ }).or(page.getByRole('dialog').getByText('深色', { exact: true })).first()
if (await dark.count()) { await dark.click(); await page.waitForTimeout(900) }
// The settings page itself, in dark, before the dialog is closed: the same measure its light run took.
await page.waitForTimeout(300)
await page.screenshot({ path: `${outDir}/settings-dark.png` })
report('settings dark', await measure(page, '[role="dialog"]'))
await page.keyboard.press('Escape')
await page.getByRole('button', { name: '今天', exact: true }).first().click()
await page.waitForTimeout(900)
await page.screenshot({ path: `${outDir}/today-dark.png` })
report('Today 1440 dark', await measure(page, 'body'))
await page.locator('[data-learning-recent] li button').first().click()
await page.waitForTimeout(1500)
await page.screenshot({ path: `${outDir}/conversation-dark.png` })
report('conversation 1440 dark (with status column)', await measure(page, 'body'))
await page.getByRole('button', { name: '目标', exact: true }).first().click()
await page.waitForTimeout(1000)
await page.screenshot({ path: `${outDir}/goal-dark.png` })
report('Goal page 1440 dark', await measure(page, 'body'))
console.log(failed === 0 ? 'CONTRAST_OK' : `CONTRAST_FAILED: ${failed} text run(s) below 4.5:1`)
await browser.close()
