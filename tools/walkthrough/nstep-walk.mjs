// End-to-end walkthrough of nstepAgent against the scripted local model.
//   node nstep-walk.mjs <outDir> [fromStep]
// Run nstep-up.sh first: the page URL (with its access token) is read from the server's log and is
// never printed. Screenshots go to <outDir>; the last line is WALK_OK or WALK_FAILED.
// The same steps in the window of a desktop shell, started by nstep-up-desktop.sh instead: the walkthrough
// runs with the NSTEP_WALK_HOME that shell was started with and takes the shell's ports from what the launcher
// wrote down (NSTEP_WALK_ATTACH and NSTEP_WALK_MAIN are then not given; given, they must be the same ones).
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { answerQuestionnaire, browserFrame, desktopFrame, desktopPorts } from './lib.mjs'

const [, , outArg = 'walk-shots', fromArg = '0'] = process.argv
// Absolute: a desktop shell writes a download from its own working directory, not this one's.
const outDir = resolve(outArg)
mkdirSync(outDir, { recursive: true })
const fromStep = Number(fromArg)
let frame
try {
  // A desktop shell of this walkthrough that is up takes the place of a browser, on the ports its launcher
  // wrote down. Without one, ports given by hand name a desktop shell.
  const shell = desktopPorts()
  const attach = process.env.NSTEP_WALK_ATTACH
  const main = process.env.NSTEP_WALK_MAIN
  if (shell === undefined && attach !== undefined && main === undefined) throw new Error('NSTEP_WALK_MAIN is the port of the desktop shell\'s main-process inspector')
  frame = shell !== undefined
    ? await desktopFrame(shell.attach, shell.main, outDir)
    : attach === undefined ? await browserFrame() : await desktopFrame(attach, main, outDir)
} catch (error) {
  console.log(`WALK_FAILED: ${String(error?.message ?? error).split('\n')[0]}`)
  process.exit(1)
}
const { page } = frame
const logs = []
// In a desktop shell the page loaded before this script could listen; its console is in the shell's log instead.
if (!frame.shell) {
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') logs.push(`[console.${message.type()}] ${message.text()}`)
  })
}
page.on('pageerror', (error) => { logs.push(`[pageerror] ${error.message}`) })
page.on('requestfailed', (request) => {
  logs.push(`[requestfailed] ${request.method()} ${new URL(request.url()).pathname} ${request.failure()?.errorText}`)
})

const shot = (name) => page.screenshot({ path: `${outDir}/${name}.png` })
/**
 * Wait until a text is in sight. When it is on the page but never comes into sight, say where it sits hidden:
 * that is a surface that shows what another surface owns.
 */
const see = async (text, timeout = Number(process.env.WALK_SEE ?? 45000)) => {
  const found = page.getByText(text, { exact: false })
  await found.first().waitFor({ timeout }).catch(async (error) => {
    const hidden = await found.evaluateAll((nodes) => nodes.slice(0, 4).map((node) => {
      const holders = []
      for (let holder = node; holder !== null && holders.length < 6; holder = holder.parentElement) {
        const marks = ['data-learning-today', 'data-learning-column', 'data-learning-recent', 'data-slot', 'hidden', 'aria-hidden', 'data-nstep-card']
          .map(mark => (holder.hasAttribute(mark) ? `[${mark}${holder.getAttribute(mark) === '' ? '' : `=${holder.getAttribute(mark)}`}]` : '')).join('')
        holders.push(`${holder.tagName.toLowerCase()}${marks}`)
      }
      return `${Math.round(node.getBoundingClientRect().height)}px tall, in ${holders.join(' < ')}`
    }))
    console.log(`     "${text}" is on the page ${hidden.length === 0 ? 'nowhere' : `but out of sight: ${hidden.join(' | ')}`}`)
    console.log(`     the column shows: ${(await column().innerText().catch(() => '(no column)')).replace(/\s+/g, ' ').slice(0, 400)}`)
    throw error
  })
}
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const button = (name) => page.getByRole('button', { name, exact: true }).first()
/**
 * The toggle of the sidebar that a pointer reaches. A sidebar that a narrow width hides keeps its own toggle,
 * off the frame and under the one the page shows in its place.
 * @param name - accessible name of the toggle.
 * @returns that one button, or a locator that matches nothing.
 */
const sidebarToggle = async (name) => {
  const toggles = page.getByRole('button', { name, exact: true }).filter({ visible: true })
  const reached = await toggles.evaluateAll((buttons) => buttons.findIndex((button) => {
    const box = button.getBoundingClientRect()
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return hit !== null && button.contains(hit)
  }))
  return reached === -1 ? page.getByRole('button', { name: 'no such toggle', exact: true }) : toggles.nth(reached)
}
/**
 * Open the sidebar where a narrow width hides it; where it is in view, or shows its rail, there is nothing to
 * open.
 * @returns whether it was opened.
 */
const openSidebar = async () => {
  const opener = await sidebarToggle('打开侧边栏')
  if (!(await opener.count())) return false
  await opener.click()
  return true
}
/**
 * Close a sidebar that `openSidebar()` opened, where it stays open until it is closed.
 * @param opened - what `openSidebar()` answered.
 */
const closeSidebar = async (opened) => {
  if (!opened) return
  const closer = await sidebarToggle('收起侧边栏')
  if (await closer.count()) await closer.click()
}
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
/** Start the recommended size of the step the Today page offers in its sizes: the middle card, the one primary action. */
const startRecommended = () => page.locator('[data-learning-today] article').nth(1).getByRole('button', { name: '从这一步开始', exact: true }).click()
/** Wait until the status column offers the next step in its sizes, and count them. */
const sizedInColumn = async () => {
  const rows = column().getByRole('region', { name: '下一步', exact: true }).getByRole('button')
  await rows.first().waitFor({ timeout: 45000 })
  await settle(500)
  const count = await rows.count()
  if (count !== 3) throw new Error(`the column offers ${count} sizes of the next step, not three`)
}
/** The sidebar's card keeps to the goal: beside the conversation the status column has the step and how far along it is. */
const cardKeepsToGoal = async () => {
  const card = (await page.locator('[data-learning-recent]').first().innerText()).replace(/\s+/g, ' ')
  if (/条有证据|第 \d+ 步 ·/.test(card)) throw new Error(`the sidebar's card says again what the column beside the conversation says: ${card.slice(0, 160)}`)
}
/** Wait until the Today page itself shows a text, whatever else on screen may say it already. */
const todaySees = (text) => page.locator('[data-learning-today]').getByText(text, { exact: false }).first().waitFor({ timeout: 45000 })
/** Wait until the Today page offers the next step in its sizes, and count them. */
const sizedOnToday = async () => {
  const cards = page.locator('[data-learning-today] article')
  await cards.first().waitFor({ timeout: 45000 })
  await settle(500)
  const count = await cards.count()
  if (count !== 3) throw new Error(`the Today page offers ${count} sizes of the next step, not three`)
  if (await page.locator('[data-learning-today] article[data-recommended]').count() !== 1) throw new Error('more than one size is marked as recommended')
}
/** Wait until a card of the conversation took the learner's answer, and was judged as given. */
const judged = (correct) => page.locator(`[data-nstep-card] [data-correct="${correct}"]`).last().waitFor({ timeout: 45000 })
/** Take one screenshot as a system set to dark paints the page, then let a system set to light paint it again. */
const dark = async (name) => {
  await frame.paint('dark')
  await settle(600)
  await shot(name)
  await frame.paint('light')
  await settle(300)
}
/**
 * Work through the cards of a tutoring conversation the way the scripted model lays them out: read, ask
 * for the exercise, pick the right option, until every standard of the step has evidence.
 */
const learnThrough = async () => {
  for (let round = 0; round < 16; round += 1) {
    if (await page.getByText('这就是这一步学到的').count()) return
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

try {
  await frame.open()
  await page.waitForSelector('[data-slot]', { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(1500)
} catch (error) {
  console.log(`WALK_FAILED: ${String(error?.message ?? error).split('\n')[0]}`)
  await frame.finish()
  process.exit(1)
}

const steps = [
  ['onboarding', async () => {
    // A fresh installation asks its five questions first, each answered by picking one card; the last pick submits.
    await see('共 5 步')
    await settle(600)
    await shot('10a-questionnaire')
    await answerQuestionnaire(page)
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
  ['confirming the goal lands on the Today page with the first step decided', async () => {
    await column().getByRole('button', { name: '对，开始学' }).click()
    await sizedOnToday()
    await see('弄懂 AI 助手的基本循环')
    await settle(700)
    await shot('13-first-step-today')
  }],
  ['the Today page offers the step in its three sizes, and the recommended one starts it', async () => {
    // A step that waits is not a step walked: the column lists the path only once a step was started.
    if (await column().getByText('走过的路', { exact: true }).count()) throw new Error('the column lists a path before any step was started')
    // Smallest first; each size says its title, its one sentence, and how long and hard it is.
    await see('下一步怎么走，挑一种步子')
    await see('感知、记忆、行动各做什么')
    await see('今天时间零碎')
    await settle(700)
    await shot('13b-first-step-today')
    // The same choice as a system set to dark paints it.
    await dark('13c-first-step-today-dark')
    await startRecommended()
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
    await see('这两条你都能凭自己的话讲出来了')
    await settle(800)
    await shot('14-teaching')
    await cardKeepsToGoal()
  }],
  ['a code card runs the learner’s code on the page, and hands it in', async () => {
    // The card that ends a step offers no reply: the way on is the page's own. The learner asks for code in their own words.
    await send('写一段代码')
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
    // The scripted tutor records the code as evidence, as it does a right answer. With the last standard met, the way to
    // finish the step arrives at the end of the conversation and glows once, as it appears.
    await page.locator('[data-step-tail="ready"][data-glow]').waitFor({ timeout: 15000 })
    await shot('14g-ready-glow')
    // The tutor ends on its last card.
    await settle(1500)
    await shot('14h-code-handed-in')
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
    // Every standard has evidence: the conversation ends with the way to finish the step, where its last card says so.
    const tail = page.locator('[data-step-tail="ready"]')
    await tail.waitFor({ timeout: 15000 })
    // The glow played as it arrived (step 7 caught it) and is gone: it is the one way to finish the step, and the column offers no other.
    if ((await tail.getAttribute('data-glow')) !== null) throw new Error('the way to finish the step still glows long after it arrived')
    if ((await tail.getByRole('button', { name: '完成这一步', exact: true }).count()) !== 1) throw new Error('the conversation does not offer to complete the step at its end')
    if (await column().getByRole('button', { name: '完成这一步', exact: true }).count()) throw new Error('the column offers to complete the step as well as the conversation')
    await shot('15-ready-to-finish')
    await tail.getByRole('button', { name: '完成这一步', exact: true }).click()
    await see('写一个记录工作时段的小脚本')
    await settle(700)
    await shot('15-after-complete')
  }],
  ['the next step is offered in its sizes right where the learner sits, and the size picked starts it', async () => {
    await sizedInColumn()
    // The end of the conversation says the step is over, and offers the way across to the sizes on show in the
    // column: one outlined control, and nowhere else to go.
    const waiting = page.locator('[data-step-tail="waiting"]')
    await waiting.waitFor({ timeout: 15000 })
    const across = waiting.getByRole('button')
    if ((await across.count()) !== 1 || (await across.innerText()).trim() !== '挑下一步') {
      throw new Error(`the end of the conversation offers ${await across.count()} ways on: ${(await waiting.innerText()).slice(0, 120)}`)
    }
    await settle(500)
    await shot('16-second-step-column')
    await dark('16c-second-step-column-dark')
    // It draws the eye to the sizes: the column glows as it does when they land in it, and the glow leaves once played.
    await across.click()
    await column().locator('[data-flash]').waitFor({ timeout: 5000 })
    await shot('16e-across-glow')
    // The keyboard follows as well as the eye: the focus is on the first of the sizes.
    const focused = await page.evaluate(() => document.activeElement?.matches('[data-rows] button') ?? false)
    if (!focused) throw new Error('the keyboard focus did not follow the learner across to the sizes of the next step')
    await settle(1300)
    if (await column().locator('[data-flash]').count()) throw new Error('the column still glows long after the learner was sent across')
    // The largest size: the step keeps its number and takes that size's content, the one sentence only it has.
    const largest = column().getByRole('region', { name: '下一步', exact: true }).getByRole('button', { name: /整段/ })
    const offered = await largest.innerText()
    if (!offered.includes('再多走一步')) throw new Error(`the largest size does not carry the one sentence only it has: ${offered.slice(0, 200)}`)
    await largest.click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    await column().getByText('进行中', { exact: true }).waitFor({ timeout: 30000 })
    const started = await column().innerText()
    if (!started.includes('第 2 步')) throw new Error(`the size picked did not keep the step's number: ${started.slice(0, 200)}`)
    // The column keeps a step on hand to where it stands: what it is for is the conversation's to say now.
    if (started.includes('再多走一步')) throw new Error(`the column still says what the step on hand is for: ${started.slice(0, 200)}`)
    await settle(900)
    await shot('16b-second-step-large')
  }],
  ['finishing ahead of the evidence starts a verification', async () => {
    await learnThrough()
    // A standard still has no evidence: the conversation offers nothing, and the column offers to finish ahead of it,
    // where the way to finish used to be pinned under everything that scrolls.
    if (await page.locator('[data-step-tail]').count()) throw new Error('the conversation offers a way to finish a step a standard of which is uncovered')
    const early = column().getByRole('button', { name: '提前完成', exact: true })
    if (await early.count() !== 1) throw new Error(`the column offers ${await early.count()} ways to finish the step ahead of its evidence, not one`)
    if (await column().getByRole('button', { name: '完成这一步', exact: true }).count()) throw new Error('the column still offers to complete the step')
    await shot('16d-finish-ahead')
    await early.click()
    await see('先验证一下')
    await settle(800)
    await shot('17-verifying')
  }],
  ['answering the verification on its card completes the step', async () => {
    await openCard().getByRole('textbox').fill('脚本能记录，也能按天汇总。')
    await openCard().getByRole('button', { name: '提交', exact: true }).click()
    // The card has no answer of its own to compare with, so it only says the answer was submitted.
    await see('已提交')
    await settle(700)
    await shot('18a-fill-answered')
    await see('下一步已经定好')
    await settle(700)
    await shot('18-verified')
  }],
  ['asking for another step redecides, and so does declining a proposed pause', async () => {
    await column().getByRole('button', { name: '去今天页细看' }).click()
    await sizedOnToday()
    await see('读一篇')
    await click('都不合适？换一步')
    await page.locator('[data-learning-today] textarea').fill('这部分我已经会了')
    await click('重新定')
    // The cards on show are the ones declined until the next step is decided again: wait for the text that replaces them.
    await todaySees('换一步：速览')
    await sizedOnToday()
    await see('换一步：速览')
    await settle(600)
    await shot('19-adjusted')
    // A learner who says the week is busy is offered a pause instead of a step.
    await click('都不合适？换一步')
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
    await sizedOnToday()
    await see('换一步：速览')
    await startRecommended()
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
    await sizedInColumn()
    await column().getByRole('button', { name: '去今天页细看' }).click()
    await sizedOnToday()
    await see('支线')
    await settle(400)
    await shot('23-branch-today')
    await startRecommended()
    await see('补到这个程度就回主线')
    await settle(900)
    await shot('24-branch-teaching')
    // The conversation of the step the branch set aside says what became of it, and the way on.
    await page.locator('[data-learning-recent] li button').filter({ hasText: '搁置' }).first().click()
    await page.locator('[data-step-tail="set-aside"]').waitFor({ timeout: 15000 })
    await settle(600)
    await shot('24b-set-aside')
    // The way on leads to the Today page, and from there back into the branch's conversation.
    await page.locator('[data-step-tail="set-aside"]').getByRole('button', { name: '看下一步', exact: true }).click()
    await page.locator('[data-learning-today]').getByRole('button', { name: '继续', exact: true }).click()
    await column().getByRole('button', { name: '回主线', exact: true }).waitFor({ timeout: 30000 })
    await settle(600)
  }],
  ['returning to the mainline asks first', async () => {
    await column().getByRole('button', { name: '回主线' }).click()
    await see('回到主线？')
    await settle(400)
    await shot('25-return-confirm')
    await page.getByRole('dialog').getByRole('button', { name: '回主线' }).click()
    // The branch step reads as skipped and the step it interrupted is back as the next one, in the size it was started at.
    await column().getByRole('button', { name: '回到今天', exact: true }).waitFor({ timeout: 30000 })
    await see('跳过')
    // The branch's step ended with the branch, and the column names the step that is back.
    await page.locator('[data-step-tail="branch-ended"]').waitFor({ timeout: 15000 })
    await column().getByRole('heading', { level: 3, name: '换一步：速览 Agent 循环的一页总结', exact: true }).waitFor({ timeout: 15000 })
    await settle(600)
    await shot('26-returned')
  }],
  ['starting the returned step resumes its conversation', async () => {
    // The step the branch interrupted is back as the next one, in the size it was started at, and keeps its
    // conversation: one that was started is not offered in other sizes.
    if (await column().getByRole('region', { name: '下一步', exact: true }).count()) throw new Error('a step that was started is offered in other sizes')
    await column().getByRole('button', { name: '回到今天', exact: true }).click()
    const returned = page.locator('[data-learning-today]')
    await returned.getByRole('button', { name: '开始', exact: true }).waitFor({ timeout: 45000 })
    if ((await returned.locator('article').count()) !== 0) throw new Error('a step that was started is offered in several sizes')
    await see('换一步：速览')
    await settle(700)
    await shot('26a-returned-today')
    await returned.getByRole('button', { name: '开始', exact: true }).click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    // The conversation picks up where it stood: on the card that ended it.
    await see('这就是这一步学到的')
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
  ['export saves a backup', async () => {
    // A browser starts a download; a desktop shell writes the file without asking where.
    const saved = await frame.saved(() => click('导出备份'))
    if (saved.state !== undefined && saved.state !== 'completed') throw new Error(`the desktop shell's download ended as ${saved.state}`)
    if (!/^nstep-learning-\d{8}-\d{6}\.json$/.test(saved.name)) throw new Error(`the backup is offered as "${saved.name}"`)
    console.log(`     saved: ${saved.name}`)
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
  [`narrow frame: Today at ${frame.narrow.join(' and ')}`, async () => {
    await page.keyboard.press('Escape')
    // To the Today page through the sidebar, open where a width before this one hid it.
    const opened = await openSidebar()
    await page.locator('nav').getByRole('button', { name: '今天' }).click()
    await closeSidebar(opened)
    await frame.resize(frame.narrow[0], 900)
    await settle(800)
    if (await column().count()) throw new Error('the status column docks at 768 and squeezes Today')
    await shot('30-today-768')
    await frame.resize(frame.narrow[1], 760)
    await settle(800)
    await shot(`31-today-${frame.narrow[1]}`)
  }],
  ['narrow frame: the status column covers a conversation on request', async () => {
    // Where a narrow width hides the sidebar — every width below 768, and on the Mac desktop every width below
    // 1024, which has no icon rail — open it first, then pick the third conversation.
    await openSidebar()
    await page.locator('[data-learning-recent] li button').nth(2).click()
    await settle(1200)
    await shot(`32-conversation-${frame.narrow[1]}`)
    await page.getByRole('button', { name: '学习状态', exact: true }).first().click()
    await column().waitFor({ timeout: 10000 })
    await settle(500)
    await shot(`33-overlay-${frame.narrow[1]}`)
    // A column opened at the narrowest width stays open when the frame grows to 768: 768 is still too narrow to dock.
    await frame.resize(frame.narrow[0], 900)
    await settle(900)
    await shot('34-overlay-768')
    await column().getByRole('button', { name: '关闭学习状态' }).click()
    await column().waitFor({ state: 'detached', timeout: 10000 })
    const reopened = await openSidebar()
    await page.locator('[data-learning-recent] li button').nth(2).click()
    await settle(1200)
    await closeSidebar(reopened)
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
logs.push(...frame.consoleLines())
console.log(logs.length === 0 ? 'CONSOLE_CLEAN' : `LOGS (${logs.length}):\n${[...new Set(logs.map(clean))].slice(0, 40).join('\n')}`)
console.log(failed ? 'WALK_FAILED' : 'WALK_OK')
await frame.finish()
