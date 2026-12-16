// The learner of a real-model scenario run: a model that plays the person who learns. A run whose learner
// answers every question with the scenario's one prepared sentence teaches the tutor to repeat itself, so
// a step never completes and the second step is never reached. This learner reads the card on show and
// answers as a person with the scenario's background would: it does what the tutor asks in the world and
// reports how it went, guesses where the person would not know, and keeps to what it said before.
//
// It calls the route the product ships with, read from the nstep bundle's patch file, unless
// NSTEP_LEARNER_URL and NSTEP_LEARNER_MODEL name one. When no route answers, or an answer is not a move
// the card takes, the run goes on with the scenario's prepared sentences and the report counts how often.
import { readFileSync } from 'node:fs'

/** How long the learner may think before the run answers for it. */
const THINK_TIMEOUT = 60_000
/** The most a learner writes in one go; a person at the keyboard writes a few sentences. */
const MAX_TEXT = 600

/** What the learner is told before each move. */
const RULES = [
  '你在一个学习产品里替一个真实的学习者操作。产品里的老师（另一个 AI）正在一步一步教他，现在轮到学习者。',
  '你就是学习者本人：不评价老师，不复述老师的话，不说客套话，只决定学习者此刻做的下一个动作。',
  '老师让你去做的事（打开某个应用数一数、在纸上写一写、动手试一遍），当作已经照做了，再按人设报一个具体、可信的结果。人设没写的细节按常理补，说过一次的数字和细节之后保持一致。',
  '老师讲的知识按人设里的水平回应：人设没学过的凭直觉答，可能答错；学过的答对。没懂就说没懂，该追问就追问。',
  '学习者写下的话是随手打出来的：第一人称，口语，具体，一般一到三句、不超过 80 个字；不用 Markdown，不列条目，不加序号。',
  '只输出一个 JSON 对象，不输出任何别的文字。动作有三种：',
  '卡片上有可点的选项或快捷回应时：{"action":"pick","index":序号}，序号从 0 起，必须是卡片上列出的；',
  '卡片让你写一段话，或者没有卡片可操作时：{"action":"write","text":"学习者写下或说出的话"}；',
  '卡片是写代码时：{"action":"code","code":"完整的一段代码"}。',
].join('\n')

/**
 * The route the learner calls: the one the product ships with, or the one the environment names.
 * @returns the route's URL and model, or null when neither is named.
 */
function readRoute() {
  const shipped = new URL('../../packages/bundle/nstep-app/cordis.patch.yml', import.meta.url)
  let text = ''
  try {
    text = readFileSync(shipped, 'utf8')
  } catch (error) {
    // The file sits outside a checkout: the environment has to name the route.
  }
  const url = process.env.NSTEP_LEARNER_URL ?? /^\s*baseURL:\s*(\S+)/m.exec(text)?.[1] ?? null
  const model = process.env.NSTEP_LEARNER_MODEL ?? /- id: agent-default-model[\s\S]*?^\s+model:\s*(\S+)/m.exec(text)?.[1] ?? null
  return url === null || model === null ? null : { url, model }
}

/** What a card offers to click: the options of a question, the replies of anything else. */
const pickable = (card) => card?.kind === 'choice' ? card.options : card?.chips ?? []

/**
 * Read the model's answer as a move, and keep only what the card on show takes.
 * @param content - the text the model wrote, or undefined when the route answered nothing.
 * @param card - the card on show, or null when none is.
 * @returns the move, or null when the answer is not one.
 */
function parseMove(content, card) {
  if (typeof content !== 'string') return null
  let answer
  try {
    answer = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1))
  } catch {
    return null
  }
  if (answer === null || typeof answer !== 'object') return null
  if (answer.action === 'pick') {
    // A card with something to click is clicked; a question of options cannot be answered in words.
    const count = pickable(card).length
    return Number.isInteger(answer.index) && answer.index >= 0 && answer.index < count ? { action: 'pick', index: answer.index } : null
  }
  if (answer.action === 'write') {
    const text = typeof answer.text === 'string' ? answer.text.trim() : ''
    return text !== '' && text.length <= MAX_TEXT && card?.kind !== 'choice' ? { action: 'write', text } : null
  }
  if (answer.action === 'code') {
    const code = typeof answer.code === 'string' ? answer.code.trim() : ''
    return code !== '' && card?.kind === 'code' ? { action: 'code', code } : null
  }
  return null
}

/**
 * Make the learner of a run.
 * @param profile - who the learner is, as the scenario tells it.
 * @returns `move` decides the learner's next move, and `report` tells how often it decided (`moves`, of
 *   which `decided`), how many calls that took, and how long they took.
 */
export function createLearner(profile) {
  const route = readRoute()
  const report = { model: route?.model ?? '', moves: 0, decided: 0, calls: 0, seconds: 0 }
  /** Ask the route; undefined when it answered nothing the run can read. */
  const ask = async (messages) => {
    const response = await fetch(`${route.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: route.model, messages, temperature: 0.8, max_tokens: 1200 }),
      signal: AbortSignal.timeout(THINK_TIMEOUT),
    })
    if (!response.ok) return undefined
    return (await response.json()).choices?.[0]?.message?.content
  }
  /**
   * Decide the learner's next move.
   * @param view - the goal; the learner; the step and its progress as the sidebar's card and the status column show them; the conversation of late;
   *   and the card on show, null when none is.
   * @returns the move, or null when the learner could not decide: no route answered, or no answer was a
   *   move the card takes.
   */
  const move = async ({ goal, column, conversation, card }) => {
    if (route === null) return null
    const shown = card === null
      ? '没有打开的卡片。学习者对老师说的下一句话。'
      : [
        `卡片类型：${card.kind}`, card.text,
        pickable(card).length === 0 ? '可点的选项：无' : `可点的选项：\n${pickable(card).map((option, index) => `${index}. ${option}`).join('\n')}`,
        card.kind === 'code' ? `卡片里的代码：\n${card.code}` : '',
      ].filter(part => part !== '').join('\n')
    const messages = [
      { role: 'system', content: RULES },
      {
        role: 'user',
        content: `【学习目标】${goal}\n【学习者】${profile}\n【这一步和进度】${column}\n【对话，最近的部分】\n${conversation}\n【现在轮到学习者】\n${shown}`,
      },
    ]
    report.moves += 1
    const started = Date.now()
    try {
      // An answer that is no move the card takes is asked for again, once.
      let content
      for (const again of [false, true]) {
        report.calls += 1
        content = await ask(again
          ? [...messages, { role: 'assistant', content }, { role: 'user', content: '这个回答不是卡片能做的动作，或者带了 JSON 以外的文字。只输出一个 JSON 对象。' }]
          : messages)
        const decided = parseMove(content, card)
        if (decided !== null) {
          report.decided += 1
          return decided
        }
        if (content === undefined) return null
      }
      return null
    } catch {
      // The route failed or did not answer in time: the run answers for the learner.
      return null
    } finally {
      report.seconds += Math.round((Date.now() - started) / 1000)
    }
  }
  return { move, report }
}
