// End-to-end walkthrough of nstepAgent against the scripted local model.
//   node nstep-walk.mjs <outDir> [fromStep]
// Run nstep-up.sh first: the page URL (with its access token) is read from the server's log and is
// never printed. Screenshots go to <outDir>; the last line is WALK_OK or WALK_FAILED.
import { mkdirSync } from 'node:fs'
import { launch, pageUrl } from './lib.mjs'

const [, , outDir = 'walk-shots', fromArg = '0'] = process.argv
mkdirSync(outDir, { recursive: true })
const fromStep = Number(fromArg)
const url = pageUrl()
if (!url) {
  console.log('WALK_FAILED: no server log with a ready line; run nstep-up.sh first')
  process.exit(1)
}

const browser = await launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN', acceptDownloads: true })
const page = await context.newPage()
const logs = []
page.on('console', (message) => {
  if (message.type() === 'error' || message.type() === 'warning') logs.push(`[console.${message.type()}] ${message.text()}`)
})
page.on('pageerror', (error) => { logs.push(`[pageerror] ${error.message}`) })
page.on('requestfailed', (request) => {
  logs.push(`[requestfailed] ${request.method()} ${new URL(request.url()).pathname} ${request.failure()?.errorText}`)
})

const shot = (name) => page.screenshot({ path: `${outDir}/${name}.png` })
const see = (text, timeout = Number(process.env.WALK_SEE ?? 45000)) => page.getByText(text, { exact: false }).first().waitFor({ timeout })
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const send = async (text) => {
  const input = page.locator('[data-composer-input]').first()
  await input.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
const settle = (ms = 900) => page.waitForTimeout(ms)
const column = () => page.locator('[data-learning-column]').first()
/** The one card of the conversation that takes input right now. */
const openCard = () => page.locator('[data-nstep-card][data-open]').first()
/** Wait until a card of the conversation took the learner's answer, and was judged as given. */
const judged = (correct) => page.locator(`[data-nstep-card] [data-correct="${correct}"]`).last().waitFor({ timeout: 45000 })
/**
 * Work through the cards of a tutoring conversation the way the scripted model lays them out: read, ask
 * for the exercise, pick the right option, until every standard of the step has evidence.
 */
const learnThrough = async () => {
  for (let round = 0; round < 16; round += 1) {
    if (await page.getByText('想收尾的话').count()) return
    if (await openCard().count() === 0) {
      await settle(500)
      continue
    }
    // The scripted model's questions keep the right answer first.
    if (await openCard().getAttribute('data-nstep-card') === 'choice') await openCard().getByRole('button').first().click()
    else await openCard().getByRole('button', { name: '继续', exact: true }).first().click()
    await settle(900)
  }
  throw new Error('the tutoring cards never reached the end of the step')
}

await page.goto(url, { waitUntil: 'load' })
await page.waitForSelector('[data-slot]', { timeout: 30000 }).catch(() => {})
await page.waitForTimeout(1500)

const steps = [
  ['onboarding', async () => {
    await see('你想学什么？')
    await settle(600)
    await shot('10-onboarding')
  }],
  ['goal dialogue opens in place', async () => {
    await page.locator('[data-learning-today] textarea').fill('我想训练一个能够理解我个人工作习惯的 AI 助手，每周能投入五个小时。')
    await click('开始聊')
    await see('你现在写代码的基础大概什么样')
    await settle(1200)
    await shot('11-goal-dialogue')
  }],
  ['a reply on the goal dialogue card goes on to a proposal that waits in the status column', async () => {
    // The card's replies are buttons: one click is one turn of the learner's own.
    await openCard().getByRole('button', { name: '会一点 Python', exact: true }).click()
    await see('这是它对你目标的理解')
    await settle(800)
    await shot('12-goal-proposal')
  }],
  ['confirming the goal decides the first step', async () => {
    await column().getByRole('button', { name: '对，开始学' }).click()
    await see('弄懂 AI 助手的基本循环')
    await settle(700)
    await shot('13-first-step')
  }],
  ['starting the step opens its conversation on a card', async () => {
    await click('开始')
    await see('一个助手的三步循环')
    await settle(800)
    await shot('14a-explain-card')
    // A reply on the card is sent as the learner's own message; the next turn ends on a question.
    await openCard().getByRole('button', { name: '来一道练习', exact: true }).click()
    await see('它「看到你在写文档」属于哪一步')
    await settle(800)
    await shot('14b-choice-card')
  }],
  ['a wrong option is judged on the page at once', async () => {
    await openCard().getByRole('button', { name: '行动', exact: true }).click()
    await judged('false')
    // The tutor then comes back with the point said another way.
    await see('换个说法')
    await settle(600)
    await shot('14c-answered-wrong')
  }],
  ['a right option is recorded as evidence, and the step goes on to its next point', async () => {
    await openCard().getByRole('button', { name: '再试一次', exact: true }).click()
    await see('它「看到你在写文档」属于哪一步')
    await openCard().getByRole('button', { name: '感知', exact: true }).click()
    await judged('true')
    await see('第二个要点')
    await settle(600)
    await shot('14d-answered-right')
    await openCard().getByRole('button', { name: '继续', exact: true }).click()
    await see('下面哪一个更像你工作里可以用上这个循环的例子')
    await openCard().getByRole('button').first().click()
    await see('两条完成标准都有你的原话作证据了')
    await settle(800)
    await shot('14-teaching')
  }],
  ['a code card runs the learner’s code on the page, and hands it in', async () => {
    await openCard().getByRole('button', { name: '写一段代码', exact: true }).click()
    await see('写一行 Python 代码')
    const card = openCard()
    const editor = card.getByRole('textbox', { name: '代码' })
    if (await editor.inputValue() !== 'print("第一步")\n') throw new Error('the code card does not open with its starter code')
    // The agent judges what ran: nothing can be handed in before a run.
    if (!await card.getByRole('button', { name: '交给智能体', exact: true }).isDisabled()) throw new Error('code can be handed in before it ran')
    await editor.fill('print(unknown_name)')
    await card.getByRole('button', { name: '运行', exact: true }).click()
    await see('NameError')
    await settle(400)
    await shot('14e-code-error')
    await editor.fill('print("你好，nstep")')
    await card.getByRole('button', { name: '运行', exact: true }).click()
    await see('运行完了')
    await see('你好，nstep')
    await settle(400)
    await shot('14f-code-run')
    await card.getByRole('button', { name: '交给智能体', exact: true }).click()
    await see('已交给智能体')
    // The scripted tutor records the code as evidence, as it does a right answer, and ends on its last card.
    await settle(1500)
    await shot('14g-code-handed-in')
  }],
  ['the conversation takes text only', async () => {
    if (await page.getByRole('button', { name: '添加文件或调用指令' }).count()) throw new Error('the add button is still in the composer')
    if (await page.locator('input[type="file"]').count()) throw new Error('the composer still has a file input')
    const input = page.locator('[data-composer-input]').first()
    await input.click()
    await page.keyboard.type('/压缩')
    await settle(700)
    if (await page.locator('[role="listbox"], [role="menu"]').count()) throw new Error('a command menu opened on a typed slash')
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Backspace')
    await settle(300)
    await shot('14b-text-only')
  }],
  ['completing decides the next step', async () => {
    await column().getByRole('button', { name: '完成这一步' }).click()
    await see('写一个记录每天工作时段的小脚本')
    await settle(700)
    await shot('15-after-complete')
  }],
  ['back to Today shows the second step', async () => {
    await column().getByRole('button', { name: '回到今天' }).click()
    await see('这一步可以在对话里运行代码')
    await settle(500)
    await shot('16-second-step')
  }],
  ['completing with a criterion uncovered starts a verification', async () => {
    await click('开始')
    await learnThrough()
    await column().getByRole('button', { name: '完成这一步' }).click()
    await see('先验证一下')
    await settle(800)
    await shot('17-verifying')
  }],
  ['answering the verification on its card completes the step', async () => {
    await openCard().getByRole('textbox').fill('脚本能记录，也能按天汇总。')
    await openCard().getByRole('button', { name: '提交', exact: true }).click()
    // The card has no answer of its own to compare with, so it says the agent will judge it.
    await see('由智能体判断')
    await settle(700)
    await shot('18a-fill-answered')
    await see('下一步已经定好')
    await settle(700)
    await shot('18-verified')
  }],
  ['asking for another step redecides, and so does declining a proposed pause', async () => {
    await click('回到今天')
    await see('读一篇')
    await click('换一步')
    await page.locator('[data-learning-today] textarea').fill('这部分我已经会了')
    await click('重新定')
    await see('换一步：速览')
    await settle(600)
    await shot('19-adjusted')
    // A learner who says the week is busy is offered a pause instead of a step.
    await click('换一步')
    await page.locator('[data-learning-today] textarea').fill('这周很忙')
    await click('重新定')
    await see('建议先暂停这个目标')
    await settle(600)
    await shot('19b-pause-proposed')
    // Declining leaves nothing waiting, so the next step is decided right away rather than waited for.
    await page.locator('[data-learning-today]').getByRole('button', { name: '继续学', exact: true }).click()
    await see('换一步：速览')
    await settle(600)
    await shot('19c-pause-declined')
  }],
  ['the Goal page', async () => {
    await page.locator('nav').getByRole('button', { name: '目标' }).click()
    await see('目标的变更')
    await settle(600)
    await shot('20-goal')
  }],
  ['a reported gap waits for a decision', async () => {
    await page.locator('nav').getByRole('button', { name: '今天' }).click()
    await see('换一步：速览')
    await click('开始')
    await learnThrough()
    await send('我对循环我不懂。')
    await see('发现一个前置缺口')
    await settle(600)
    await shot('21-gap')
  }],
  ['accepting the gap starts a branch', async () => {
    await column().getByRole('button', { name: '先补这个' }).click()
    await see('用 for 循环遍历一周的工作记录')
    await settle(600)
    await shot('22-branch-decided')
  }],
  ['the branch step runs beside its branch card', async () => {
    await column().getByRole('button', { name: '回到今天' }).click()
    await see('支线 · 第 1 层')
    await settle(400)
    await shot('23-branch-today')
    await click('开始')
    await see('补到这个程度就回主线')
    await settle(900)
    await shot('24-branch-teaching')
  }],
  ['returning to the mainline asks first', async () => {
    await column().getByRole('button', { name: '回主线' }).click()
    await see('回到主线？')
    await settle(400)
    await shot('25-return-confirm')
    await page.getByRole('dialog').getByRole('button', { name: '回主线' }).click()
    // The branch step reads as skipped and the step it interrupted is back as the next one.
    await column().locator('p').getByText('下一步', { exact: true }).waitFor({ timeout: 30000 })
    await see('跳过')
    await settle(600)
    await shot('26-returned')
  }],
  ['starting the returned step resumes its conversation', async () => {
    // The step the branch interrupted is back as the next one and keeps its conversation.
    await click('回到今天')
    await see('换一步：速览')
    await click('开始')
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    // The conversation picks up where it stood: on the card that ended it.
    await see('想收尾的话')
    await settle(900)
    await shot('26b-resumed')
  }],
  ['recent learning opens an earlier conversation', async () => {
    const recent = page.locator('[data-learning-recent]')
    const count = await recent.locator('li').count()
    console.log(`     recent rows: ${count}`)
    await recent.locator('li button').nth(1).click()
    await settle(1500)
    await shot('27-recent-opened')
  }],
  ['settings lists the learning data page', async () => {
    await click('设置')
    await see('学习数据')
    await page.locator('[role="dialog"]').getByRole('button', { name: '学习数据' }).first().click()
    await see('导出备份')
    await settle(600)
    await shot('28-settings-data')
  }],
  ['export downloads a backup', async () => {
    const waiting = page.waitForEvent('download', { timeout: 15000 })
    await page.getByRole('button', { name: '导出备份', exact: true }).click()
    const download = await waiting
    console.log(`     downloaded: ${download.suggestedFilename()}`)
    await settle(600)
    await shot('29-settings-exported')
  }],
  ['the learning model is chosen on the Models page', async () => {
    await page.locator('[role="dialog"] nav').getByRole('button', { name: '模型' }).click()
    const picker = page.getByRole('combobox', { name: '学习用的模型' })
    await picker.waitFor({ timeout: 15000 })
    await settle(600)
    await shot('29b-model-picker')
    await picker.selectOption({ label: 'nstep mock lite' })
    await page.waitForFunction(
      () => document.querySelector('select[aria-busy]')?.value === JSON.stringify(['nstep-mock', 'nstep-mock-model-lite']),
      undefined, { timeout: 15000 })
    await settle(400)
    await shot('29c-model-switched')
    // The walkthrough's script answers under either name; put the first one back.
    await picker.selectOption({ label: 'nstep mock' })
    await page.waitForFunction(
      () => document.querySelector('select[aria-busy]')?.value === JSON.stringify(['nstep-mock', 'nstep-mock-model']),
      undefined, { timeout: 15000 })
  }],
  ['narrow frame: Today at 768 and 375', async () => {
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 768, height: 900 })
    await page.locator('nav').getByRole('button', { name: '今天' }).click().catch(() => {})
    await settle(800)
    if (await column().count()) throw new Error('the status column docks at 768 and squeezes Today')
    await shot('30-today-768')
    await page.setViewportSize({ width: 375, height: 760 })
    await settle(800)
    await shot('31-today-375')
  }],
  ['narrow frame: the status column covers a conversation on request', async () => {
    // At 375 the sidebar is a drawer: open it, then pick the third conversation.
    await page.getByRole('button', { name: '打开侧边栏' }).first().click()
    await page.locator('[data-learning-recent] li button').nth(2).click()
    await settle(1200)
    await shot('32-conversation-375')
    await page.getByRole('button', { name: '学习状态', exact: true }).first().click()
    await column().waitFor({ timeout: 10000 })
    await settle(500)
    await shot('33-overlay-375')
    // A column opened at 375 stays open when the frame grows to 768: 768 is still too narrow to dock.
    await page.setViewportSize({ width: 768, height: 900 })
    await settle(900)
    await shot('34-overlay-768')
    await column().getByRole('button', { name: '关闭学习状态' }).click()
    await column().waitFor({ state: 'detached', timeout: 10000 })
    await page.locator('[data-learning-recent] li button').nth(2).click()
    await settle(1200)
    await shot('35-conversation-768')
    await page.getByRole('button', { name: '学习状态', exact: true }).first().click()
    await column().waitFor({ timeout: 10000 })
    await settle(500)
    await shot('36-overlay-reopened-768')
  }],
]

let failed = false
for (const [index, [name, run]] of steps.entries()) {
  if (index < fromStep) continue
  const started = Date.now()
  try {
    await run()
    console.log(`ok   ${String(index).padStart(2)} ${name} (${Date.now() - started}ms)`)
  } catch (error) {
    failed = true
    console.log(`FAIL ${String(index).padStart(2)} ${name}: ${String(error?.message ?? error).split('\n').slice(0, 3).join(' | ').slice(0, 400)}`)
    await shot(`xx-failed-${index}`).catch(() => {})
    break
  }
}
const clean = (line) => line.replace(/\(http:[^)]*\)/g, '(bundle)').split('\n')[0].slice(0, 300)
console.log(logs.length === 0 ? 'CONSOLE_CLEAN' : `LOGS (${logs.length}):\n${[...new Set(logs.map(clean))].slice(0, 40).join('\n')}`)
console.log(failed ? 'WALK_FAILED' : 'WALK_OK')
await browser.close()
