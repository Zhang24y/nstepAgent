/**
 * Cards: the rules a card keeps to, and what the service does with the cards a conversation shows and
 * the answers the learner gives them on the page.
 */
import type { SQLOutputValue } from 'node:sqlite'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { GOAL_CHANGE_PROPOSED_NOTE, cardVerdictNote } from '../src/prompts.ts'
import {
  CARD_ANSWER_CHARS, CARD_BODY_CHARS, CARD_CHIP_CHARS, CARD_CODE_CHARS, CARD_EXPLANATION_CHARS, CARD_OPTION_CHARS, CARD_QUESTION_CHARS,
  CARD_STARTER_CHARS, CARD_TITLE_CHARS,
} from '../src/constants.ts'
import { cardViolations, choiceVerdict, codeRunTurn, fillVerdict, normalizeCardAnswer } from '../src/domain.ts'
import { parseShowCard } from '../src/tool-schemas.ts'
import type { CardId, LearningCard, LearningCodeRun } from '../src/types.ts'
import { callsTool, learnerSays, rawRecords, says, startLearning } from './harness.ts'
import type { Harness } from './harness.ts'
import { acrossRestart, decideRequests, requestsOf, signal, toFirstStep } from './scenarios.ts'

/** A single-choice question, as the model sends it. */
const CHOICE = {
  kind: 'choice', title: '小测', question: '熊猫主食是什么？', explanation: '熊猫几乎只吃竹子。',
  options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }], chips: ['继续'],
}

/** A question the goal dialogue asks, with the replies it offers. */
const REPLIES = { kind: 'replies', title: '你现在的基础是什么？', chips: ['没学过', '会一点', '写过脚本'] }

/** The choice question as it is stored. */
const PARSED: LearningCard = {
  kind: 'choice', title: '小测', body: '', question: '熊猫主食是什么？', options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }],
  accepted: [], explanation: '熊猫几乎只吃竹子。', chips: ['继续'], language: 'python', starter: '',
}

/** A code card: a task to write code for, with the code it opens with. */
const CODE: LearningCard = {
  kind: 'code', title: '打印 hello', body: '写一行代码，打印出 hello。', question: '', options: [], accepted: [], explanation: '', chips: [],
  language: 'python', starter: '',
}

/** The error a tool reports to the model for arguments it cannot accept. */
const refused = (violations: string[]) => expect.objectContaining({ name: 'ToolArgsError', violations }) as { name: string; violations: string[] }

/**
 * The violations of the choice question with some of its fields changed; empty means it can be shown.
 * @param change - what is different.
 * @returns the violations, in reading order.
 */
function violationsOf(change: Partial<LearningCard>): string[] {
  return cardViolations({ ...PARSED, ...change })
}

/** One stored card, as the database holds it. */
interface StoredCard { readonly id: string; readonly kind: string; readonly answer: string | null; readonly correct: number | null }

/** The replies of one stored card, as it was kept. */
type StoredChips = readonly string[]

/** A column SQLite returns, as text. */
function columnText(value: SQLOutputValue | undefined): string {
  return String(value)
}

/** The cards stored so far, oldest first. */
async function storedCards(h: Harness): Promise<StoredCard[]> {
  const db = await rawRecords(h)
  const rows: StoredCard[] = db.prepare('SELECT id, kind, answer, correct FROM learning_cards ORDER BY rowid').all().map(row => ({
    id: columnText(row.id),
    kind: columnText(row.kind),
    answer: row.answer === null ? null : columnText(row.answer),
    correct: typeof row.correct === 'number' ? row.correct : null,
  }))
  db.close()
  return rows
}

/** The replies each stored card was kept with, oldest first. */
async function chipsOf(h: Harness): Promise<StoredChips[]> {
  const db = await rawRecords(h)
  const chips = db.prepare('SELECT card_json FROM learning_cards ORDER BY rowid').all()
    .map(row => (JSON.parse(typeof row.card_json === 'string' ? row.card_json : '{}') as Pick<LearningCard, 'chips'>).chips)
  db.close()
  return chips
}

/** The words of a text part of a message the model was given. */
function textOf(part: unknown): string {
  return typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string' ? part.text : ''
}

/** The verdict notes among the messages the model was given in its last request, in order. */
function verdictNotes(h: Harness, sessionId: SessionId): string[] {
  return (requestsOf(h, sessionId).at(-1)?.messages ?? []).flatMap((message) => {
    const content: unknown = message.content
    return message.role === 'user' && Array.isArray(content) ? content.map(textOf) : []
  }).filter(text => text.startsWith('【判定】'))
}

/** The words of the last message the model was given, as the service hands a conversation its next turn. */
function lastUserText(h: Harness, sessionId: SessionId): string {
  const last = (requestsOf(h, sessionId).at(-1)?.messages ?? []).findLast(message => message.role === 'user')
  return last === undefined ? '' : JSON.stringify(last.content)
}

/**
 * Have the tutor of one conversation end a turn with a card.
 * @param h - the harness
 * @param sessionId - the tutoring conversation
 * @param card - what the model sends
 * @returns the id of the card.
 */
async function showsCard(h: Harness, sessionId: SessionId, card: unknown): Promise<CardId> {
  const before = requestsOf(h, sessionId).length
  // Whatever an earlier card left unsaid is dropped, so that this card is what the model answers with.
  h.model.replies.teach.splice(0)
  h.model.replies.teach.push(() => callsTool('show_card', card), () => says('这一句模型还没说。'))
  const agent = h.agent(sessionId)
  if (agent === undefined) throw new Error('the tutoring conversation is not live')
  agent.followup(learnerSays('继续。'))
  await h.idle()
  // The card ended the turn: the model was not asked to go on, and its next reply is still waiting.
  expect(requestsOf(h, sessionId)).toHaveLength(before + 1)
  expect(h.model.replies.teach).toHaveLength(1)
  const stored = (await storedCards(h)).at(-1)
  if (stored === undefined) throw new Error('the card was not stored')
  return brandString<CardId>(stored.id)
}

describe('card rules', () => {
  it('read the arguments of a card, leaving out what the model did not send', () => {
    expect(parseShowCard({ kind: 'explain', title: '  变量  ', body: ' 名字里的值可以变。 ' })).toEqual({
      kind: 'explain', title: '变量', body: '名字里的值可以变。', question: '', options: [], accepted: [], explanation: '', chips: [],
      language: 'python', starter: '',
    })
    expect(parseShowCard(CHOICE)).toEqual(PARSED)
    expect(parseShowCard({ ...CHOICE, accepted: [' 熊猫 ', 'panda'], chips: [' 继续 '] })).toMatchObject({ accepted: ['熊猫', 'panda'], chips: ['继续'] })
  })

  it('name a field the model got wrong, so it can correct the card in one retry', () => {
    expect(() => { parseShowCard({ ...CHOICE, kind: 'quiz' }) }).toThrow(refused(['kind must be one of explain, choice, fill, replies, code']))
    expect(() => { parseShowCard({ ...CODE, language: 'go' }) }).toThrow(refused(['language must be one of python, javascript, bash']))
    expect(() => { parseShowCard({ ...CODE, starter: 3 }) }).toThrow(refused(['starter must be a string']))
    expect(() => { parseShowCard({ ...CHOICE, title: 3 }) }).toThrow(refused(['title must be a string']))
    expect(() => { parseShowCard({ ...CHOICE, options: '竹子' }) }).toThrow(refused(['options must be an array of objects']))
    expect(() => { parseShowCard({ ...CHOICE, options: [{ text: '竹子' }] }) }).toThrow(refused(['options[0].correct must be a boolean']))
    expect(() => { parseShowCard({ ...CHOICE, accepted: '熊猫' }) }).toThrow(refused(['accepted must be an array of strings']))
    expect(() => { parseShowCard({ ...CHOICE, chips: [1] }) }).toThrow(refused(['chips[0] must be a string']))
    expect(() => { parseShowCard('竹子') }).toThrow(refused(['arguments must be an object']))
  })

  it('let an explanation stand on its title or its body, and keep its body short', () => {
    const explain = { kind: 'explain', question: '', options: [], explanation: '' } satisfies Partial<LearningCard>
    expect(violationsOf({ ...explain })).toEqual([])
    expect(violationsOf({ ...explain, title: '', body: '名字里的值可以变。' })).toEqual([])
    expect(violationsOf({ ...explain, title: ' ', body: '' })).toEqual(['explain needs a title or a body'])
    expect(violationsOf({ ...explain, body: '长'.repeat(CARD_BODY_CHARS + 1) })).toEqual([`body is longer than ${CARD_BODY_CHARS} characters`])
  })

  it('ask a choice of two to five different answers, one of them the right one', () => {
    expect(violationsOf({ question: ' ' })).toEqual(['question must not be blank'])
    expect(violationsOf({ options: [{ text: '竹子', correct: true }] })).toEqual(['options needs 2 to 5 entries'])
    expect(violationsOf({
      options: [{ text: '竹子', correct: true }, ...Array.from({ length: 5 }, (_, index) => ({ text: `别的${index}`, correct: false }))],
    })).toEqual(['options needs 2 to 5 entries'])
    expect(violationsOf({ options: [{ text: ' ', correct: true }, { text: '肉', correct: false }] })).toEqual(['options[0].text must not be blank'])
    expect(violationsOf({ options: [{ text: '长'.repeat(CARD_OPTION_CHARS + 1), correct: true }, { text: '肉', correct: false }] }))
      .toEqual([`options[0].text is longer than ${CARD_OPTION_CHARS} characters`])
    expect(violationsOf({ options: [{ text: '竹子', correct: true }, { text: '竹子', correct: false }] })).toEqual(['options must not repeat an answer'])
    // Two options the learner would read as the same words are the same answer, whatever marks or numbers the model put in front.
    expect(violationsOf({ options: [{ text: '北京', correct: true }, { text: '1. 北京', correct: false }] })).toEqual(['options must not repeat an answer'])
    for (const correct of [false, true]) {
      expect(violationsOf({ options: [{ text: '竹子', correct }, { text: '肉', correct }] })).toEqual(['exactly one option must have correct true'])
    }
  })

  it('take for a fill the answers a card accepts, each one short, and an answer listed twice once', () => {
    const fill = { kind: 'fill', options: [] } satisfies Partial<LearningCard>
    expect(violationsOf({ ...fill, question: '', accepted: ['熊猫'] })).toEqual(['question must not be blank'])
    expect(violationsOf({ ...fill, accepted: [' '] })).toEqual(['accepted[0] must not be blank'])
    expect(violationsOf({ ...fill, accepted: ['长'.repeat(CARD_ANSWER_CHARS + 1)] }))
      .toEqual([`accepted[0] is longer than ${CARD_ANSWER_CHARS} characters`])
    // Two spellings of one answer are one answer; the card is shown, and the agent waits out no refusal.
    expect(parseShowCard({ ...fill, question: '熊猫吃什么？', accepted: ['熊猫', ' 熊猫。', 'panda'] }).accepted).toEqual(['熊猫', 'panda'])
  })

  it('ask something of the learner on a card that only offers replies, in its title or in its body', () => {
    const replies = { kind: 'replies', question: '', options: [], explanation: '', chips: ['好'] } satisfies Partial<LearningCard>
    expect(violationsOf({ ...replies, title: '', body: '你现在的基础是什么？' })).toEqual([])
    expect(violationsOf({ ...replies, title: '' })).toEqual(['replies needs a title or a body: what the learner is answering'])
    expect(violationsOf({ ...replies, chips: [] })).toEqual(['replies needs at least one chip'])
  })

  it('keep the parts every card has within their lengths, and its replies short and different', () => {
    expect(violationsOf({ title: '长'.repeat(CARD_TITLE_CHARS + 1) })).toEqual([`title is longer than ${CARD_TITLE_CHARS} characters`])
    expect(violationsOf({ question: '长'.repeat(CARD_QUESTION_CHARS + 1) })).toEqual([`question is longer than ${CARD_QUESTION_CHARS} characters`])
    expect(violationsOf({ explanation: '长'.repeat(CARD_EXPLANATION_CHARS + 1) }))
      .toEqual([`explanation is longer than ${CARD_EXPLANATION_CHARS} characters`])
    expect(violationsOf({ chips: Array.from({ length: 7 }, (_, index) => `回应${index}`) })).toEqual(['chips needs at most 6 entries'])
    expect(violationsOf({ chips: [' ', '好'] })).toEqual(['chips[0] must not be blank'])
    expect(violationsOf({ chips: ['长'.repeat(CARD_CHIP_CHARS + 1)] })).toEqual([`chips[0] is longer than ${CARD_CHIP_CHARS} characters`])
    expect(violationsOf({ chips: ['好', '好'] })).toEqual(['chips must not repeat a reply'])
  })

  it('take for a code card a task in its title or in its body, and starter code within a length', () => {
    const bare = { kind: 'code', title: '', question: '', options: [], accepted: [], explanation: '', chips: [] } satisfies Partial<LearningCard>
    expect(violationsOf({ ...bare, body: '写一行代码，打印出 hello。' })).toEqual([])
    expect(violationsOf({ ...bare, title: ' ', body: '' })).toEqual(['code needs a title or a body: what the learner writes'])
    expect(violationsOf({ ...bare, title: '打印 hello', starter: '长'.repeat(CARD_STARTER_CHARS + 1) }))
      .toEqual([`starter is longer than ${CARD_STARTER_CHARS} characters`])
    // A language left out, or sent as null, is python; one named is kept.
    expect(parseShowCard({ kind: 'code', body: '打印 hello', language: null })).toMatchObject({ kind: 'code', language: 'python', starter: '' })
    expect(parseShowCard({ kind: 'code', body: '打印 hello', language: 'javascript' }).language).toBe('javascript')
  })

  it('compare answers without case, spaces, or punctuation, keeping the dot of a number', () => {
    expect(normalizeCardAnswer('  Panda   Bear。 ')).toBe('pandabear')
    const fill: LearningCard = { ...PARSED, kind: 'fill', options: [], accepted: ['熊猫', 'panda'] }
    expect(fillVerdict(fill, ' PANDA。')).toBe(true)
    expect(fillVerdict(fill, ' 熊猫 ')).toBe(true)
    expect(fillVerdict(fill, '竹子')).toBe(false)
    // How an answer is written is not what it says: full-width or half-width, an ellipsis in either spelling,
    // a comma or a full stop between its clauses.
    expect(normalizeCardAnswer('先……再来')).toBe(normalizeCardAnswer('先... 再来'))
    expect(fillVerdict({ ...fill, accepted: ['３块', '一半，再一半。'] }, '3 块')).toBe(true)
    expect(fillVerdict({ ...fill, accepted: ['一半，再一半。'] }, '一半。再一半')).toBe(true)
    // A dot between two digits is part of a number.
    expect(fillVerdict({ ...fill, accepted: ['1.5'] }, '15')).toBe(false)
    expect(fillVerdict({ ...fill, accepted: ['1.5'] }, '１.５')).toBe(true)
    // A card that lists no answer leaves the judging to the agent.
    expect(fillVerdict({ ...fill, accepted: [] }, '竹子')).toBeNull()
  })

  it('carry a run to the agent as the learner wrote it: how it ended, and what it printed', () => {
    const run: LearningCodeRun = { language: 'python', code: 'print(1)', exitCode: 0, timedOut: false, stdout: '1\n', stderr: '', durationMs: 1234 }
    const said = codeRunTurn(run)
    // The first line and the two labels are what the walkthrough's scripted model reads a handed-in run by.
    expect(said.startsWith('我在卡片里写了代码，运行结果如下。\n')).toBe(true)
    expect(said).toContain('我写的代码（python）：\n    print(1)\n')
    // How the run ended is said as the page's status line says it: the exit status stays out of the learner's words.
    expect(said).toContain('运行完了，用时 1.2 秒。')
    expect(said).toContain('标准输出：\n    1')
    // The conversation shows the turn as it is written: no fence mark reaches the page.
    expect(said).not.toContain('```')
    // Nothing went to standard error: that stream is left out.
    expect(said).not.toContain('标准错误')
    expect(codeRunTurn({ ...run, stdout: '', stderr: 'boom' })).toContain('标准错误：\n    boom')
    // A run that printed nothing says so; one that was stopped, or could not start, says that in place of a status.
    expect(codeRunTurn({ ...run, stdout: '', stderr: '' })).toContain('标准输出：\n（没有输出）')
    expect(codeRunTurn({ ...run, exitCode: null, timedOut: true })).toContain('运行超时，已经停了。')
    expect(codeRunTurn({ ...run, exitCode: null })).toContain('代码没能运行。')
    // A run that ended in an error says how long it took as well, without the exit status.
    const failed = codeRunTurn({ ...run, exitCode: 3 })
    expect(failed).toContain('程序出错了，用时 1.2 秒。')
    expect(failed).not.toContain('退出码')
    expect(failed).not.toContain('运行完了')
  })

  it('judge a choice by the option the learner picked', () => {
    expect(choiceVerdict(PARSED, '竹子')).toBe(true)
    expect(choiceVerdict(PARSED, ' 肉 ')).toBe(false)
    // An answer that is no option of the card names nothing to judge.
    expect(choiceVerdict(PARSED, '鱼')).toBeNull()
    // The page sends the option as one line of plain words: a mark the model wrote around it is no part of the answer.
    const marked: LearningCard = { ...PARSED, options: [{ text: '**竹子**', correct: true }, { text: '`肉`', correct: false }] }
    expect(choiceVerdict(marked, '竹子')).toBe(true)
    expect(choiceVerdict(marked, '肉')).toBe(false)
    // Words that differ by more than a mark are still another option.
    expect(choiceVerdict(marked, '竹子粉')).toBeNull()
    // An option the model numbered or linked is answered by the words the page shows for it.
    const numbered: LearningCard = { ...PARSED, options: [{ text: '1. 北京', correct: true }, { text: '[上海](https://example.com)', correct: false }] }
    expect(choiceVerdict(numbered, '北京')).toBe(true)
    expect(choiceVerdict(numbered, '上海')).toBe(false)
  })
})

describe('cards in a conversation', () => {
  it('ends a tutoring turn with a card, judges the answer the learner gives it, and hands the answer to the tutor', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      expect(h.service.cardAnswers(session)).toEqual([])
      const card = await showsCard(h, session, CHOICE)
      expect(await storedCards(h)).toEqual([{ id: card, kind: 'choice', answer: null, correct: null }])
      // A wrong option is judged on the page at once; the tutor hears the answer as the learner's turn.
      expect(await h.service.answerCard(card, '肉', signal())).toEqual({ callId: card, answer: '肉', correct: false })
      await h.idle()
      expect(lastUserText(h, session)).toContain('肉')
      // The verdict the page shows reaches the tutor ahead of the answer.
      expect(verdictNotes(h, session)).toEqual([cardVerdictNote(true, false)])
      expect(h.service.cardAnswers(session)).toEqual([{ callId: card, answer: '肉', correct: false }])
      expect(await storedCards(h)).toEqual([{ id: card, kind: 'choice', answer: '肉', correct: 0 }])
      // The first answer is the one kept: a second neither replaces it nor wakes the tutor again.
      const heard = requestsOf(h, session).length
      expect(await h.service.answerCard(card, '竹子', signal())).toEqual({ callId: card, answer: '肉', correct: false })
      expect(requestsOf(h, session)).toHaveLength(heard)
    } finally {
      await h.close()
    }
  })

  it('refuses a pass that files the wrong option the learner last picked, until they answer again', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const record = (content: string, outcome: 'pass' | 'fail') =>
        h.service.recordEvidence(session, { concept: '熊猫吃什么', evidenceType: 'recall', content, outcome, criteria: [0] })
      const wrong = 'the learner picked a wrong option for their last answer: record it with outcome "fail", and let them try again before a pass'
      const card = await showsCard(h, session, { ...CHOICE, options: [{ text: '竹子', correct: true }, { text: '吃肉', correct: false }] })
      await h.service.answerCard(card, '吃肉', signal())
      await h.idle()
      // The page judged the pick wrong: a pass that quotes it is refused, and the tutor reads why.
      expect(() => { record('他选的是「吃肉」', 'pass') }).toThrow(refused([wrong]))
      // The pick is worth a fail, and the tutor's words about something else are no quote of it.
      expect(record('吃肉', 'fail')).toMatchObject({ coveredCriteria: [], pendingCriteria: [0, 1] })
      expect(record('它是一张表', 'pass')).toMatchObject({ coveredCriteria: [0] })
      // The learner answers the next question right: the wrong pick before it is no longer their last answer.
      const next = await showsCard(h, session, CHOICE)
      await h.service.answerCard(next, '竹子', signal())
      await h.idle()
      expect(() => { record('吃肉', 'pass') }).not.toThrow()
      // An answer of one character is in too many sentences to be a quote of it: a pass that holds it is not held back.
      const brief = await showsCard(h, session, {
        ...CHOICE, title: '对错', question: '熊猫吃肉吗？', options: [{ text: '对', correct: false }, { text: '错', correct: true }],
      })
      await h.service.answerCard(brief, '对', signal())
      await h.idle()
      expect(() => { record('不对', 'pass') }).not.toThrow()
    } finally {
      await h.close()
    }
  })

  it('judges a fill by the answers it accepts, and leaves one that lists none to the tutor', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const exact = await showsCard(h, session, {
        kind: 'fill', question: '熊猫的英文单词是什么？', accepted: ['panda', '熊猫'], explanation: 'panda 就是熊猫。',
      })
      expect(await h.service.answerCard(exact, ' PANDA。 ', signal())).toEqual({ callId: exact, answer: ' PANDA。 ', correct: true })
      await h.idle()
      expect(verdictNotes(h, session)).toEqual([cardVerdictNote(false, true)])
      // A fill the page leaves to the tutor carries no verdict to it: the one request holds the earlier note alone.
      const judged = await showsCard(h, session, { kind: 'fill', question: '用一句话说说变量是什么。' })
      expect(await h.service.answerCard(judged, '装值的盒子。', signal())).toEqual({ callId: judged, answer: '装值的盒子。', correct: null })
      await h.idle()
      expect(verdictNotes(h, session)).toHaveLength(1)
      expect(lastUserText(h, session)).toContain('装值的盒子。')
      expect(h.service.cardAnswers(session)).toEqual([
        { callId: exact, answer: ' PANDA。 ', correct: true }, { callId: judged, answer: '装值的盒子。', correct: null },
      ])
    } finally {
      await h.close()
    }
  })

  it('refuses an answer no card takes, and stores none of them', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const card = await showsCard(h, session, CHOICE)
      // An explanation takes no answer: its replies go to the conversation as the learner's words.
      const explain = await showsCard(h, session, { kind: 'explain', title: '变量', body: '名字里的值可以变。', chips: ['继续'] })
      const heard = requestsOf(h, session).length
      await expect(h.service.answerCard(brandString<CardId>('call-nobody'), '竹子', signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      await expect(h.service.answerCard(explain, '继续', signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      for (const answer of ['   ', '长'.repeat(CARD_ANSWER_CHARS + 1), '鱼']) {
        await expect(h.service.answerCard(card, answer, signal())).rejects.toMatchObject({ code: 'learning/bad-answer' })
      }
      expect(h.service.cardAnswers(session)).toEqual([])
      expect(requestsOf(h, session)).toHaveLength(heard)
      const cancelled = new AbortController()
      cancelled.abort()
      await expect(h.service.answerCard(card, '竹子', cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
    } finally {
      await h.close()
    }
  })

  it('shows a question of the goal dialogue as a card that takes no answer of its own', async () => {
    const h = await startLearning()
    try {
      h.model.replies.goal.push(() => callsTool('show_card', REPLIES), () => says('这一句模型还没说。'))
      const dialogue = await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
      await h.idle()
      // The card ended the turn: the model's next reply is still waiting.
      expect(h.model.replies.goal).toHaveLength(1)
      const [card] = await storedCards(h)
      expect(card).toMatchObject({ kind: 'replies', answer: null, correct: null })
      expect(h.service.cardAnswers(dialogue)).toEqual([])
      await expect(h.service.answerCard(brandString<CardId>(card?.id ?? ''), '会一点', signal()))
        .rejects.toMatchObject({ code: 'learning/no-card' })
    } finally {
      await h.close()
    }
  })

  it('stores no card for a conversation the learner does not read, or whose step is gone', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const card = brandString<CardId>('call-out-of-turn')
      const outside = 'show_card runs only in a conversation the learner reads'
      expect(() => { h.service.showCard(SessionId('session-nobody'), PARSED, card) }).toThrow(refused([outside]))
      const decision = decideRequests(h)[0]?.sessionId
      if (decision === undefined) throw new Error('no decision ran')
      expect(() => { h.service.showCard(decision, PARSED, card) }).toThrow(refused([outside]))
      expect(await storedCards(h)).toEqual([])
      h.service.showCard(session, PARSED, card)
      expect(await storedCards(h)).toEqual([{ id: card, kind: 'choice', answer: null, correct: null }])
      // A tutoring conversation whose step was lost is no longer tutoring.
      const db = await rawRecords(h)
      const row = db.prepare('SELECT action_id FROM learning_sessions WHERE dsh_session_id = ?').get(session)
      const actionId = row === undefined ? undefined : row.action_id
      if (typeof actionId !== 'string') throw new Error('the conversation is tied to no step')
      db.prepare('DELETE FROM actions WHERE id = ?').run(actionId)
      db.close()
      expect(() => { h.service.showCard(session, PARSED, card) }).toThrow(expect.objectContaining({ code: 'LEARNING_NOT_FOUND' }))
    } finally {
      await h.close()
    }
  })

  it('forgets the cards with every other learning record', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const card = await showsCard(h, session, CHOICE)
      await h.service.answerCard(card, '竹子', signal())
      await h.idle()
      await h.service.clearData(signal())
      expect(await storedCards(h)).toEqual([])
      expect(h.service.cardAnswers(session)).toEqual([])
      await expect(h.service.answerCard(card, '竹子', signal())).rejects.toMatchObject({ code: 'learning/no-card' })
    } finally {
      await h.close()
    }
  })

  it('brings the cards of a started step back with a backup, answered as they were', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const answered = await showsCard(h, session, CHOICE)
      await h.service.answerCard(answered, '竹子', signal())
      await h.idle()
      const waiting = await showsCard(h, session, CHOICE)
      const backup = h.service.exportData()
      expect(backup.cards.map(card => [card.callId, card.answer, card.dshSessionId])).toEqual([[answered, '竹子', session], [waiting, null, session]])
      await h.service.restoreData(backup, signal())
      // The cards hang on the conversation record the restore rebuilt, and still take the answer they were waiting for.
      expect(h.service.cardAnswers(session)).toEqual([{ callId: answered, answer: '竹子', correct: true }])
      h.model.replies.teach.push(() => says('竹子是主食。'))
      expect(await h.service.answerCard(waiting, '肉', signal())).toEqual({ callId: waiting, answer: '肉', correct: false })
      await h.idle()
      expect(h.service.cardAnswers(session)).toEqual([
        { callId: answered, answer: '竹子', correct: true }, { callId: waiting, answer: '肉', correct: false },
      ])
      expect(await storedCards(h)).toEqual([
        { id: answered, kind: 'choice', answer: '竹子', correct: 1 }, { id: waiting, kind: 'choice', answer: '肉', correct: 0 },
      ])
    } finally {
      await h.close()
    }
  })

  it('stores the card after a proposed goal change without its replies, and tells the tutor the goal is unchanged', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      // The tutor proposes a goal change and ends the same turn with a card that offers replies.
      const before = requestsOf(h, session).length
      h.model.replies.teach.push(() => callsTool('propose_goal_change', {
        title: '学会处理表格', description: '只学读表。', reason: '用户说范围太大。', reuseAnalysis: '',
      }), () => callsTool('show_card', { ...REPLIES, title: '要不要把范围缩小一点？' }))
      const agent = h.agent(session)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('范围太大了。'))
      await h.idle()
      // The note reached the model before it wrote the rest of that turn.
      expect(requestsOf(h, session)).toHaveLength(before + 2)
      expect(JSON.stringify(requestsOf(h, session).at(-1)?.messages)).toContain(GOAL_CHANGE_PROPOSED_NOTE)
      expect(h.service.read().goalProposal).toMatchObject({ kind: 'revise', title: '学会处理表格' })
      // Whether the goal changes is settled on the page: the card offers no reply that would settle nothing.
      const cleared = await chipsOf(h)
      expect(cleared.at(-1)).toEqual([])
      // The next card keeps its replies.
      await showsCard(h, session, CHOICE)
      expect((await chipsOf(h)).at(-1)).toEqual(['继续'])
    } finally {
      await h.close()
    }
  })

  it('run the code the learner writes on a code card, and tell the tutor only when they hand it in', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const card = await showsCard(h, session, CODE)
      const heard = requestsOf(h, session).length
      // A run reaches no model: the learner may run as often as they like, and each run says how it ended.
      const hello = await h.service.runCode(card, 'print("hello")', signal())
      expect(hello).toMatchObject({ language: 'python', code: 'print("hello")', exitCode: 0, timedOut: false, stdout: 'hello\n', stderr: '' })
      const failing = 'import sys\nsys.stderr.write("boom")\nsys.exit(3)'
      const failed = await h.service.runCode(card, failing, signal())
      expect(failed).toMatchObject({ code: failing, exitCode: 3, timedOut: false, stdout: '', stderr: 'boom' })
      expect(requestsOf(h, session)).toHaveLength(heard)
      // Handing in: the last code and what its run printed reach the tutor as the learner's turn, and stay with the card.
      const handed = await h.service.submitCode(card, signal())
      await h.idle()
      expect(handed).toMatchObject({ callId: card, answer: failing, correct: null, run: { code: failing, exitCode: 3 } })
      const said = lastUserText(h, session)
      expect(said).toContain('sys.exit(3)')
      expect(said).toContain('boom')
      expect(said).toContain('程序出错了，用时')
      expect(said).not.toContain('退出码')
      expect(h.service.cardAnswers(session)).toMatchObject([{ callId: card, answer: failing, correct: null, run: { exitCode: 3, stderr: 'boom' } }])
      // Handed in once, the card is closed: it takes no more runs, and a repeated hand-in is the first one again.
      await expect(h.service.runCode(card, 'print("again")', signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      expect(await h.service.submitCode(card, signal())).toEqual(handed)
      // A hand-in kept without its run, as a damaged row may be, still answers as the code that was handed in.
      const db = await rawRecords(h)
      db.prepare('UPDATE learning_cards SET run = NULL WHERE id = ?').run(card)
      db.close()
      expect(await h.service.submitCode(card, signal())).toEqual({ callId: card, answer: failing, correct: null })
      expect(requestsOf(h, session)).toHaveLength(heard + 1)
    } finally {
      await h.close()
    }
  })

  it('stop a run at the time limit, and say so', async () => {
    const h = await startLearning({ config: { codeTimeoutSeconds: 1 } })
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const card = await showsCard(h, session, CODE)
      const run = await h.service.runCode(card, 'import time\ntime.sleep(6)', signal())
      expect(run).toMatchObject({ exitCode: null, timedOut: true, stdout: '', stderr: '' })
      expect(run.durationMs).toBeGreaterThanOrEqual(900)
      expect(run.durationMs).toBeLessThan(5000)
    } finally {
      await h.close()
    }
  })

  it('refuse code that is not the card\'s to run, and a hand-in of code that never ran', async () => {
    const h = await startLearning()
    try {
      const session = (await toFirstStep(h)).sessionId
      if (session === null) throw new Error('the step has no conversation')
      const card = await showsCard(h, session, CODE)
      const other = await showsCard(h, session, CHOICE)
      for (const code of ['   ', 'x'.repeat(CARD_CODE_CHARS + 1)]) {
        await expect(h.service.runCode(card, code, signal())).rejects.toMatchObject({ code: 'learning/bad-code' })
      }
      // A question card is no code card: it neither runs nor hands in code.
      await expect(h.service.runCode(other, 'print(1)', signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      await expect(h.service.submitCode(other, signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      // No card of that id takes code.
      const nobody = brandString<CardId>('call-nobody')
      await expect(h.service.runCode(nobody, 'print(1)', signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      await expect(h.service.submitCode(nobody, signal())).rejects.toMatchObject({ code: 'learning/no-card' })
      // Nothing of this card ran in this server's life.
      await expect(h.service.submitCode(card, signal())).rejects.toMatchObject({ code: 'learning/no-run' })
      const cancelled = new AbortController()
      cancelled.abort()
      await expect(h.service.runCode(card, 'print(1)', cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
      await expect(h.service.submitCode(card, cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
      expect(h.service.cardAnswers(session)).toEqual([])
    } finally {
      await h.close()
    }
  })

  it('keeps the answers across a restart, and brings an answer to a tutor that has gone cold', async () => {
    let session = SessionId('session-unset')
    let answered = brandString<CardId>('call-unset')
    let waiting = brandString<CardId>('call-unset')
    await acrossRestart(
      async (h) => {
        const first = await toFirstStep(h)
        if (first.sessionId === null) throw new Error('the step has no conversation')
        session = first.sessionId
        answered = await showsCard(h, session, CHOICE)
        await h.service.answerCard(answered, '竹子', signal())
        await h.idle()
        waiting = await showsCard(h, session, CHOICE)
      },
      async (h) => {
        expect(h.agent(session)).toBeUndefined()
        expect(h.service.cardAnswers(session)).toEqual([{ callId: answered, answer: '竹子', correct: true }])
        // A card nobody answered reaches its tutor again: the conversation is resumed with its tools and persona.
        h.model.replies.teach.push(() => says('好。'))
        expect(await h.service.answerCard(waiting, '肉', signal())).toEqual({ callId: waiting, answer: '肉', correct: false })
        await h.idle()
        const request = requestsOf(h, session).at(-1)
        expect(JSON.stringify(request?.messages[0])).toContain('nstep:persona')
        expect(lastUserText(h, session)).toContain('肉')
      },
    )
  })
})
