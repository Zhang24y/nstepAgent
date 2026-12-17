// Real-model scenario run of nstepAgent: the product as shipped, through a goal the scenario names.
//   node nstep-scenario.mjs <scenario.json> <outDir>
// Run "nstep-up.sh --real" first, or any instance whose home `NSTEP_SCENARIO_HOME` names (it costs model
// calls). The run types the scenario's goal on the Today page, answers the goal dialogue until the
// understanding is proposed, confirms it, and walks as many steps in sizes as the scenario names: each is
// offered in its sizes, one is started, its cards are worked until the standards have evidence, the step
// is completed (through a verification when one starts), and the next step is waited for. The learner is
// a model that plays the person the scenario describes (learner.mjs): it answers the goal dialogue and
// each card as that person would, and falls back to the scenario's prepared sentences when no route
// answers. A question the decision asks first comes in one size; the run walks it too, and it does not
// count. Along the way the run audits what the page shows: a Markdown mark, an ordinal, an escaped
// character, or an `undefined` that reached the page is reported, and so is every console error. An
// approval the agent asks for is refused: the learner of the run allows nothing that reaches outside
// the working directory, and the report says what each asked for.
// Screenshots, `report.json`, and the findings go to <outDir>; the last line is SCENARIO_OK,
// SCENARIO_NOTES (walked through, with findings), or SCENARIO_FAILED.
//
// A scenario file:
//   {
//     "name": "piano-sight-reading",                  // names the run and its screenshots
//     "goal": "我想学会五线谱视奏，能看着谱子弹简单的曲子",  // typed on the Today page
//     "learner": "你 34 岁，零音乐基础，家里有一台电子琴……",  // who learns: stable facts the learner keeps to
//     "answers": ["…", "…"],                          // the goal dialogue's answers when no route answers for the
//                                                      // learner: typed in turn while it asks
//     "chat": ["…", "…"],                             // sent when a tutoring turn ends with no card to work and
//                                                      // no route answers for the learner (NSTEP_LEARNER=off)
//     "fill": "…",                                     // likewise written into a question the learner answers in their own words
//     "sizes": ["small", "large"],                    // which size to start each step at; the last one repeats
//     "steps": 2,                                     // how many steps in sizes to walk (default 1)
//     "turns": 10,                                    // most tutoring turns a step may take (default 10)
//   }
// The learner calls the route the product ships with, or NSTEP_LEARNER_URL and NSTEP_LEARNER_MODEL.
// With NSTEP_DESKTOP_CDP=http://127.0.0.1:<port> the run drives the product window of a desktop shell that
// is already running instead of a browser. The page URL (with its access token) is read from the server's
// log and never printed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createLearner } from './learner.mjs'
import { answerQuestionnaire, attachDesktop, launch, pageUrl, REAL_HOME, sessionEvents } from './lib.mjs'

const [, , scenarioPath, outDir = 'scenario-shots'] = process.argv
if (scenarioPath === undefined) {
  console.log('SCENARIO_FAILED: name a scenario file: node nstep-scenario.mjs <scenario.json> <outDir>')
  process.exit(1)
}
const scenario = {
  answers: [], chat: [], sizes: ['standard'], steps: 1, turns: 10,
  // What the learner writes into a fill question is the scenario's own sentence for that.
  get fill() { return this.chat[0] },
  // A scenario that says who learns is played as that person; one that does not is played as anyone who wants it.
  learner: '一个想学会这件事的成年人，条件和基础以对话里说过的为准。',
  // A scenario that names itself is known by that name; one that does not is known by its file's name.
  ...JSON.parse(readFileSync(scenarioPath, 'utf8')),
}
scenario.name ??= basename(scenarioPath, '.json')
mkdirSync(outDir, { recursive: true })
const home = process.env.NSTEP_SCENARIO_HOME ?? REAL_HOME
const desktop = process.env.NSTEP_DESKTOP_CDP
// The learner of the run: a model that plays the person the scenario describes, unless the run is told to answer with the scenario's sentences.
const learner = process.env.NSTEP_LEARNER === 'off' ? null : createLearner(scenario.learner)
const url = desktop ? 'dsh-app://app/' : pageUrl(home)
if (!url) {
  console.log('SCENARIO_FAILED: no server log with a ready line; run nstep-up.sh --real first')
  process.exit(1)
}

/** How a size is named on the page, and on its control to start the step. */
const SIZE_LABEL = { small: '小步', standard: '标准', large: '整段' }
const START = '从这一步开始'
/** How long one model turn may take before the run gives up. */
const TURN_TIMEOUT = 300_000
/** What a line of a card, a step, or a goal should not carry: the page shows a line as it is written. */
const MARKS = [/\*\*/, /`/, /^\s*(?:[-*+•·]|#{1,6}\s|\d{1,2}[.、)）]\s)/]

/**
 * Read what the model wrote and what its tools answered over the whole run, from the conversations' logs:
 * every submission a tool refused, every line that came with a Markdown mark, and the longest of each line
 * the page is laid out for.
 * @param home - the throwaway directory of the instance.
 * @returns the refusals, the marked lines, and the longest lengths.
 */
const auditModel = (home) => {
  const events = sessionEvents(home)
  const tools = new Map(events.filter(({ event }) => event.type === 'tool/call').map(({ event }) => [event.seq, event.data.name]))
  const refused = []
  const marked = []
  const lengths = { cardTitle: 0, question: 0, option: 0, chip: 0, explanation: 0, title: 0, summary: 0, task: 0, criterion: 0, rationale: 0, understanding: 0 }
  let cards = 0
  let steps = 0
  let unparsed = 0
  const line = (field, text) => {
    if (typeof text !== 'string') return
    if (MARKS.some(pattern => pattern.test(text))) marked.push({ field, text: text.slice(0, 80) })
  }
  const longest = (field, text) => {
    if (typeof text === 'string') lengths[field] = Math.max(lengths[field], text.length)
  }
  const step = (size, action) => {
    if (action === null || typeof action !== 'object') return
    steps += 1
    for (const field of ['title', 'summary', 'rationale']) { line(field, action[field]); longest(field, action[field]) }
    for (const task of Array.isArray(action.tasks) ? action.tasks : []) { line('task', task); longest('task', task) }
    for (const criterion of Array.isArray(action.successCriteria) ? action.successCriteria : []) { line('criterion', criterion); longest('criterion', criterion) }
    if (!['small', 'standard', 'large'].includes(action.size)) marked.push({ field: 'size', text: `${size}: ${String(action.size)}` })
  }
  for (const { event } of events) {
    if (event.type === 'tool/result' && event.data.message.isError) {
      refused.push({ tool: tools.get(event.data.sourceEventSeqs?.[0]) ?? '?', text: event.data.message.content.map(part => part.text ?? '').join(' ').slice(0, 240) })
    }
    if (event.type !== 'tool/call') continue
    let args
    try {
      args = JSON.parse(event.data.arguments)
    } catch {
      unparsed += 1
      continue
    }
    if (event.data.name === 'show_card') {
      cards += 1
      // The title is shown on one line, so a mark in it shows; the question and the explanation are laid out as Markdown.
      line('title', args.title)
      for (const field of ['title', 'question', 'explanation']) longest(field, args[field])
      for (const option of Array.isArray(args.options) ? args.options : []) { line('option', option?.text); longest('option', option?.text) }
      for (const chip of Array.isArray(args.chips) ? args.chips : []) { line('chip', chip); longest('chip', chip) }
    }
    if (event.data.name === 'submit_next_step') {
      step('recommended', args.nextAction)
      for (const other of Array.isArray(args.alternativeActions) ? args.alternativeActions : []) step('alternative', other)
    }
    if (event.data.name === 'submit_goal_proposal') {
      for (const field of ['title', 'understanding']) { line(field, args[field]); longest(field, args[field]) }
    }
  }
  return { events: events.length, cards, steps, unparsed, refused, marked, lengths }
}

/** How long a next step may take to be decided before the run gives up: the product gives up on one after ten minutes (`decisionTimeoutMs`); the run waits a minute longer. */
const DECIDE_TIMEOUT = 660_000
/** A turn that takes at least this long is reported apart: the route behind the model was slow. */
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
/** The last of a text, squeezed: what the learner reads of a conversation that grew long. */
const tail = (text, length) => text.replace(/\s+/g, ' ').slice(-length)
const column = () => page.locator('[data-learning-column]').first()
const today = () => page.locator('[data-learning-today]')
const stopButton = () => page.getByRole('button', { name: '停止生成', exact: true })
/** The approval card that waits for the learner: dsh's own, for a command, a file tool, or code that reaches outside the working directory. */
const approval = () => page.locator('[data-approval-key]').last()
/** What each approval the run refused said, in order. */
const approvals = []
/** The approval refused a moment ago; its card stays on screen until the Host has the answer. */
let refused = null
/**
 * Refuse an approval that waits for the learner. The run allows nothing that reaches outside the working directory; a
 * tutor that is refused goes on tutoring.
 * @returns the key of the card on screen, refused now or a moment ago; null when none is.
 */
const refuse = async () => {
  const card = approval()
  if ((await card.count()) === 0) {
    refused = null
    return null
  }
  const key = await card.getAttribute('data-approval-key')
  if (key !== refused) {
    const said = squeeze(await card.innerText({ timeout: 5000 }).catch(() => ''), 300)
    await card.getByRole('button', { name: '拒绝', exact: true }).click()
    approvals.push(said)
    refused = key
    note(`an approval was refused: ${said}`)
  }
  return key
}
/**
 * Wait for a state of the page, refusing first any approval the agent asks for: what is waited for comes behind one.
 * @param here - whether what is waited for is on the page.
 * @param timeout - how long to wait, in milliseconds.
 * @param what - the thing waited for, for the error.
 * @throws when it did not come in time.
 */
const until = async (here, timeout, what) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(500)) {
    await refuse()
    if (await here()) return
  }
  throw new Error(`${what} did not come in ${Math.round(timeout / 1000)}s`)
}
const send = async (text) => {
  const input = page.locator('[data-composer-input]').first()
  await input.click()
  // `fill` keeps the line breaks of pasted text; typing them would send each line as its own message.
  await input.fill(text)
  await page.keyboard.press('Enter')
}
/** How long the model may take to start after something the run did: a code card runs its code first. */
const START_TIMEOUT = 45_000
/** Wait until the model has answered: the Stop control appears while it runs and is gone when it is done. */
const answered = async (timeout) => {
  // What the run did may take a while to reach the model, or may start no turn at all: wait for the Stop
  // control a while, and go on when it did not come. A model quick enough to finish between two looks
  // leaves a new card open instead.
  const cards = await page.locator('[data-nstep-card]').count()
  const opened = async () => (await page.locator('[data-nstep-card]').count()) > cards && (await openCard().count()) > 0
  await until(async () => (await stopButton().count()) > 0 || await opened(), START_TIMEOUT, 'the start of the turn').catch(() => {})
  // The model stands still while an approval waits: each is refused, and the turn it held goes on to its end.
  await until(async () => (await stopButton().count()) === 0, timeout, 'the end of the turn')
  await page.waitForTimeout(1000)
}
/** The note under the last turn of a step's conversation, in one of its states. */
const tailNote = (state) => page.locator(`[data-step-tail="${state}"]`).first()
/** The ways on that the end of a step's conversation offers once the next step waits to be started: its sizes, or its one start. */
const tailOffers = () => tailNote('waiting').getByRole('button')
/** The sidebar's learning region: the card of the goal and the step in hand, then the conversations. */
const sidebar = () => page.locator('[data-learning-recent]').first()
/** The learning surfaces' text, squeezed: what the run logs after each turn. */
const seen = async () => squeeze((await page.locator('[data-slot="main"]').first().innerText().catch(() => '(the conversation is not on screen)')) + ' ‖ ' + (await column().innerText().catch(() => '')), 360)
/** The newest card of the conversation that takes input now; none counts as an empty locator. */
const openCard = () => page.locator('[data-nstep-card][data-open]').last()
/** The way to confirm the understanding of the goal: at the end of the conversation that proposed it, or on the Today page. */
const confirmGoal = () => page.getByRole('button', { name: '对，开始学', exact: true })
/** Whether a page shows that the next step is being decided: nothing can be started or continued until it is. */
const decidingOnPage = async () => (await page.getByText('正在定下一步', { exact: true }).count()) > 0
/**
 * From the Today page back into the conversation of the step in hand. A step that two failed verifications gave
 * way to another has no conversation to go back to: its next step is being decided there, and the run waits for it.
 */
const backToStep = async () => {
  if (await decidingOnPage()) return
  const resume = today().getByRole('button', { name: '继续', exact: true }).first()
  await resume.waitFor({ timeout: 30000 })
  await resume.click()
  await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
  await page.waitForTimeout(500)
}
/**
 * Answer a reported gap with "not now", so that the run stays on the step it is walking. The gap waits for its
 * answer on the Today page: from a conversation the run goes there and comes back to the step.
 * @returns true once the card is gone, false when none waits or the dismissal did not land.
 */
const passGap = async () => {
  const inConversation = (await page.locator('[data-composer-input]').count()) > 0
  if (inConversation) await page.locator('nav').getByRole('button', { name: '今天' }).click()
  const pass = today().getByRole('button', { name: '不用，继续', exact: true })
  await pass.first().waitFor({ timeout: 15000 }).catch(() => {})
  if ((await pass.count()) === 0) {
    if (inConversation) await backToStep()
    return false
  }
  await pass.first().click()
  await pass.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {})
  const gone = (await pass.count()) === 0
  if (inConversation) await backToStep()
  return gone
}
/** How many gaps the agent has reported in the conversations this home keeps, read from their logs. */
const gapsReported = () => sessionEvents(home).filter(({ event }) => event.type === 'tool/call' && event.data.name === 'flag_gap').length
/** Gaps reported when the run last looked: a count above it is a gap reported since, waiting on the Today page. */
let gapsSeen = 0
/** Whether the agent reported a gap since the run last looked. */
const gapReported = async () => {
  const now = gapsReported()
  const fresh = now > gapsSeen
  gapsSeen = now
  return fresh
}

/** The verdict the page gave the newest answered card. */
const verdict = () => page.locator('[data-nstep-card] [data-correct]').last()
const cardSeen = async () => {
  const card = page.locator('[data-nstep-card]').last()
  const kind = await card.getAttribute('data-nstep-card').catch(() => '?')
  return `card ${kind}: ${squeeze(await card.innerText({ timeout: 5000 }).catch(() => '(its text could not be read)'), 200)}`
}
/** Run what a code card starts with: the code the learner wrote, else what it starts with (a few lines of Python when it starts with nothing), and hand it in. */
const handIn = async (code = '') => {
  const card = openCard()
  const editor = card.getByRole('textbox', { name: '代码' }).first()
  // The editor is a code editor, not a form field: its text is read from what it shows.
  const shown = editor.evaluate(node => ('value' in node ? String(node.value) : node.textContent) ?? '')
  await editor.fill(code !== '' ? code : (await shown) || 'print("hello")')
  await card.getByRole('button', { name: '运行', exact: true }).click()
  await card.getByRole('region', { name: '运行输出' }).waitFor({ timeout: 90000 })
  await card.getByRole('button', { name: '交给智能体', exact: true }).click()
}

/**
 * The card that waits for the learner, as the learner sees it: its kind, its text, what it offers to click,
 * and the code it starts with; null when no card waits.
 * @returns the card's facts.
 */
const cardFacts = async () => {
  const card = openCard()
  if ((await card.count()) === 0) return null
  const kind = await card.getAttribute('data-nstep-card') ?? 'unknown'
  const listed = async (selector) => (await card.locator(selector).allInnerTexts().catch(() => [])).map(text => squeeze(text, 80))
  return {
    kind,
    text: squeeze(await card.innerText({ timeout: 5000 }).catch(() => ''), 1500),
    options: await listed('[data-option]'),
    chips: await listed('[data-chip]'),
    code: kind === 'code' ? await card.getByRole('textbox', { name: '代码' }).inputValue().catch(() => '') : '',
  }
}

/** How many model turns the tutoring took over all steps. */
let tutoringTurns = 0
/** A learner with nothing to do in a verification: the agent is asked to judge, not taught. */
const WAIT = Object.freeze({ action: 'wait' })
/** The last words that settle a goal, once the scenario's own answers run out. */
const settle = ['就这些，可以开始了。', '剩下的你来定。']
/** The round of the goal dialogue being answered; the scenario's own words go in turn. */
let dialogueRound = 0
/** What the scenario prepared for a card of the goal dialogue: its own words in turn, beyond them its first reply. */
const preparedDialogue = (card) => {
  const said = scenario.answers[dialogueRound] ?? null
  const words = said ?? settle[Math.min(dialogueRound - scenario.answers.length, settle.length - 1)] ?? settle.at(-1)
  if (card === null) return { action: 'write', text: words }
  if (card.kind === 'fill') return { action: 'write', text: said ?? settle.at(-1) }
  if (card.kind === 'choice' || (card.kind === 'replies' && said === null)) return { action: 'pick', index: 0 }
  return { action: 'write', text: words }
}
/**
 * The move the scenario prepared for the card that waits: a question of options takes its first option, a
 * question in the learner's words takes the scenario's sentence, a card with replies takes its first, a
 * turn without a card hears the scenario's next line. A verification waits where tutoring speaks.
 * @param card - the card that waits, or null when none does.
 * @param phase - whether the step is being tutored or verified.
 * @returns the move.
 */
const prepared = (card, phase) => {
  if (phase === 'dialogue') return preparedDialogue(card)
  if (card === null) return phase === 'verifying' ? WAIT : { action: 'write', text: chatLine() }
  if (card.kind === 'choice') return { action: 'pick', index: 0 }
  if (card.kind === 'fill') return { action: 'write', text: scenario.fill }
  if (card.kind === 'code') return { action: 'code', code: '' }
  if (card.chips.length > 0) return { action: 'pick', index: 0 }
  return phase === 'verifying' ? WAIT : { action: 'write', text: chatLine() }
}

/** The scenario's next line for a turn with nothing to work with; a scenario that names none simply goes on. */
const chatLine = () => scenario.chat[tutoringTurns % scenario.chat.length] ?? '继续。'

/**
 * Do the learner's next move on what waits: the one its model decides, else the one the scenario prepared.
 * @param phase - the goal dialogue, a step being tutored, or a step being verified.
 * @returns what was done, for the log.
 */
const work = async (phase) => {
  // An approval may have come while the run looked elsewhere: it is refused, and the turn it held ends first.
  if (await refuse() !== null) await answered(TURN_TIMEOUT)
  const card = await cardFacts()
  const move = (learner === null ? null : await learner.move({
    goal: scenario.goal,
    column: squeeze(`${await column().innerText().catch(() => '')} ${await sidebar().innerText().catch(() => '')}`, 700),
    conversation: tail(await page.locator('[data-slot="main"]').first().innerText({ timeout: 5000 }).catch(() => ''), 3000),
    card,
  })) ?? prepared(card, phase)
  if (move.action === 'wait') return 'waits for the agent'
  if (move.action === 'pick') {
    const target = openCard().locator(card.kind === 'choice' ? '[data-option]' : '[data-chip]').nth(move.index)
    // The reply is read first: the card closes as soon as it is clicked.
    const text = squeeze(await target.innerText({ timeout: 5000 }).catch(() => ''), 40)
    await target.click()
    return `clicked: ${text}`
  }
  if (move.action === 'code') {
    await handIn(move.code)
    return move.code === '' ? 'ran the code the card starts with and handed it in' : 'ran code it wrote and handed it in'
  }
  if (card?.kind === 'fill') {
    await openCard().getByRole('textbox').fill(move.text)
    await openCard().getByRole('button', { name: '提交', exact: true }).click()
    return `filled: ${squeeze(move.text, 60)}`
  }
  await send(move.text)
  return `said: ${squeeze(move.text, 60)}`
}

/** How many of the step's standards have evidence, as the card beside the conversation counts them; null where it is not on screen. */
const covered = async () => {
  const match = /(\d+)\s*\/\s*(\d+)\s*条有证据/.exec(await sidebar().innerText().catch(() => ''))
  return match === null ? null : [Number(match[1]), Number(match[2])]
}
/** How many steps of the goal read as completed in the status column's path; 0 where the column is not on screen. */
const stepsDone = async () => column().getByRole('region', { name: '走过的路', exact: true }).getByText('已完成', { exact: true }).count().catch(() => 0)

/** What the page shows of the sizes of the next step, on the Today page. */
const readOffers = () => today().locator('article').evaluateAll((cards) => cards.map((card) => ({
  recommended: card.hasAttribute('data-recommended'),
  size: card.querySelector('span')?.textContent ?? '',
  title: card.querySelector('h3')?.textContent ?? '',
  summary: card.querySelector('h3')?.nextElementSibling?.textContent ?? '',
  text: [...card.querySelectorAll('p')].map((line) => line.textContent).join(' | '),
})))

/**
 * Look for what should never reach the page: a Markdown mark, a list ordinal, an escaped character, or a
 * value of the program, in the text of the learning surfaces and of the conversation.
 * @param label - where the run stands, for the finding.
 * @returns the findings.
 */
const audit = async (label) => {
  const found = await page.evaluate(() => {
    const regions = [['today', '[data-learning-today]'], ['column', '[data-learning-column]'], ['sidebar', '[data-learning-recent]'], ['conversation', '[data-slot="main"]']]
    // Code is the learner's and the model's to write as it is: nothing in it is a mark that failed to render.
    const isCode = (node) => {
      const holder = node.parentElement?.closest('pre, code, textarea, .katex, .cm-editor')
      return holder !== null && holder !== undefined
    }
    // Only what is on screen counts: a folded block holds text the learner does not read.
    const onScreen = (node) => {
      const box = node.parentElement?.getBoundingClientRect()
      return box !== undefined && box.width > 0 && box.height > 0
    }
    // A mark that failed to render stands at the start of its line. The same characters after a code span or a
    // line break are the text itself, as "… + `len` + 循环打印" in a table cell.
    const BLOCK = /^(?:P|LI|TD|TH|H[1-6]|DIV|SECTION|BLOCKQUOTE)$/
    const opensLine = (node) => {
      for (let current = node; current !== null; current = current.parentElement) {
        for (let sibling = current.previousSibling; sibling; sibling = sibling.previousSibling) {
          const said = sibling.nodeType === Node.TEXT_NODE ? sibling.textContent.trim() !== '' : sibling.getBoundingClientRect().width > 0
          if (said) return false
        }
        const parent = current.parentElement
        if (parent === null || BLOCK.test(parent.tagName)) return true
      }
      return true
    }
    // A text laid out as Markdown keeps the ordinals the model wrote in front of a bold label ("**1. 想不起术语**"):
    // there they are the words, and a list of its own draws no marker as text.
    const inProse = (node) => node.parentElement?.closest('[data-learning-prose]') !== null
    const rules = [
      ['bold marks', /\*\*/, true], ['backticks', /`/, true], ['link syntax', /\]\(https?:\/\//, true], ['image syntax', /!\[/, true], ['html break', /<br\s*\/?>/i, true],
      ['escaped newline', /\\n/, true], ['escaped unicode', /\\u[0-9a-fA-F]{4}/, true], ['undefined', /\bundefined\b/, true], ['object dump', /\[object \w+\]/, true],
      ['list marker', /^\s{0,2}[-*+•]\s+\S/, false], ['heading mark', /^\s{0,2}#{1,6}\s+\S/, false], ['ordinal marker', /^\s{0,2}\d{1,2}[.、)）]\s+\S/, false],
      ['circled ordinal', /^[①-⑳]/, false],
    ]
    const out = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      if (text.trim() === '' || isCode(node) || !onScreen(node)) continue
      const holder = node.parentElement
      const region = regions.find(([, selector]) => holder?.closest(selector))?.[0]
      if (region === undefined) continue
      for (const [rule, pattern, anywhere] of rules) {
        if (pattern.test(text) && (anywhere ? true : !inProse(node) && opensLine(node))) out.push({ region, rule, text: text.trim().slice(0, 80) })
      }
    }
    return out
  })
  return found.map((finding) => ({ at: label, ...finding }))
}

const report = { scenario: scenario.name, goal: scenario.goal, timings: [], steps: [], findings: [], failures: [], results: [] }
let failed = false
const note = (text) => { console.log(`${stamp()} ${text}`) }
const run = async (name, task) => {
  const started = Date.now()
  const seconds = () => Math.round((Date.now() - started) / 1000)
  try {
    const value = await task()
    report.results.push(`ok   ${name} (${seconds()}s)`)
    if (Date.now() - started >= SLOW_AFTER) report.results.push(`SLOW ${name}: the model took ${seconds()}s`)
    report.timings.push({ name, seconds: seconds() })
    return value
  } catch (error) {
    failed = true
    report.results.push(`FAIL ${name}: ${squeeze(String(error?.message ?? error).split('\n')[0], 200)}`)
    report.failures.push({ name, error: squeeze(String(error?.stack ?? error), 700) })
    await shot(`${scenario.name}-xx-failed`).catch(() => {})
    return undefined
  }
}
const look = async (label, name) => {
  report.findings.push(...await audit(label))
  if (name !== undefined) await shot(`${scenario.name}-${name}`)
}

if (desktop) await page.reload({ waitUntil: 'load' })
else await page.goto(url, { waitUntil: 'load' })
await page.waitForSelector('[data-learning-today]', { timeout: 30000 })
await page.waitForTimeout(1500)

const started = await run('opens ready on the default route, no key typed', async () => {
  if ((await today().innerText()).includes('还没有配置模型')) throw new Error('the product asks for a model: the default route lists none')
  // A fresh installation asks its five questions first; the last pick submits them, and the page asks what to learn.
  if (await answerQuestionnaire(page)) {
    await page.waitForTimeout(800)
    note('the welcome questionnaire is answered: the first option of each of its five questions')
  }
  await look('today, before any goal', '10-today')
  return true
})

let round = 0
if (started !== undefined) {
  await run('goal dialogue: the goal is said, and its questions answered until the understanding is proposed', async () => {
    await today().locator('textarea').fill(scenario.goal)
    await page.getByRole('button', { name: '开始聊', exact: true }).click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    await answered(TURN_TIMEOUT)
    note(`dialogue: ${await seen()}`)
    for (round = 0; round < 8; round += 1) {
      if (await confirmGoal().count()) break
      // The learner answers as the person the scenario describes; the scenario's own words answer in turn when
      // no route answers for it.
      dialogueRound = round
      note(`dialogue, round ${round + 1}: ${await work('dialogue')}`)
      await answered(TURN_TIMEOUT)
      note(`dialogue: ${await seen()}`)
      await look(`goal dialogue, round ${round + 1}`)
    }
    if ((await confirmGoal().count()) === 0) {
      throw new Error(`the dialogue keeps asking after ${round} rounds: ${await seen()}`)
    }
    report.goalRounds = round
    report.proposal = squeeze(await page.locator('[data-slot="main"]').first().innerText(), 900)
    note(`proposal: ${report.proposal}`)
    await look('goal proposal', '11-goal-proposal')
  })
}

/** Work the cards of a tutoring conversation until the step can be completed, or until the turns run out. */
const tutor = async (index) => {
  let gaps = 0
  // Gaps reported before this step began were answered then, or belong to an earlier run in this home.
  gapsSeen = gapsReported()
  for (let turn = 0; turn < scenario.turns; turn += 1) {
    // A gap the agent reported waits for its answer on the Today page; the run stays on the step. One that will
    // not go away is a failure, not a loop.
    if (await gapReported()) {
      if (!(await passGap()) && gaps >= 2) throw new Error('a reported gap would not be set aside')
      gaps += 1
      note(`step ${index}: a reported gap was set aside to stay on this step`)
      turn -= 1
      continue
    }
    const kind = (await openCard().count()) === 0 ? null : await openCard().getAttribute('data-nstep-card')
    const done = await work('tutoring')
    // A picked option is judged on the card: read the verdict before the card gives way to the next.
    if (kind === 'choice') {
      await until(async () => (await verdict().count()) > 0, 20000, 'the verdict').catch(() => {})
      note(`step ${index}, turn ${turn + 1}: ${done}; the page judged it ${await verdict().getAttribute('data-correct').catch(() => '?')}`)
    } else note(`step ${index}, turn ${turn + 1}: ${done}`)
    tutoringTurns += 1
    await answered(TURN_TIMEOUT)
    if ((await page.locator('[data-nstep-card]').count()) > 0) note(`${await cardSeen()}`)
    await look(`step ${index}, turn ${turn + 1}`, turn % 3 === 2 ? `${20 + index}-turn-${turn + 1}` : undefined)
    // Every standard has evidence: the conversation ends by asking for the step to be completed, so it can be now.
    if ((await tailNote('ready').count()) > 0) return turn + 1
    const count = await covered()
    if (count !== null && count[0] === count[1] && count[1] > 0) return turn + 1
  }
  return scenario.turns
}

/** The button that starts a step the decision sends in one size, as one card. */
const SINGLE_START = '开始'

/** How many of the steps the scenario names have been walked; a question the decision asks first is walked too, and does not count. */
let walked = 0
for (let index = 0; walked < scenario.steps && index < scenario.steps + 2; index += 1) {
  const name = `step ${index + 1}`
  const size = scenario.sizes[Math.min(walked, scenario.sizes.length - 1)]
  const decided = await run(`${name}: the next step is decided and offered on the Today page`, async () => {
    // The first step is decided once the goal is confirmed, in the conversation of the goal dialogue; a later
    // one where the last step ended.
    if (index === 0) await confirmGoal().first().click()
    if (index > 0) {
      // A step that gave way to another has no end of its conversation to offer from: its next step is the Today page's.
      await until(async () => (await tailOffers().count()) > 0 || ((await today().count()) > 0 && !(await decidingOnPage())),
        DECIDE_TIMEOUT, 'the next step')
      if ((await tailOffers().count()) > 0) await look(`${name}, offered at the end of the conversation`, `${30 + index}-tail`)
    }
    const toToday = tailNote('waiting').getByRole('button', { name: '去今天页细看', exact: true })
    if ((await toToday.count()) > 0) await toToday.click()
    else if ((await today().count()) === 0) await page.locator('nav').getByRole('button', { name: '今天' }).click()
    // A gap the run answered "not now" from the conversation would have been; one still on the page goes now.
    await passGap()
    // A step comes in three sizes, as three cards; a question the decision asks first comes in one size, as one card.
    await until(async () => (await today().locator('article').count()) > 0
      || (await today().getByRole('button', { name: SINGLE_START, exact: true }).count()) > 0, DECIDE_TIMEOUT, 'the next step on the Today page')
    await page.waitForTimeout(600)
    const single = (await today().locator('article').count()) === 0
    const offers = single ? [] : await readOffers()
    report.steps.push({ step: index + 1, offers, question: single })
    if (single) {
      report.results.push(`NOTE ${name}: the decision asks a question before the step; it comes in one size`)
      note(`${name} is a question: ${squeeze(await today().innerText(), 200)}`)
    } else note(`${name} offers: ${offers.map((offer) => `[${offer.recommended ? '推荐 ' : ''}${offer.size}] ${offer.title} —— ${offer.summary}`).join(' / ')}`)
    if (!single && offers.length !== 3) report.results.push(`NOTE ${name}: the next step comes in ${offers.length} size(s), not three`)
    await look(`${name}, offered on the Today page`, `${30 + index}-offers`)
    return { single, offers }
  })
  if (decided === undefined) break
  walked += decided.single ? 0 : 1

  const picked = await run(`${name}: ${decided.single ? 'the question' : `the ${size} size`} is started, and its conversation opens on a card`, async () => {
    // The card of the size the scenario names; a step in one size has the one card, and the one button.
    const label = SIZE_LABEL[size] ?? SIZE_LABEL.standard
    const card = today().locator('article').filter({ has: page.getByText(label, { exact: true }) }).first()
    const start = decided.single
      ? today().getByRole('button', { name: SINGLE_START, exact: true })
      : card.getByRole('button', { name: START, exact: true })
    if ((await start.count()) === 0) throw new Error(`no size of the next step is named "${label}"`)
    await start.click()
    await page.waitForSelector('[data-composer-input]', { timeout: 30000 })
    await answered(TURN_TIMEOUT)
    note(`${name}, the tutor opens: ${await seen()}`)
    await look(`${name}, tutoring opens`, `${40 + index}-opens`)
    if ((await page.locator('[data-nstep-card]').count()) === 0) report.results.push(`NOTE ${name}: the tutor's first turn ended without a card`)
    return true
  })
  if (picked !== true) break

  await run(`${name}: the cards are worked until every standard has evidence`, async () => {
    const turns = await tutor(index + 1)
    report.steps[index].turns = turns
    const count = await covered()
    if (count === null || count[0] !== count[1]) {
      report.results.push(`NOTE ${name}: after ${turns} turns ${count === null ? 'the column counts no standard' : `${count[0]} of ${count[1]} standards have evidence`}`)
    }
  })
  if (failed) break

  await run(`${name}: completing the step, through a verification when one starts, decides the next step`, async () => {
    // The way to finish a step whose standards are all met is the end of its conversation; a step a standard of which is
    // uncovered is finished ahead of the evidence from the column, which starts a verification.
    const ready = () => page.locator('[data-step-tail="ready"]').getByRole('button', { name: '完成这一步', exact: true })
    const ahead = () => page.locator('[data-step-tail="early"]').getByRole('button', { name: '提前完成', exact: true })
    const way = async () => ((await ready().count()) > 0 ? ready() : ((await ahead().count()) > 0 ? ahead() : null))
    const complete = await way()
    if (complete === null) throw new Error('nothing offers a way to finish the step')
    const doneBefore = await stepsDone()
    await complete.click()
    // A verification asks its questions on cards in the same conversation; answer them until the decision is in.
    // A verification that does not pass every standard hands the step back to tutoring: the tutor teaches what is missing, then
    // says to click again. The learner clicks again once it has worked a card since the last click.
    let worked = false
    // Whether the way to complete the step is on show: a verification takes it away, and hands it back when it ends.
    let shown = false
    for (let turn = 0; turn < 24; turn += 1) {
      await answered(DECIDE_TIMEOUT)
      if ((await tailOffers().count()) > 0) break
      // The step is over and its next step is being decided: nothing is left to work; the next one is only waited for.
      if ((await page.locator('[data-step-tail="deciding"]').count()) > 0) break
      if ((await page.locator('[data-composer-input]').count()) === 0) {
        // The run is on the Today page: a step that two failed verifications gave way to another has its next step
        // decided there, offered there as sizes or as a question in one size, or has a gap to answer and a step to
        // continue. Which one it is shows a moment after the page turns; nothing is worked until it has.
        await page.waitForTimeout(1500)
        if (await decidingOnPage()) break
        const offered = (await today().locator('article').count()) > 0
          || (await today().getByRole('button', { name: SINGLE_START, exact: true }).count()) > 0
        if (offered && (await today().getByRole('button', { name: '不用，继续', exact: true }).count()) === 0) break
        if ((await today().getByRole('button', { name: '继续', exact: true }).count()) > 0) await backToStep()
        else await passGap()
        continue
      }
      if (await passGap()) continue
      const again = await way()
      // A verification that just ended handed the step back to tutoring: the tutor teaches what is missing first,
      // and the learner clicks again only after it has worked one of its cards.
      if (again !== null && !shown) worked = false
      shown = again !== null
      if (again !== null && worked) {
        await again.click()
        worked = false
        note(`${name}, verifying: clicked the way to finish again, as the tutor said`)
        continue
      }
      const done = await work('verifying')
      worked = done !== 'waits for the agent' || worked
      note(`${name}, verifying: ${done}`)
      await look(`${name}, verifying`, `${50 + index}-verifying`)
    }
    // A tutor that will not pass the learner keeps asking: the run says so rather than click a way around it.
    await until(async () => (await tailOffers().count()) > 0, DECIDE_TIMEOUT, 'the next step').catch(async (error) => {
      const last = await cardSeen().catch(() => 'no card')
      throw new Error(`the next step did not come after the verification; the tutor's last card: ${last} — ${squeeze(String(error?.message ?? error).split('\n')[0], 80)}`)
    })
    await page.waitForTimeout(500)
    // Two failed verifications give way to another step: the step then does not read as completed in the column's path.
    if ((await stepsDone()) !== doneBefore + 1) {
      report.results.push(`NOTE ${name}: two failed verifications gave way to another step`)
    }
    note(`${name} done; the conversation offers: ${squeeze(await tailOffers().first().innerText().catch(() => '(none)'), 300)}`)
    await look(`${name} completed; the next step waits`, `${60 + index}-next-in-tail`)
  })
  if (failed) break
}

if (report.steps.length > 1 || (report.steps[0]?.offers.length ?? 0) === 3) {
  await run('the Goal page and the sidebar read as they were written', async () => {
    await page.locator('nav').getByRole('button', { name: '目标' }).click().catch(() => {})
    await page.waitForTimeout(800)
    await look('goal page', '70-goal-page')
    await page.locator('nav').getByRole('button', { name: '今天' }).click().catch(() => {})
    await page.waitForTimeout(500)
  })
}

// What reached the page is one half; what the model wrote is the other: its logs tell how often a line
// came with a mark the page has to strip, and how often a tool refused what it submitted.
report.model = auditModel(home)
// A learner that left moves to the scenario's sentences answered less like a person: the run says how many.
// What the agent asked to be allowed, and was not: it tutors inside the working directory, so each is a finding.
report.approvals = approvals
if (approvals.length > 0) report.results.push(`NOTE approvals: ${approvals.length} refused`)
report.learner = learner?.report ?? null
if (learner !== null && learner.report.decided < learner.report.moves) {
  report.results.push(`NOTE learner: ${learner.report.moves - learner.report.decided} of ${learner.report.moves} moves were the scenario's prepared ones, not the learner's`)
}
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 1))
const unique = new Map(report.findings.map((finding) => [`${finding.at} ${finding.region} ${finding.rule} ${finding.text}`, finding]))
const findings = [...unique.values()]
console.log(report.results.join('\n'))
if (findings.length > 0) {
  console.log(`FINDINGS (${findings.length}):`)
  for (const finding of findings.slice(0, 60)) console.log(`  [${finding.at}] ${finding.region} · ${finding.rule}: ${finding.text}`)
}
console.log(logs.length === 0 ? 'CONSOLE_CLEAN' : `LOGS (${logs.length}):\n${[...new Set(logs.map((line) => line.replace(/\(http:[^)]*\)/g, '(bundle)')))].slice(0, 12).join('\n')}`)
const model = report.model
console.log(`MODEL: ${model.cards} cards, ${model.steps} step sizes submitted, ${model.refused.length} refused, ${model.unparsed} unreadable, ${model.marked.length} lines with a mark; longest ${JSON.stringify(model.lengths)}`)
for (const refusal of model.refused.slice(0, 12)) console.log(`  REFUSED ${refusal.tool}: ${refusal.text}`)
for (const mark of model.marked.slice(0, 12)) console.log(`  MARKED ${mark.field}: ${mark.text}`)
for (const said of approvals.slice(0, 12)) console.log(`  APPROVAL REFUSED: ${said}`)
if (report.learner !== null) {
  const { model: route, moves, decided, calls, seconds } = report.learner
  console.log(`LEARNER: ${route}; decided ${decided} of ${moves} moves in ${calls} calls, ${seconds}s`)
}
const modelNotes = model.refused.length > 0 || model.marked.length > 0
console.log(failed ? 'SCENARIO_FAILED' : findings.length > 0 || modelNotes || report.results.some((line) => line.startsWith('NOTE')) ? 'SCENARIO_NOTES' : 'SCENARIO_OK')
await browser.close()
