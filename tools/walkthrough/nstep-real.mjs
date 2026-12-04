// Real-model smoke test of nstepAgent: the product as shipped, on its default model route.
//   node nstep-real.mjs <outDir>
// Run "nstep-up.sh --real" first (it costs a few model calls). The test types a goal on the Today page,
// answers the goal dialogue until the understanding is proposed, confirms it, opens the first step, and
// sends one learner message. What the model asks varies between runs, so the prepared answers are sent
// in turn and the test fails if the dialogue wants more than it has. The page URL (with its access
// token) is read from the server's log and never printed. Screenshots go to <outDir>; the last line is
// SMOKE_OK or SMOKE_FAILED.
import { mkdirSync } from 'node:fs'
import { launch, pageUrl, REAL_HOME } from './lib.mjs'

const [, , outDir = 'walk-shots'] = process.argv
mkdirSync(outDir, { recursive: true })
const url = pageUrl(REAL_HOME)
if (!url) {
  console.log('SMOKE_FAILED: no server log with a ready line; run nstep-up.sh --real first')
  process.exit(1)
}

/** Sent in turn while the goal dialogue keeps asking; together they say enough to settle the goal. */
const answers = [
  '我的记录是 Excel 表格，每天一个文件。我会一点 Python，写过几个小脚本，每周能投入大约五个小时。',
  '把每天的记录合并成一张总表，按周和按项目分别统计花了多少时间。',
  '每周一张汇总表就够了，格式跟着我原来的 Excel 走。',
  '就这些，可以开始了。',
]

/** How long one model turn may take before the test gives up. */
const TURN_TIMEOUT = 300_000
/** A step that takes at least this long is reported apart from the verdict: the route behind the model was slow. */
const SLOW_AFTER = 60_000

const browser = await launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' })
const page = await context.newPage()
const logs = []
page.on('console', (message) => {
  if (message.type() === 'error' || message.type() === 'warning') logs.push(`[console.${message.type()}] ${message.text().slice(0, 240)}`)
})
page.on('pageerror', (error) => { logs.push(`[pageerror] ${error.message.slice(0, 240)}`) })

const shot = (name) => page.screenshot({ path: `${outDir}/${name}.png` })
const stamp = () => new Date().toTimeString().slice(0, 8)
const squeeze = (text, length) => text.replace(/\s+/g, ' ').slice(0, length)
const column = () => page.locator('[data-learning-column]').first()
const today = () => page.locator('[data-learning-today]')
const stopButton = () => page.getByRole('button', { name: '停止生成', exact: true })
const send = async (text) => {
  const input = page.locator('[data-composer-input]').first()
  await input.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
/** Wait until the model has answered: the Stop control appears while it runs and is gone when it is done. */
const answered = async (timeout) => {
  await stopButton().first().waitFor({ timeout: 20000 }).catch(() => {})
  await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), undefined, { timeout })
  await page.waitForTimeout(1200)
}
const lastAssistant = async () => squeeze(await page.locator('[data-slot="main"]').innerText(), 260)
const results = []
const step = async (name, run) => {
  const started = Date.now()
  const seconds = () => Math.round((Date.now() - started) / 1000)
  try {
    await run()
    results.push(`ok   ${name} (${seconds()}s)`)
    if (Date.now() - started >= SLOW_AFTER) results.push(`SLOW ${name}: the model took ${seconds()}s`)
  } catch (error) {
    results.push(`FAIL ${name}: ${squeeze(String(error?.message ?? error).split('\n')[0], 200)}`)
    await shot('xx-real-failed').catch(() => {})
    return false
  }
  return true
}

await page.goto(url, { waitUntil: 'load' })
await page.waitForSelector('[data-learning-today]', { timeout: 30000 })
await page.waitForTimeout(1500)

let go = await step('opens ready on the default route, no key typed', async () => {
  const text = await today().innerText()
  if (text.includes('还没有配置模型')) throw new Error('the product asks for a model: the default route lists none')
  await shot('real-10-today')
})
if (go) {
  go = await step('goal dialogue: the model asks its question', async () => {
    await today().locator('textarea').fill('我想学会用 Python 写自动化脚本，处理我每天的日常工作记录。')
    await page.getByRole('button', { name: '开始聊', exact: true }).click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    await answered(TURN_TIMEOUT)
    console.log(`${stamp()} tutor: ${await lastAssistant()}`)
    await shot('real-11-goal-question')
  })
}
if (go) {
  go = await step('goal dialogue: answers settle the goal understanding', async () => {
    for (const answer of answers) {
      if (await column().getByRole('button', { name: '对，开始学' }).count()) break
      await send(answer)
      await answered(TURN_TIMEOUT)
      console.log(`${stamp()} tutor: ${await lastAssistant()}`)
    }
    if (!await column().getByRole('button', { name: '对，开始学' }).count()) {
      throw new Error(`the dialogue keeps asking after every prepared answer: ${await lastAssistant()}`)
    }
    console.log(`${stamp()} proposal: ${squeeze(await column().innerText(), 420)}`)
    await shot('real-12-goal-proposal')
  })
}
if (go) {
  go = await step('confirming decides the first step', async () => {
    await column().getByRole('button', { name: '对，开始学' }).click()
    await today().getByRole('button', { name: '开始', exact: true }).waitFor({ timeout: 180000 })
    await page.waitForTimeout(800)
    console.log(`${stamp()} first step: ${squeeze(await today().innerText(), 420)}`)
    await shot('real-13-first-step')
  })
}
if (go) {
  go = await step('tutoring opens and answers', async () => {
    await today().getByRole('button', { name: '开始', exact: true }).click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    await answered(TURN_TIMEOUT)
    console.log(`${stamp()} tutor: ${await lastAssistant()}`)
    await shot('real-14-tutoring')
  })
}
if (go) {
  go = await step('a learner turn is answered', async () => {
    await send('我先说说我的理解：自动化脚本就是把重复的手工操作写成程序，让电脑替我做；数据先记下来，再按天汇总。')
    await answered(TURN_TIMEOUT)
    console.log(`${stamp()} tutor: ${await lastAssistant()}`)
    console.log(`${stamp()} column: ${squeeze(await column().innerText(), 300)}`)
    await shot('real-15-answered')
  })
}

console.log(results.join('\n'))
console.log(logs.length === 0 ? 'CONSOLE_CLEAN' : `LOGS (${logs.length}):\n${[...new Set(logs.map(line => line.replace(/\(http:[^)]*\)/g, '(bundle)')))].slice(0, 12).join('\n')}`)
console.log(results.some(line => line.startsWith('FAIL')) ? 'SMOKE_FAILED' : 'SMOKE_OK')
await browser.close()
