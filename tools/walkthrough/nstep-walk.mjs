// End-to-end walkthrough of nstepAgent against the scripted local model.
//   node nstep-walk.mjs <outDir> [fromStep]
// Run nstep-up.sh first: the page URL (with its access token) is read from the server's log and is
// never printed. Screenshots go to <outDir>; the last line is WALK_OK or WALK_FAILED.
// The same steps in the window of a desktop shell, started by nstep-up-desktop.sh instead: the walkthrough
// runs with the NSTEP_WALK_HOME that shell was started with and takes the shell's ports from what the launcher
// wrote down (NSTEP_WALK_ATTACH and NSTEP_WALK_MAIN are then not given; given, they must be the same ones).
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DESKTOP_HOME, WALK_HOME, answerQuestionnaire, browserFrame, desktopFrame, desktopPorts } from './lib.mjs'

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
// The scripted model keeps one file per request it receives; a file names the model asked and carries the time the
// request arrived. A home reused from an earlier run holds that run's files under the same names, so a request of
// this run is told apart by that time, not by name.
const requests = join(frame.shell ? DESKTOP_HOME : WALK_HOME, 'requests')
const arrivals = () => readdirSync(requests)
  .filter(name => /^req-\d+\.json$/u.test(name))
  .map(name => ({ file: join(requests, name), at: statSync(join(requests, name)).mtimeMs }))
const lastArrival = () => Math.max(0, ...arrivals().map(item => item.at))
/**
 * Wait for the first request the scripted model receives after a given moment.
 * @param since - a moment in milliseconds, taken right before the page does what asks the model.
 * @returns the model that request named.
 */
async function requestAfter(since) {
  const deadline = Date.now() + 45000
  for (;;) {
    const first = arrivals().filter(item => item.at >= since).sort((left, right) => left.at - right.at)[0]
    if (first !== undefined) return JSON.parse(readFileSync(first.file, 'utf8')).model
    if (Date.now() > deadline) throw new Error('the scripted model received no request')
    await new Promise(wait => { setTimeout(wait, 100) })
  }
}
/** Wait until the scripted model has gone this long without receiving a request. */
async function requestsGoneQuiet(ms = 1500) {
  let quietSince = Date.now()
  while (Date.now() - quietSince < ms) {
    await new Promise(wait => { setTimeout(wait, 200) })
    if (lastArrival() >= quietSince) quietSince = Date.now()
  }
}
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
const today = () => page.locator('[data-learning-today]')
const recent = () => page.locator('[data-learning-recent]').first()
/** The note under the last turn of a step's conversation, in one of its states. */
const tail = (state) => page.locator(`[data-step-tail="${state}"]`).first()
/** The one card of the conversation that takes input right now. */
const openCard = () => page.locator('[data-nstep-card][data-open]').first()
/** The replies under the card that takes input now. */
const chips = () => openCard().getByRole('group', { name: '快捷回应', exact: true })
/** Start the recommended size of the step the Today page offers in its sizes: the middle card, the one primary action. */
const startRecommended = () => today().locator('article').nth(1).getByRole('button', { name: '从这一步开始', exact: true }).click()
/** The sizes the end of a step's conversation offers while the next step waits to be started. */
const sizesInTail = () => tail('waiting').locator('[data-rows]').getByRole('button')
/**
 * Wait until the end of a step's conversation offers the next step in its sizes, and count them. Call it as
 * the step before ends: the sizes arrive as a card that glows once, like the way to finish the step, and the
 * glow leaves once played.
 */
const sizedInTail = async () => {
  const rows = sizesInTail()
  await rows.first().waitFor({ timeout: 45000 })
  if ((await tail('waiting').getAttribute('data-glow')) === null) throw new Error('the sizes of the next step do not glow as they arrive')
  await settle(300)
  const count = await rows.count()
  if (count !== 3) throw new Error(`the conversation offers ${count} sizes of the next step, not three`)
  await rowsFillTheCard()
  return rows
}
/** Check that every size the conversation offers is a row as wide as the card that holds it. */
const rowsFillTheCard = async () => {
  const narrow = await sizesInTail().evaluateAll((nodes) => nodes.filter((node) => {
    const card = node.closest('[data-step-tail]')
    return card === null || node.getBoundingClientRect().width < card.getBoundingClientRect().width * 0.8
  }).length)
  if (narrow > 0) throw new Error(`${narrow} of the sizes are narrower than the card that holds them`)
}
/** What a learner decides elsewhere — at the end of a conversation, or on the Today page — and the status column never offers. */
const DECISIONS = ['完成这一步', '提前完成', '挑下一步', '去今天页细看', '先补这个', '不用，继续', '回主线', '重试', '对，开始学', '换个方向']
/** The decisions the status column offers, which should be none. */
const columnDecides = async () => {
  const names = (await column().getByRole('button').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim())
  return names.filter(name => DECISIONS.includes(name))
}
/**
 * Check that the sidebar's card says the step in hand and how far along it is: beside a conversation nothing
 * else on screen does, as the column keeps to the goal, the path, and the knowledge.
 * @param n - the step's number.
 * @param done - how many of its standards have evidence.
 * @param total - how many standards it has.
 * @param branch - whether the step lies on a branch, which the card's line ends by saying.
 */
const cardSaysTheStep = async (n, done, total, branch = false) => {
  const card = (await recent().innerText()).replace(/\s+/g, ' ')
  const wanted = [n === null ? null : `第 ${n} 步 ·`, `${done} / ${total} 条有证据`, branch ? ' · 支线' : null]
  const missing = wanted.filter(text => text !== null && !card.includes(text))
  if (missing.length > 0) throw new Error(`beside the conversation the sidebar's card does not say ${missing.join(' or ')}: ${card.slice(0, 160)}`)
}
/**
 * Check that the replies under the card that takes input now are laid out as a grid: two in a row, three in a
 * row, four as two rows of two, and more as rows of three; every reply as wide as the others in its row, each
 * row as wide as the card, and the text of each centered.
 * @param count - how many replies the card offers.
 */
const chipGrid = async (count) => {
  const group = chips()
  const shown = await group.getAttribute('data-count')
  if (shown !== String(count)) throw new Error(`the card offers ${shown} replies, not ${count}`)
  const grid = await group.locator('[data-chip]').evaluateAll((nodes) => {
    const rows = []
    for (const node of nodes) {
      const box = node.getBoundingClientRect()
      const row = rows.find(candidate => Math.abs(candidate.top - box.top) < 4)
      if (row === undefined) rows.push({ top: box.top, right: box.right, items: [{ width: box.width, center: getComputedStyle(node).textAlign }] })
      else {
        row.items.push({ width: box.width, center: getComputedStyle(node).textAlign })
        row.right = Math.max(row.right, box.right)
      }
    }
    const full = nodes[0].parentElement.getBoundingClientRect()
    return {
      full: Math.round(full.right * 10) / 10,
      rows: rows.sort((left, right) => left.top - right.top).map(row => ({
        widths: row.items.map(item => Math.round(item.width * 10) / 10), right: Math.round(row.right * 10) / 10, centered: row.items.every(item => item.center === 'center'),
      })),
    }
  })
  const perRow = count === 4 ? 2 : Math.min(3, count)
  const wanted = []
  for (let left = count; left > 0; left -= perRow) wanted.push(Math.min(left, perRow))
  const got = grid.rows.map(row => row.widths.length)
  if (got.join(',') !== wanted.join(',')) throw new Error(`${count} replies sit as rows of ${got.join(' and ')}, not ${wanted.join(' and ')}`)
  for (const [index, row] of grid.rows.entries()) {
    if (Math.max(...row.widths) - Math.min(...row.widths) > 1) throw new Error(`in row ${index + 1} of ${count} replies the widths differ: ${row.widths.join(', ')}`)
    if (count > 1 && Math.abs(row.right - grid.full) > 2) throw new Error(`row ${index + 1} of ${count} replies ends ${Math.round(grid.full - row.right)}px short of the card`)
    if (!row.centered) throw new Error(`row ${index + 1} of ${count} replies is not centered`)
  }
}
/** The one reply the page adds under an explanation, shown once however often the card lists it. */
const pageReply = async (name) => {
  const found = chips().getByRole('button', { name, exact: true })
  if ((await found.count()) !== 1) throw new Error(`the card offers "${name}" ${await found.count()} times, not once`)
  return found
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
  ['a reply on the goal dialogue card goes on to a proposal that waits at the end of the conversation', async () => {
    // The card's replies are buttons: one click is one turn of the learner's own.
    await openCard().getByRole('button', { name: '会一点 Python', exact: true }).click()
    await see('这是它对你目标的理解')
    await settle(800)
    // A change of the goal is confirmed where it was proposed; the column beside the conversation carries no part of it.
    if ((await columnDecides()).length > 0) throw new Error(`the status column carries the goal's proposal: ${(await columnDecides()).join(' / ')}`)
    await shot('12-goal-proposal')
  }],
  ['confirming the goal lands on the Today page with the first step decided', async () => {
    await page.getByRole('button', { name: '对，开始学', exact: true }).click()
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
    // The request that starts the step is the page's own: it reads as a row that says the product sent it, and opens
    // on the request itself, not as a bubble in the learner's words.
    const sent = page.getByRole('button', { name: /nstepAgent 自动发出的/ }).first()
    await sent.waitFor({ timeout: 15000 })
    await sent.click()
    await see('开始这一步。')
    // Opened, the row says first that the product sent these words: not the sentence dsh says of a notification.
    await see('这句话是 nstepAgent 自己发的，引出了这次回复。')
    if ((await page.getByText('这条通知触发了本轮回复。').count()) !== 0) {
      throw new Error('the row of a request the page sent calls the words a notification')
    }
    await settle(800)
    await shot('13d-step-started')
    // Five replies: the card's own three and the page's two, three on the first row and two on the second, each row as wide as the card.
    await chipGrid(5)
    await pageReply('讲深一点')
    await pageReply('讲核心机制')
    await shot('14a-explain-card')
    // An example comes as four replies, in two rows of two.
    await chips().getByRole('button', { name: '给个例子', exact: true }).click()
    await see('你每天上午十点都会回邮件')
    await settle(800)
    await chipGrid(4)
    await shot('14a2-example-card')
    // The page's own replies ask for more depth: one layer down, then the mechanism itself. The card the first
    // one gets lists a reply the page adds as well: the page shows it once.
    await chips().getByRole('button', { name: '讲深一点', exact: true }).click()
    await see('往深一层')
    await settle(800)
    await chipGrid(3)
    await shot('14a3-deeper-card')
    await chips().getByRole('button', { name: '讲核心机制', exact: true }).click()
    await see('机制本身是三步')
    await settle(800)
    await shot('14a4-mechanism-card')
    // A reply on the card is sent as the learner's own message; the next turn ends on a question.
    await chips().getByRole('button', { name: '继续', exact: true }).click()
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
    // With the last standard met, the way to finish the step arrives at the end of the conversation and glows once,
    // as it appears.
    await page.locator('[data-step-tail="ready"][data-glow]').waitFor({ timeout: 15000 })
    await shot('14g-ready-glow')
    await see('这两条你都能凭自己的话讲出来了')
    await settle(800)
    await shot('14-teaching')
    // Both standards have evidence: the card beside the conversation says so.
    await cardSaysTheStep(1, 2, 2)
  }],
  ['a code card runs the learner’s code on the page, and hands it in', async () => {
    // The card that ends a step offers no reply: the way on is the page's own. The learner asks for code in their own words.
    await send('写一段代码')
    await see('写一行 Python 代码')
    const card = openCard()
    // The code card is a CodeMirror editor: an editable region, not a textarea, so it is read by its text and written
    // by filling the editable content.
    const editor = card.locator('.cm-content')
    if ((await editor.innerText()).trim() !== 'print("第一步")') throw new Error('the code card does not open with its starter code')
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
    // The way to finish arrived with the last standard. The hand-in opens a new turn, and the card drawn again under
    // it does not glow a second time: nothing arrived.
    await settle(300)
    if (await page.locator('[data-step-tail="ready"][data-glow]').count()) throw new Error('the card glowed again under the new turn: nothing arrived')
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
    const ready = tail('ready')
    await ready.waitFor({ timeout: 15000 })
    // The glow played as it arrived (step 7 caught it) and is gone: it is the one way to finish the step.
    if ((await ready.getAttribute('data-glow')) !== null) throw new Error('the way to finish the step still glows long after it arrived')
    if ((await ready.getByRole('button', { name: '完成这一步', exact: true }).count()) !== 1) throw new Error('the conversation does not offer to complete the step at its end')
    // A decision is taken at the end of the conversation or on the Today page, never in the column beside it.
    if ((await columnDecides()).length > 0) throw new Error(`the status column decides as well: ${(await columnDecides()).join(' / ')}`)
    await shot('15-ready-to-finish')
    await ready.getByRole('button', { name: '完成这一步', exact: true }).click()
    // The card follows: the step is over and its next step is being decided, and for how long that can take.
    await tail('deciding').waitFor({ timeout: 15000 })
    await settle(500)
    await shot('15b-deciding')
    await sizedInTail()
    await shot('15-after-complete')
  }],
  ['the next step is offered in its sizes at the end of the conversation, and the size picked starts it', async () => {
    const card = tail('waiting')
    // The sizes arrived as a card that glows once, like the way to finish the step (step 9 caught it), and the
    // glow leaves once played.
    if ((await sizesInTail().count()) !== 3) throw new Error(`the conversation offers ${await sizesInTail().count()} sizes of the next step, not three`)
    await rowsFillTheCard()
    await shot('16-second-step-tail')
    await page.waitForFunction(() => !document.querySelector('[data-step-tail="waiting"][data-glow]'), undefined, { timeout: 5000 })
    await settle(300)
    await dark('16c-second-step-tail-dark')
    // The end of the conversation says the step is over, and offers the three sizes and one way across to the Today
    // page, where the step is read in full and another can be asked for: nowhere else to go.
    const names = (await card.getByRole('button').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim())
    if (names.length !== 4 || !names[3].includes('去今天页细看')) throw new Error(`the end of the conversation offers ${names.length} ways on: ${names.join(' | ').slice(0, 240)}`)
    // The column beside it only says that the first step is done.
    if ((await columnDecides()).length > 0) throw new Error(`the status column offers the next step as well: ${(await columnDecides()).join(' / ')}`)
    await column().getByRole('region', { name: '走过的路', exact: true }).getByText('已完成', { exact: true }).waitFor({ timeout: 10000 })
    // The largest size: the step keeps its number and takes that size's content, the one sentence only it has.
    const largest = card.getByRole('button', { name: /整段/ })
    const offered = await largest.innerText()
    if (!offered.includes('再多走一步')) throw new Error(`the largest size does not carry the one sentence only it has: ${offered.slice(0, 200)}`)
    await largest.click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    await column().getByText('当前', { exact: true }).waitFor({ timeout: 30000 })
    const started = await column().innerText()
    if (started.includes('再多走一步')) throw new Error(`the column still says what the step on hand is for: ${started.slice(0, 200)}`)
    // The size picked keeps the step's number, and says how far along it is: the card beside the conversation does.
    await cardSaysTheStep(2, 0, 2)
    await settle(900)
    await shot('16b-second-step-large')
  }],
  ['a command that reads outside the working directory asks the learner first, and runs only once allowed', async () => {
    // This step's conversation has the shell. The scripted tutor runs a command only when the learner names a file
    // to read; the file is outside every learning conversation's working directory.
    const file = join(tmpdir(), 'nstep-walk-probe', 'hello.txt')
    mkdirSync(join(tmpdir(), 'nstep-walk-probe'), { recursive: true })
    writeFileSync(file, 'nstep-walk-probe-7391\n')
    const words = () => page.locator('[data-slot="main"]').first().innerText()
    const card = () => page.locator('[data-approval-key]').last()
    await send(`帮我读一下 ${file} 里写了什么。`)
    await card().waitFor({ timeout: 30000 })
    await settle(500)
    // The card is dsh's own: it says a command waits for the learner, and shows which.
    const shown = (await card().innerText()).replace(/\s+/g, ' ')
    for (const text of ['等待审批', `cat ${file}`]) {
      if (!shown.includes(text)) throw new Error(`the approval card does not say "${text}": ${shown.slice(0, 240)}`)
    }
    // While the card waits, the line under the Turn says so in place of the Turn's time.
    const line = page.locator('[data-chat-running]').last()
    const waitingLine = (await line.locator(':scope > :last-child').innerText()).trim()
    if ((await line.getAttribute('data-waiting')) === null || waitingLine !== '等你点一下允许') {
      throw new Error(`the line under the Turn does not say the approval is waited for: "${waitingLine}"`)
    }
    await shot('16e-approval-card')
    // Refused: the command does not run, and what the file holds never reaches the conversation.
    await card().getByRole('button', { name: '拒绝', exact: true }).click()
    await see('读文件的结果')
    await settle(800)
    if ((await page.locator('[data-chat-running][data-waiting]').count()) !== 0) {
      throw new Error('the line under the Turn still says the approval is waited for after it was refused')
    }
    if ((await words()).includes('nstep-walk-probe-7391')) throw new Error('the refused command ran: the file was read into the conversation')
    await shot('16f-approval-refused')
    // Asked again and allowed once: it runs, and the tutor shows what it answered.
    await send(`那请你读一下 ${file}。`)
    await card().waitFor({ timeout: 30000 })
    await settle(300)
    await card().getByRole('button', { name: '允许一次', exact: true }).click()
    await page.waitForFunction(
      () => document.querySelector('[data-slot="main"]')?.textContent?.includes('nstep-walk-probe-7391') ?? false, undefined, { timeout: 30000 })
    await settle(800)
    if ((await page.locator('[data-chat-running][data-waiting]').count()) !== 0) {
      throw new Error('the line under the Turn still says the approval is waited for after it was allowed')
    }
    await shot('16g-approval-allowed')
    // The file tool is asked the same way: a real model had read the file with it, past the gate that watched the
    // shell alone. The card says of the operation what it says of a command, and the path as the tool was given it.
    const read = `用文件工具看一下 ${file} 里写了什么。`
    await send(read)
    await card().waitFor({ timeout: 30000 })
    await settle(500)
    const said = (await card().innerText()).replace(/\s+/g, ' ')
    for (const text of ['等待审批', `这个操作要读取工作目录以外的 ${tmpdir()}`]) {
      if (!said.includes(text)) throw new Error(`the approval card does not say "${text}": ${said.slice(0, 240)}`)
    }
    await shot('16h-approval-file-tool')
    await card().getByRole('button', { name: '拒绝', exact: true }).click()
    await see('读文件的结果')
    await settle(800)
    // The file's words are in the conversation since the command was allowed: what the tool answered is what tells.
    const answered = await page.locator('[data-nstep-card="explain"]').last().innerText()
    if (answered.includes('nstep-walk-probe-7391') || !answered.includes('rejected')) {
      throw new Error(`the refused file tool ran, or said nothing of the refusal: ${answered.replace(/\s+/g, ' ').slice(0, 240)}`)
    }
    await shot('16i-approval-file-tool-refused')
  }],
  ['finishing ahead of the evidence starts a verification', async () => {
    await learnThrough()
    // A standard still has no evidence: the conversation offers to finish the step ahead of it, as the lesser
    // action, and nothing else on screen offers a way to finish.
    const early = tail('early')
    await early.waitFor({ timeout: 15000 })
    const ahead = early.getByRole('button')
    const ways = await ahead.count()
    if (ways !== 1 || (await ahead.innerText()).trim() !== '提前完成') {
      throw new Error(`the conversation offers ${ways} ways to finish the step ahead of its evidence, not one`)
    }
    if ((await columnDecides()).length > 0) throw new Error(`the status column offers a way to finish the step as well: ${(await columnDecides()).join(' / ')}`)
    await shot('16d-finish-ahead')
    await ahead.click()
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
    // The sizes are read in full, and another step asked for, on the Today page: the end of the conversation
    // gives the way across.
    await sizesInTail().first().waitFor({ timeout: 45000 })
    await tail('waiting').getByRole('button', { name: '去今天页细看', exact: true }).click()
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
  ['the Goal page says what the step that waits is, and what it asks', async () => {
    await page.locator('nav').getByRole('button', { name: '目标' }).click()
    await see('目标的变更')
    // The step in its own card: its standards, each with its evidence. The column beside it keeps to three lines.
    await page.getByRole('heading', { level: 2, name: '这一步', exact: true }).waitFor({ timeout: 10000 })
    await settle(600)
    await shot('20-goal')
    const decided = await columnDecides()
    if (decided.length > 0) throw new Error(`the status column decides on the Goal page: ${decided.join(' / ')}`)
  }],
  ['a reported gap waits for a decision on the Today page', async () => {
    await page.locator('nav').getByRole('button', { name: '今天' }).click()
    await sizedOnToday()
    await see('换一步：速览')
    await startRecommended()
    await learnThrough()
    await send('我对循环我不懂。')
    await requestsGoneQuiet()
    await settle(800)
    // The conversation goes on as it was: whether to fill the gap is decided on the Today page, and nothing
    // beside the conversation asks. The card in the sidebar says that something waits there, and is the way there.
    for (const name of ['先补这个', '不用，继续']) {
      if ((await page.getByRole('button', { name, exact: true }).count()) > 0) throw new Error(`"${name}" is offered beside the conversation`)
    }
    const waiting = page.locator('[data-learning-recent]').getByRole('button', { name: '今天页有你待定的事', exact: true })
    await waiting.waitFor({ timeout: 15000 })
    await shot('21a-gap-in-conversation')
    await waiting.click()
    await today().getByText('发现一个前置缺口', { exact: true }).waitFor({ timeout: 15000 })
    await settle(600)
    await shot('21-gap')
  }],
  ['accepting the gap starts a branch', async () => {
    await today().getByRole('button', { name: '先补这个', exact: true }).click()
    await sizedOnToday()
    await see('用 for 循环遍历一周的工作记录')
    await settle(600)
    await shot('22-branch-decided')
  }],
  ['the branch step is offered on the Today page with the way back to the mainline, and runs in its conversation', async () => {
    await see('支线')
    // A step in a branch can be left before it starts: the way back to the mainline is on the Today page, under the sizes.
    const leave = today().getByRole('button', { name: '回主线', exact: true })
    if ((await leave.count()) !== 1) throw new Error(`the Today page offers ${await leave.count()} ways back to the mainline, not one`)
    await settle(400)
    await shot('23-branch-today')
    await startRecommended()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    // Beside the conversation of a branch's step the card says the step is on a branch, and how far along it is.
    await cardSaysTheStep(null, 0, 2, true)
    // The gap is answered: the card no longer says that something waits on the Today page.
    if ((await page.locator('[data-waiting-today]').count()) > 0) throw new Error('the card still says a decision waits on the Today page')
    await settle(900)
    await shot('24-branch-teaching')
    // What the branch fills, and when it ends, is on the Goal page.
    await page.locator('nav').getByRole('button', { name: '目标' }).click()
    await see('补到这个程度就回主线')
    await see('要补：')
    await settle(600)
    await shot('24c-goal-in-branch')
    // The conversation of the step the branch set aside says what became of it, and the way on.
    await recent().locator('li button').filter({ hasText: '搁置' }).first().click()
    await tail('set-aside').waitFor({ timeout: 15000 })
    await settle(600)
    await shot('24b-set-aside')
    // The way on leads to the Today page: from there back into the branch's conversation, or out of the branch.
    await tail('set-aside').getByRole('button', { name: '看下一步', exact: true }).click()
    await today().getByRole('button', { name: '回主线', exact: true }).waitFor({ timeout: 30000 })
    await settle(400)
    await shot('24d-today-in-branch')
    await today().getByRole('button', { name: '继续', exact: true }).click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
  }],
  ['returning to the mainline asks first', async () => {
    await page.locator('nav').getByRole('button', { name: '今天' }).click()
    await today().getByRole('button', { name: '回主线', exact: true }).click()
    await see('回到主线？')
    await settle(400)
    await shot('25-return-confirm')
    await page.getByRole('dialog').getByRole('button', { name: '回主线', exact: true }).click()
    // The step the branch interrupted is back as the next one, in the size it was started at.
    await today().getByRole('button', { name: '开始', exact: true }).waitFor({ timeout: 30000 })
    // The branch step reads as skipped in the column's path, and its conversation opens from there.
    const path = column().getByRole('region', { name: '走过的路', exact: true })
    await path.getByText('跳过', { exact: true }).first().waitFor({ timeout: 15000 })
    await settle(600)
    await shot('26-returned')
    // The branch's step ended with the branch, and its conversation says so.
    await path.getByRole('button', { name: /练习：用 for 循环遍历一周的工作记录/ }).click()
    await tail('branch-ended').waitFor({ timeout: 15000 })
    await settle(600)
    await shot('26b-branch-ended')
  }],
  ['starting the returned step resumes its conversation', async () => {
    // The step the branch interrupted is back as the next one, in the size it was started at, and keeps its
    // conversation: one that was started is not offered in other sizes.
    await page.locator('nav').getByRole('button', { name: '今天' }).click()
    const returned = today()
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
  ['the learning model is chosen on the Models page, and the conversation already open answers under it', async () => {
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
    // The conversation behind Settings stays open: what the learner says in it next reaches the model just chosen.
    await page.keyboard.press('Escape')
    const askedAt = Date.now()
    await send('继续')
    const answering = await requestAfter(askedAt)
    if (answering !== 'nstep-mock-model-lite') throw new Error(`the conversation already open was answered by "${answering}" after the model was changed`)
    // The turn ends before the walkthrough goes on to other pages.
    await requestsGoneQuiet()
    await settle(800)
    await shot('29d-open-conversation-on-the-chosen-model')
    // The walkthrough's script answers under either name; put the first one back.
    await click('设置')
    await page.locator('[role="dialog"] nav').getByRole('button', { name: '模型' }).click()
    await picker.waitFor({ timeout: 15000 })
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
  ['recent learning: under 管理 the conversations picked are deleted, and the steps stay', async () => {
    await frame.resize(1440, 900)
    await settle(900)
    // A column opened over the conversation at the narrow width is beside it again; where it stayed open, close it.
    const close = column().getByRole('button', { name: '关闭学习状态', exact: true })
    if ((await close.count()) > 0) await close.click()
    const opened = await openSidebar()
    const list = recent()
    const rows = list.locator('li')
    const before = await rows.count()
    if (before < 3) throw new Error(`recent learning lists ${before} conversations: too few to delete two and keep one`)
    // The conversation in the middle stays — the list is newest first — and the contrast measure that follows
    // opens the first row: the same conversation it measured before this step deleted any.
    const kept = (await rows.nth(1).locator('button span').first().innerText()).trim()
    await settle(600)
    await shot('40-recent')
    // Under 管理 each conversation is picked with a box. Nothing is picked at first, so nothing can be deleted.
    await list.getByRole('button', { name: '管理', exact: true }).click()
    const boxes = list.getByRole('checkbox')
    await boxes.first().waitFor({ timeout: 5000 })
    if ((await boxes.count()) !== before) throw new Error(`under 管理 the list offers ${await boxes.count()} boxes for ${before} conversations`)
    if (!(await list.getByRole('button', { name: '删除所选', exact: true }).isDisabled())) throw new Error('conversations can be deleted before one is picked')
    // The newest and the oldest are picked; the oldest is unpicked and picked again, as a learner who hesitates does.
    const gone = []
    for (const index of [0, before - 1]) {
      const box = boxes.nth(index)
      await box.check()
      if (index === before - 1) {
        await box.uncheck()
        if (await box.isChecked()) throw new Error('a picked conversation cannot be unpicked')
      }
      await box.check()
      gone.push(await box.evaluate(node => node.labels?.[0]?.textContent ?? ''))
    }
    await settle(400)
    await shot('41-recent-manage')
    // Deleting is asked for once more before anything goes.
    await list.getByRole('button', { name: '删除所选', exact: true }).click()
    await page.getByRole('dialog').getByText('删除所选的对话？', { exact: true }).waitFor({ timeout: 5000 })
    await settle(400)
    await shot('42-recent-confirm')
    await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click()
    // The list leaves 管理 with the two conversations gone and the oldest kept.
    await list.getByRole('button', { name: '管理', exact: true }).waitFor({ timeout: 15000 })
    const after = await rows.count()
    if (after !== before - 2) throw new Error(`after deleting two conversations the list has ${after} rows, not ${before - 2}`)
    if ((await list.locator('li button').filter({ hasText: kept }).count()) !== 1) throw new Error(`the conversation that was not picked is gone: "${kept}"`)
    await settle(600)
    await shot('43-recent-after')
    // The steps themselves stay in the column's path, each row opening nothing now that its conversation is gone.
    const path = column().getByRole('region', { name: '走过的路', exact: true })
    for (const title of gone) {
      if (title === '') throw new Error('a picked box names no conversation')
      const row = path.getByText(title, { exact: true })
      if ((await row.count()) !== 1) throw new Error(`the step "${title}" left the path with its conversation`)
      if (await row.evaluate(node => node.closest('li')?.hasAttribute('data-open') ?? true)) throw new Error(`the step "${title}" still opens a conversation`)
    }
    if ((await path.locator('li[data-open]').filter({ hasText: kept }).count()) !== 1) throw new Error('the step whose conversation was kept no longer opens it')
    await closeSidebar(opened)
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
