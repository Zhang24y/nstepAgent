// Real-model smoke test of nstepAgent: the product as shipped, on its default model route.
//   node nstep-real.mjs <outDir>
// Run "nstep-up.sh --real" first (it costs a few model calls). The test types a goal on the Today page,
// answers the goal dialogue until the understanding is proposed, confirms it, opens the first step, and
// works the cards the agent shows: a reply clicked, a choice picked, a fill written, and the code of a code
// card written, run and handed in on the page. When the agent instead asks for pasted code, a small script is
// pasted once: that is the model not using a code card, and it is reported. What the model
// asks varies between runs, so the prepared answers are sent in turn and the test fails if the dialogue
// wants more than it has. A card the model did not end its turn with is reported, not failed: that is
// for the prompt to settle. The page URL (with its access token) is read from the server's log and never
// printed. Screenshots go to <outDir>; the last line is SMOKE_OK or SMOKE_FAILED.
// With NSTEP_DESKTOP_CDP=http://127.0.0.1:<port> the test drives the product window of a desktop shell that
// is already running (start it with `DSH_HOME=<a throwaway home> pnpm run dev:desktop`) instead of a browser.
import { mkdirSync } from 'node:fs'
import { attachDesktop, launch, pageUrl, REAL_HOME } from './lib.mjs'

const [, , outDir = 'walk-shots'] = process.argv
mkdirSync(outDir, { recursive: true })
const desktop = process.env.NSTEP_DESKTOP_CDP
const url = desktop ? 'dsh-app://app/' : pageUrl(REAL_HOME)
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
/** Sent once, when the agent asks the learner for code: the page has no code cell, so code goes in as text. */
const CODE = ['我没有真实的文件，先用练习文件。我写了这样几行，帮我运行看看：',
  'from pathlib import Path',
  "files = sorted(Path('.').rglob('*.xlsx'))",
  'print(len(files))',
  'for f in files:',
  '    print(f.name)'].join('\n')

const TURN_TIMEOUT = 300_000
/** A step that takes at least this long is reported apart from the verdict: the route behind the model was slow. */
const SLOW_AFTER = 60_000

// A desktop shell hands over its own window; a browser gets a fresh page.
const attached = desktop ? await attachDesktop(desktop) : undefined
const browser = attached?.browser ?? await launch()
const context = attached ? undefined : await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' })
const page = attached?.page ?? await context.newPage()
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
  // `fill` keeps the line breaks of pasted code; typing them would send each line as its own message.
  await input.fill(text)
  await page.keyboard.press('Enter')
}
/** Wait until the model has answered: the Stop control appears while it runs and is gone when it is done. */
const answered = async (timeout) => {
  await stopButton().first().waitFor({ timeout: 20000 }).catch(() => {})
  await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'), undefined, { timeout })
  await page.waitForTimeout(1200)
}
const lastAssistant = async () => squeeze(await page.locator('[data-slot="main"]').innerText(), 260)
/** The newest card of the conversation that takes input now; none counts as an empty locator. */
const openCard = () => page.locator('[data-nstep-card][data-open]').last()
/** The verdict the page gave the newest answered card. */
const verdict = () => page.locator('[data-nstep-card] [data-correct]').last()
/** What the newest card shows: its kind and its text. */
const cardSeen = async () => {
  const card = page.locator('[data-nstep-card]').last()
  return `card ${await card.getAttribute('data-nstep-card')}: ${squeeze(await card.innerText(), 220)}`
}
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

if (desktop) await page.reload({ waitUntil: 'load' })
else await page.goto(url, { waitUntil: 'load' })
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
  go = await step('goal dialogue: a question comes as a card, and one click on it answers', async () => {
    if (await openCard().count() === 0) {
      console.log(`${stamp()} NOTE no card to answer with: the model asked in plain text`)
      return
    }
    console.log(`${stamp()} ${await cardSeen()}`)
    const reply = openCard().getByRole('group').getByRole('button').first()
    if (await reply.count() === 0) throw new Error('the card of the goal dialogue offers no reply to click')
    await reply.click()
    await answered(TURN_TIMEOUT)
    console.log(`${stamp()} tutor: ${await lastAssistant()}`)
    await shot('real-11b-goal-replied')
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
    if (await page.locator('[data-nstep-card]').count() === 0) console.log(`${stamp()} NOTE the turn ended without a card`)
    else console.log(`${stamp()} ${await cardSeen()}`)
  })
}
if (go) {
  // The script is pasted at most once, the first time the agent asks for code.
  let pasted = false
  go = await step('the learner works the cards: a reply, a choice, a fill, a code card, or else a pasted script', async () => {
    for (let turn = 0; turn < 5; turn += 1) {
      if (await openCard().count() === 0) {
        // No card to work: the learner says what they understood, as they would without a card.
        await send('我先说说我的理解：自动化脚本就是把重复的手工操作写成程序，让电脑替我做；数据先记下来，再按天汇总。')
      } else if (await openCard().getAttribute('data-nstep-card') === 'choice') {
        await openCard().getByRole('button').first().click()
        await verdict().waitFor({ timeout: 20000 })
        console.log(`${stamp()} answered; the page judged it ${await verdict().getAttribute('data-correct')}`)
      } else if (await openCard().getAttribute('data-nstep-card') === 'fill') {
        await openCard().getByRole('textbox').fill('把重复的手工操作写成程序，让电脑替我做。')
        await openCard().getByRole('button', { name: '提交', exact: true }).click()
      } else if (await openCard().getAttribute('data-nstep-card') === 'code') {
        // The learner writes, runs, and hands in on the page: no other tool, nothing pasted into the chat.
        const card = openCard()
        await card.getByRole('textbox', { name: '代码' }).fill('print("我在页面里运行的代码")\nprint(2 + 3)')
        await card.getByRole('button', { name: '运行', exact: true }).click()
        await card.getByRole('region', { name: '运行输出' }).waitFor({ timeout: 90000 })
        console.log(`${stamp()} ran on the page: ${squeeze(await card.getByRole('status').innerText(), 60)}`)
        await shot(`real-15-code-${turn}`)
        await card.getByRole('button', { name: '交给智能体', exact: true }).click()
      } else if (!pasted && /贴(给|过来|到|在|上来|进|入)/.test(await openCard().innerText())
        && /代码|脚本|输出/.test(await openCard().innerText())) {
        pasted = true
        console.log(`${stamp()} NOTE no code card: the agent asked for pasted code; pasting a small script`)
        await send(CODE)
      } else {
        // The replies of an explanation or a question sit in their own group; a code block has a Copy button too.
        const reply = openCard().getByRole('group').getByRole('button').first()
        if (await reply.count() === 0) {
          console.log(`${stamp()} NOTE the card offers no reply to click`)
          await send('我先说说我的理解：自动化脚本就是把重复的手工操作写成程序，让电脑替我做。')
        } else {
          console.log(`${stamp()} clicking: ${squeeze(await reply.innerText(), 40)}`)
          await reply.click()
        }
      }
      await answered(TURN_TIMEOUT)
      console.log(`${stamp()} tutor: ${await lastAssistant()}`)
      if (await page.locator('[data-nstep-card]').count() > 0) console.log(`${stamp()} ${await cardSeen()}`)
      await shot(`real-15-turn-${turn}`)
    }
    console.log(`${stamp()} column: ${squeeze(await column().innerText(), 300)}`)
  })
}

console.log(results.join('\n'))
console.log(logs.length === 0 ? 'CONSOLE_CLEAN' : `LOGS (${logs.length}):\n${[...new Set(logs.map(line => line.replace(/\(http:[^)]*\)/g, '(bundle)')))].slice(0, 12).join('\n')}`)
console.log(results.some(line => line.startsWith('FAIL')) ? 'SMOKE_FAILED' : 'SMOKE_OK')
await browser.close()
