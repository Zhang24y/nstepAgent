// @vitest-environment jsdom
/**
 * Cards: how the view reads a card from its Tool call, what each kind of card shows, and which card takes
 * input; and how the learning model keeps the cards of each conversation.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { PreparingToolCall, StartedToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { CardId, LearningCard, LearningCardAnswer, LearningCodeRun } from '@deepseek-ai/dsh-learning/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { act, cleanup, fireEvent, within } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CardBoard, cardFrom } from '../src/client/card-board.ts'
import { memoryCodeDrafts } from '../src/client/code-drafts.ts'
import { cardFace } from '../src/client/face.ts'
import { LearningCardView } from '../src/client/LearningCard.tsx'
import { en } from '../src/client/locales.ts'
import { codeOf, editorGeometry, isReadOnly, placeholderOf, select, selectionOf, write } from './editor.client.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { CHOICE, CODE, DIALOGUE, PRINT, RUN, TIME, bench, ok, refused, settle, settled, show, t } from './bench.client.ts'
import type { Bench } from './bench.client.ts'

// The code card's editor measures no text in jsdom; see editor.client.ts.
editorGeometry()

/** The conversation the cards stand in. */
const SESSION = SessionId('session-cards')
const CALL = 'call-1'

/** Where the browser keeps the code written on the conversation's first card. */
const DRAFT_KEY = `nstep.learning.code-draft.v1.${SESSION}.${CALL}`

// Each test starts with a browser that kept no code: a draft an earlier test left would open the next card.
afterEach(() => {
  cleanup()
  localStorage.clear()
})

/** An explanation, with the replies a learner may send. */
const EXPLAIN: LearningCard = {
  kind: 'explain', title: '变量', body: '名字里的**值**可以变。', question: '', options: [], accepted: [], explanation: '', chips: ['继续', '没听懂'],
  language: 'python', starter: '',
}

/** The question the goal dialogue asks, with replies and nothing to read. */
const REPLIES: LearningCard = {
  kind: 'replies', title: '你现在的基础是什么？', body: '', question: '', options: [], accepted: [], explanation: '', chips: ['没学过'],
  language: 'python', starter: '',
}

/** A question the learner answers in their own words. */
const FILL: LearningCard = {
  kind: 'fill', title: '', body: '', question: '用一句话说说变量是什么。', options: [], accepted: [], explanation: '', chips: [],
  language: 'python', starter: '',
}

/** A choice of three, so that one option is neither the one picked nor the right one. */
const PICK: LearningCard = {
  ...CHOICE, options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }, { text: '鱼', correct: false }],
}

/** The call while its arguments stream in. */
const preparing = (callId = CALL): PreparingToolCall => ({
  phase: 'preparing', callId, name: 'show_card', turn: 1, step: 1, time: Date.parse(TIME), args: PartialArguments.fromText(''),
})

/** The call once its arguments are complete and its result has not arrived. */
const started = (argsRaw: string, callId = CALL): StartedToolCall => ({ ...preparing(callId), phase: 'start', argsRaw, args: PartialArguments.fromText(argsRaw) })

/** Every stage a card view is handed. */
type Block = PreparingToolCall | StartedToolCall | ToolResultNode

/** The stage of one call, as the card view is handed it: the phase and the block that goes with it. */
type Stage =
  | { readonly phase: 'preparing'; readonly block: PreparingToolCall }
  | { readonly phase: 'start'; readonly block: StartedToolCall }
  | { readonly phase: 'result'; readonly block: ToolResultNode }

/** The stage of one call. */
function stageOf(block: Block): Stage {
  if ('kind' in block) return { phase: 'result', block }
  return block.phase === 'preparing' ? { phase: 'preparing', block } : { phase: 'start', block }
}

/** A rendered card, with the conversation and the session it reads. Its queries look at this card only. */
interface Shown {
  readonly view: RenderResult
  readonly container: HTMLElement
  readonly session: SnapshotStore<SessionSnapshot>
  readonly board: CardBoard
}

/**
 * Show one card as the conversation does, in a conversation that is idle.
 * @param b - the bench.
 * @param block - the call that showed it.
 * @param running - whether the conversation is answering.
 * @returns the rendered card.
 */
function shown(b: Bench, block: Block, running = false): Shown {
  const board = b.model.cards(SESSION)
  const session = createSnapshotStore<SessionSnapshot>({ ...sessionSnapshot(SESSION), running })
  const face = cardFace(b.model, SESSION)
  // The owner share a card never reads, such as the way to open a file, is left out.
  const view = show(LearningCardView, {
    callId: block.callId, toolName: 'show_card', ...stageOf(block), sessionId: SESSION,
    useSession: bindSnapshotSelector(session), useCards: bindSnapshotSelector(board),
    see: face.see, reply: face.reply, answer: face.answer, keep: face.keep, written: face.written, run: face.run, handIn: face.handIn, t,
  })
  return { view, container: view.container, session, board }
}

/** The option of a choice, by its text. */
function option(card: Shown, text: string): HTMLButtonElement {
  const button = within(card.container).queryByRole('button', { name: text })
  if (button === null || !(button instanceof HTMLButtonElement)) throw new Error(`no option "${text}"`)
  return button
}

/** The editor of a code card: the area the learner writes in. */
function editorOf(card: Shown): HTMLElement {
  const editor = within(card.container).getByRole('textbox', { name: en['card.code'] })
  if (!(editor instanceof HTMLElement)) throw new Error('no code editor')
  return editor
}

/** A control of a code card, by its copy: Run, or Hand in to the agent. */
function control(card: Shown, key: 'card.run' | 'card.handIn'): HTMLButtonElement {
  const button = within(card.container).getByRole('button', { name: en[key] })
  if (!(button instanceof HTMLButtonElement)) throw new Error(`no ${key} control`)
  return button
}

/** What a code card says of its run or of its hand-in; empty when it says nothing. */
function statusOf(card: Shown): string {
  return card.container.querySelector('[role="status"]')?.textContent ?? ''
}

/** What a code card shows of what its run printed. */
function printedOf(card: Shown): string | null {
  return card.container.querySelector('[role="region"]')?.textContent ?? null
}

/** The copy of a key with its parameter filled in. */
function said(key: keyof typeof en, answer: string): string {
  return en[key].replace('{answer}', answer)
}

describe('reading a card', () => {
  it('reads what the model sent, and no card from anything else', () => {
    expect(cardFrom(undefined)).toBeNull()
    for (const raw of ['{', '[]', '"竹子"', '{}', '{"kind":"quiz"}']) expect(cardFrom(raw), raw).toBeNull()
    expect(cardFrom(JSON.stringify(CHOICE))).toEqual(CHOICE)
    // A field of the wrong kind reads as left out; an option without a true flag reads as a wrong answer.
    expect(cardFrom(JSON.stringify({
      kind: 'explain', title: 3, options: ['竹子', { text: '肉' }, { text: '鱼', correct: 'yes' }], accepted: [1, '熊猫'], chips: [null, '继续'],
    }))).toEqual({
      kind: 'explain', title: '', body: '', question: '', options: [{ text: '肉', correct: false }, { text: '鱼', correct: false }],
      accepted: ['熊猫'], explanation: '', chips: ['继续'], language: 'python', starter: '',
    })
    // A list that is no list reads as empty.
    expect(cardFrom(JSON.stringify({ kind: 'fill', options: 5, accepted: {}, chips: '继续' })))
      .toEqual({ kind: 'fill', title: '', body: '', question: '', options: [], accepted: [], explanation: '', chips: [], language: 'python', starter: '' })
    // A code card runs python unless the model named a language it can run; its starter is read as it was sent.
    expect(cardFrom(JSON.stringify({ kind: 'code', body: '打印 hello', starter: 'print(1)', language: 'javascript' })))
      .toMatchObject({ kind: 'code', language: 'javascript', starter: 'print(1)' })
    expect(cardFrom(JSON.stringify({ kind: 'code', body: '打印 hello', language: 'go' }))).toMatchObject({ kind: 'code', language: 'python' })
    expect(cardFrom('{"kind":"code","body":"打印 hello"}')).toMatchObject({ kind: 'code', language: 'python', starter: '' })
  })
})

describe('the cards of a conversation', () => {
  /** An answer the backend kept. */
  const KEPT: LearningCardAnswer = { callId: brandString<CardId>('call-1'), answer: '竹子', correct: true }

  it('keep what each card took, and tell the cards on screen when it changes', async () => {
    const stored = vi.fn(async () => [KEPT])
    const board = new CardBoard(stored)
    const empty = board.getSnapshot()
    expect(empty).toEqual({
      latest: 0, shown: 0, answers: new Map(), sent: new Map(), runs: new Map(), busy: new Set(), running: new Set(), failed: new Set(),
      closed: false, verifying: false, deciding: false,
    })
    board.see(20, false)
    const refusedOnly = board.getSnapshot()
    board.see(20, false)
    expect(board.getSnapshot()).toBe(refusedOnly)
    // A card shown before a later call was noted still counts as the newest one shown.
    board.see(19, true)
    expect(board.getSnapshot()).toMatchObject({ latest: 20, shown: 19 })
    board.see(25, true)
    expect(board.getSnapshot()).toMatchObject({ latest: 25, shown: 25 })
    const listener = vi.fn()
    const stop = board.subscribe(listener)
    board.enter('call-1')
    expect(board.getSnapshot().busy.has('call-1')).toBe(true)
    board.settle('call-1', { sent: '继续' })
    expect(board.getSnapshot()).toMatchObject({ busy: new Set(), sent: new Map([['call-1', '继续']]) })
    board.enter('call-2')
    board.fail('call-2')
    expect(board.getSnapshot().failed.has('call-2')).toBe(true)
    // Asking again is a new attempt: the failure is forgotten on the way.
    board.enter('call-2')
    expect(board.getSnapshot().failed.size).toBe(0)
    const heard = listener.mock.calls.length
    stop()
    board.see(30, true)
    expect(listener).toHaveBeenCalledTimes(heard)
    expect(empty).not.toBe(board.getSnapshot())
    await settle()
    expect(stored).toHaveBeenCalledOnce()
    expect(board.getSnapshot().answers.get('call-1')).toEqual(KEPT)
  })

  it('keep what the learner wrote on a code card off the view, and what its runs printed on it', () => {
    const board = new CardBoard(async () => [])
    const before = board.getSnapshot()
    board.keep('call-1', 'print(1)')
    expect(board.draft('call-1')).toBe('print(1)')
    expect(board.draft('call-2')).toBeUndefined()
    // A keystroke changes nothing on screen: the view is the same object.
    expect(board.getSnapshot()).toBe(before)
    board.startRun('call-1')
    expect(board.getSnapshot()).toMatchObject({ busy: new Set(['call-1']), running: new Set(['call-1']) })
    board.endRun('call-1', RUN)
    expect(board.getSnapshot()).toMatchObject({ busy: new Set(), running: new Set(), runs: new Map([['call-1', RUN]]) })
    // A run that did not go through prints nothing new, and the card says so.
    board.startRun('call-1')
    board.endRun('call-1', null)
    expect(board.getSnapshot()).toMatchObject({ running: new Set(), failed: new Set(['call-1']), runs: new Map([['call-1', RUN]]) })
  })

  it('hand what the learner wrote to what keeps it, and take it back once the card is handed in', () => {
    const kept = memoryCodeDrafts()
    const board = new CardBoard(async () => [], kept)
    board.keep('call-1', 'print(1)')
    board.keep('call-2', 'print(2)')
    expect(kept.read('call-1')).toBe('print(1)')
    // A reply closes its card, but is no hand-in: the code stays.
    board.settle('call-2', { sent: '继续' })
    expect(kept.read('call-2')).toBe('print(2)')
    board.settle('call-2', { answer: KEPT })
    expect(kept.read('call-2')).toBeUndefined()
    // A card the backend holds an answer for takes no draft, not even from a write that comes after it.
    board.keep('call-2', 'print(3)')
    expect(kept.read('call-2')).toBeUndefined()
    expect(board.draft('call-1')).toBe('print(1)')
  })

  it('drop the draft of a card the backend holds an answer for, once its answers arrive', async () => {
    const kept = memoryCodeDrafts()
    const board = new CardBoard(async () => [KEPT], kept)
    board.keep('call-1', 'print(1)')
    expect(kept.read('call-1')).toBe('print(1)')
    await settle()
    expect(kept.read('call-1')).toBeUndefined()
  })

  it('run a code card through the backend, and hand its code in', async () => {
    const b = bench()
    await b.model.runCardCode(SESSION, CALL, PRINT)
    expect(b.learning.runCode).toHaveBeenCalledExactlyOnceWith(CALL, PRINT)
    expect(b.model.cards(SESSION).getSnapshot().runs.get(CALL)).toMatchObject({ code: PRINT, stdout: 'hello\n' })
    await b.model.handInCode(SESSION, CALL)
    expect(b.learning.submitCode).toHaveBeenCalledExactlyOnceWith(CALL)
    expect(b.model.cards(SESSION).getSnapshot().answers.get(CALL)).toMatchObject({ callId: CALL, answer: PRINT, correct: null })
  })

  it('show the answer given on the page over the one the backend kept, when it arrives first', async () => {
    let release: (answers: LearningCardAnswer[]) => void = () => {}
    const board = new CardBoard(() => new Promise<LearningCardAnswer[]>((resolve) => { release = resolve }))
    const later: LearningCardAnswer = { ...KEPT, answer: '肉', correct: false }
    board.settle('call-1', { answer: later })
    release([KEPT])
    await settle()
    expect(board.getSnapshot().answers.get('call-1')).toEqual(later)
  })

  it('leave every card unanswered when the stored answers cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const board = new CardBoard(() => Promise.reject(new Error('offline')))
    await settle()
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]?.[0]).toContain('The answers of this conversation’s cards could not be read')
    error.mockRestore()
    expect(board.getSnapshot().answers.size).toBe(0)
  })

  it('belong to one conversation each, and carry the writes of its cards', async () => {
    const b = bench()
    expect(b.model.cards(SESSION)).toBe(b.model.cards(SESSION))
    await settle()
    expect(b.learning.cardAnswers).toHaveBeenCalledExactlyOnceWith(SESSION)
    await b.model.replyCard(SESSION, CALL, '继续')
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, '继续')
    expect(b.model.cards(SESSION).getSnapshot().sent.get(CALL)).toBe('继续')
    await b.model.answerCard(SESSION, CALL, '竹子')
    expect(b.learning.answerCard).toHaveBeenCalledWith(CALL, '竹子')
    expect(b.model.cards(SESSION).getSnapshot().answers.get(CALL)).toEqual({ callId: CALL, answer: '竹子', correct: true })
    expect(b.model.cards(SESSION).getSnapshot().busy.size).toBe(0)
  })

  it('report a reply the conversation did not take and an answer that did not go through, and leave the card open', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const b = bench()
    b.navigation.send.mockRejectedValueOnce(new Error('no scope'))
    await b.model.replyCard(SESSION, CALL, '继续')
    b.learning.answerCard.mockResolvedValueOnce(refused('learning/no-card', 'gone'))
    await b.model.answerCard(SESSION, CALL, '竹子')
    b.learning.answerCard.mockRejectedValueOnce(new Error('offline'))
    await b.model.answerCard(SESSION, CALL, '竹子')
    // A conversation whose stored answers the backend refuses starts with none, and says nothing to the learner.
    b.learning.cardAnswers.mockResolvedValueOnce(refused('learning/no-card', 'gone'))
    const elsewhere = b.model.cards(DIALOGUE)
    await settle()
    expect(error).toHaveBeenCalledTimes(3)
    error.mockRestore()
    expect(b.model.cards(SESSION).getSnapshot().failed.has(CALL)).toBe(true)
    expect(elsewhere.getSnapshot().answers.size).toBe(0)
  })
})

describe('a code card', () => {
  it('opens with the code the card starts with, and keeps what the learner wrote when it leaves the screen, or the page', () => {
    const b = bench()
    const first = shown(b, settled(CALL, CODE))
    expect(within(first.container).getByText(CODE.title)).toBeTruthy()
    expect(within(first.container).getByText(CODE.body)).toBeTruthy()
    expect(codeOf(editorOf(first))).toBe(PRINT)
    // A card nobody wrote on keeps nothing.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    write(editorOf(first), 'print("hi")')
    expect(codeOf(editorOf(first))).toBe('print("hi")')
    expect(localStorage.getItem(DRAFT_KEY)).toBe('print("hi")')
    cleanup()
    // The code is the conversation's, not the card's: a card that leaves the screen and comes back shows it again.
    const again = shown(b, settled(CALL, CODE))
    expect(codeOf(editorOf(again))).toBe('print("hi")')
    // The browser keeps it too: with the page opened again, the card starts from what was written.
    const reopened = shown(bench(), settled(CALL, CODE))
    expect(codeOf(editorOf(reopened))).toBe('print("hi")')
    // A card that starts blank names the place the code goes.
    const blank = shown(b, settled('call-blank', { ...CODE, starter: '' }))
    expect(codeOf(editorOf(blank))).toBe('')
    expect(placeholderOf(editorOf(blank))).toBe(en['card.codePlaceholder'])
  })

  it('runs the code on the spot, shows what it printed, and hands it in only once it ran', async () => {
    const b = bench()
    let finishRun: (answer: ReturnType<typeof ok<LearningCodeRun>>) => void = () => {}
    b.learning.runCode.mockImplementationOnce(() => new Promise((resolve) => { finishRun = resolve }))
    const card = shown(b, settled(CALL, CODE))
    // Nothing ran yet: there is nothing for the agent to judge.
    expect(control(card, 'card.handIn').disabled).toBe(true)
    expect(printedOf(card)).toBeNull()
    fireEvent.click(control(card, 'card.run'))
    expect(b.learning.runCode).toHaveBeenCalledExactlyOnceWith(CALL, PRINT)
    // While the code runs, the card says so and takes no second run.
    expect(statusOf(card)).toBe(en['card.running'])
    expect(control(card, 'card.run').disabled).toBe(true)
    await act(async () => { finishRun(ok(RUN)) })
    expect(printedOf(card)).toBe(`${en['card.output']}hello\n`)
    expect(statusOf(card)).toBe(en['card.runDone'].replace('{seconds}', '0.1'))
    expect(control(card, 'card.handIn').disabled).toBe(false)
    // Code changed since the last run is not what the agent would judge.
    write(editorOf(card), 'print("bye")')
    expect(control(card, 'card.handIn').disabled).toBe(true)
    // What the learner wrote is the browser's to keep until the card is handed in.
    expect(localStorage.getItem(DRAFT_KEY)).toBe('print("bye")')
    fireEvent.click(control(card, 'card.run'))
    await settle()
    let finishHandIn: (answer: ReturnType<typeof ok<LearningCardAnswer>>) => void = () => {}
    b.learning.submitCode.mockImplementationOnce(() => new Promise((resolve) => { finishHandIn = resolve }))
    fireEvent.click(control(card, 'card.handIn'))
    expect(b.learning.submitCode).toHaveBeenCalledExactlyOnceWith(CALL)
    expect(statusOf(card)).toBe(en['card.handingIn'])
    expect(control(card, 'card.run').disabled).toBe(true)
    await act(async () => { finishHandIn(ok({ callId: brandString<CardId>(CALL), answer: 'print("bye")', correct: null })) })
    // Handed in: the card is closed, shows the code as handed in, and says so.
    expect(codeOf(editorOf(card))).toBe('print("bye")')
    expect(isReadOnly(editorOf(card))).toBe(true)
    expect(control(card, 'card.run').disabled).toBe(true)
    expect(control(card, 'card.handIn').disabled).toBe(true)
    expect(statusOf(card)).toBe(en['card.handedIn'])
    // Handed in, the code is the answer the backend keeps: the browser keeps no draft of it, here or after a reload.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    expect(codeOf(editorOf(shown(bench(), settled(CALL, CODE))))).toBe(PRINT)
    expect(card.container.querySelector('[data-nstep-card="code"]')?.hasAttribute('data-open')).toBe(false)
  })

  it('says how a run ended, and what it wrote to standard error', async () => {
    const b = bench()
    const card = shown(b, settled(CALL, CODE))
    const again = async (run: LearningCodeRun): Promise<void> => {
      b.learning.runCode.mockImplementationOnce(async () => ok(run))
      fireEvent.click(control(card, 'card.run'))
      await settle()
    }
    await again({ ...RUN, exitCode: 1, stdout: '', stderr: 'boom' })
    expect(statusOf(card)).toBe(en['card.runFailed'])
    expect(printedOf(card)).toBe(`${en['card.errors']}boom`)
    await again({ ...RUN, exitCode: 0, stdout: 'both\n', stderr: 'and this' })
    expect(printedOf(card)).toBe(`${en['card.output']}both\n${en['card.errors']}and this`)
    await again({ ...RUN, exitCode: null, timedOut: true, stdout: '', stderr: '' })
    expect(statusOf(card)).toBe(en['card.runTimedOut'])
    expect(printedOf(card)).toBe(`${en['card.output']}${en['card.noOutput']}`)
    await again({ ...RUN, exitCode: null, timedOut: false, stdout: '', stderr: '' })
    expect(statusOf(card)).toBe(en['card.runCouldNot'])
  })

  it('says when a run or a hand-in did not go through, and lets the learner try again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const b = bench()
    const card = shown(b, settled(CALL, CODE))
    b.learning.runCode.mockResolvedValueOnce(refused('learning/bad-code', 'not code'))
    fireEvent.click(control(card, 'card.run'))
    await settle()
    b.learning.runCode.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(control(card, 'card.run'))
    await settle()
    // A run that went through leaves a hand-in to refuse.
    fireEvent.click(control(card, 'card.run'))
    await settle()
    b.learning.submitCode.mockResolvedValueOnce(refused('learning/no-run', 'run it first'))
    fireEvent.click(control(card, 'card.handIn'))
    await settle()
    b.learning.submitCode.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(control(card, 'card.handIn'))
    await settle()
    expect(error).toHaveBeenCalledTimes(4)
    error.mockRestore()
    expect(card.container.querySelector('[role="alert"]')?.textContent).toBe(en['card.failed'])
    expect(statusOf(card)).toBe(en['card.runDone'].replace('{seconds}', '0.1'))
  })

  it('indents with Tab, takes the indentation off with Shift+Tab, and leaves the editor with Escape', () => {
    const b = bench()
    const card = shown(b, settled(CALL, CODE))
    const editor = editorOf(card)
    editor.focus()
    select(editor, 6, 6)
    fireEvent.keyDown(editor, { key: 'Tab' })
    // Tab indents the line the caret is on by Python's four spaces, and the caret moves with it.
    expect(codeOf(editor)).toBe('    print("hello")')
    expect(selectionOf(editor)).toEqual([10, 10])
    // Shift+Tab takes one indentation off that line.
    fireEvent.keyDown(editor, { key: 'Tab', shiftKey: true })
    expect(codeOf(editor)).toBe(PRINT)
    // A line with nothing to take off keeps its text: Shift+Tab is left to the browser, as in any field.
    fireEvent.keyDown(editor, { key: 'Tab', shiftKey: true })
    expect(codeOf(editor)).toBe(PRINT)
    // A selection over several lines indents each of them.
    write(editor, 'print(1)\nprint(2)')
    select(editor, 0, 17)
    fireEvent.keyDown(editor, { key: 'Tab' })
    expect(codeOf(editor)).toBe('    print(1)\n    print(2)')
    expect(selectionOf(editor)).toEqual([4, 25])
    fireEvent.keyDown(editor, { key: 'Escape' })
    expect(document.activeElement).not.toBe(editor)
    // A card a newer card passed is read-only: Tab indents nothing there.
    shown(b, settled('call-later', CODE, { seq: 41 }))
    expect(isReadOnly(editor)).toBe(true)
    const before = codeOf(editor)
    fireEvent.keyDown(editor, { key: 'Tab' })
    expect(codeOf(editor)).toBe(before)
  })

  it('lets the learner keep writing and running while the agent answers, but hands nothing in until it is idle', async () => {
    const b = bench()
    const card = shown(b, settled(CALL, CODE), true)
    expect(isReadOnly(editorOf(card))).toBe(false)
    fireEvent.click(control(card, 'card.run'))
    await settle()
    expect(printedOf(card)).toBe(`${en['card.output']}hello\n`)
    expect(control(card, 'card.handIn').disabled).toBe(true)
  })

  it('shows a code card as it was handed in when the conversation is opened again', async () => {
    const b = bench()
    const kept: LearningCardAnswer = { callId: brandString<CardId>(CALL), answer: PRINT, correct: null, run: RUN }
    b.learning.cardAnswers.mockResolvedValue(ok([kept, { callId: brandString<CardId>('call-old'), answer: 'print(1)', correct: null }]))
    const card = shown(b, settled(CALL, CODE))
    const old = shown(b, settled('call-old', CODE))
    await settle()
    expect(codeOf(editorOf(card))).toBe(PRINT)
    expect(isReadOnly(editorOf(card))).toBe(true)
    expect(statusOf(card)).toBe(en['card.handedIn'])
    expect(printedOf(card)).toBe(`${en['card.output']}hello\n`)
    // A hand-in from before runs were kept with them shows the code, and nothing printed.
    expect(codeOf(editorOf(old))).toBe('print(1)')
    expect(printedOf(old)).toBeNull()
  })
})

describe('the card view', () => {
  it('waits while the call streams its arguments, and says when no card can be shown', () => {
    const b = bench()
    const waiting = shown(b, preparing())
    const status = waiting.view.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.getAttribute('aria-label')).toBe(en['card.loading'])
    // A call still streaming its arguments has no place in the conversation yet.
    expect(waiting.board.getSnapshot().latest).toBe(0)
    // A call the tool refused, one whose arguments are cut off, and one whose call left the loaded history.
    for (const block of [settled(CALL, CHOICE, { isError: true }), started('{'), settled('call-3', CHOICE, { call: null })]) {
      const card = shown(b, block)
      expect(card.container.querySelector('[data-nstep-card="none"]')?.textContent).toBe(en['card.unavailable'])
    }
  })

  it('say a card was refused only when no later card of the conversation showed', () => {
    const b = bench()
    const first = shown(b, settled('call-refused', CHOICE, { isError: true, seq: 30 }))
    expect(first.container.querySelector('[data-nstep-card="none"]')?.textContent).toBe(en['card.unavailable'])
    // The agent is told why and corrects the card in the same turn: the refusal then leaves nothing on screen.
    const corrected = shown(b, settled(CALL, CHOICE, { seq: 31 }))
    expect(corrected.container.querySelector('[data-nstep-card="choice"]')).not.toBeNull()
    expect(first.container.textContent).toBe('')
    // A refusal that ends a turn is said: nothing else in the turn tells why there is no card.
    const last = shown(b, settled('call-later', CHOICE, { isError: true, seq: 32 }))
    expect(last.container.querySelector('[data-nstep-card="none"]')?.textContent).toBe(en['card.unavailable'])
  })

  it('shows an explanation, and sends the reply the learner picks as their own message', async () => {
    const b = bench()
    const { view, board } = shown(b, settled(CALL, EXPLAIN))
    expect(board.getSnapshot().latest).toBe(settled(CALL, EXPLAIN).seq)
    expect(view.getByText('变量').tagName).toBe('P')
    expect(view.getByText('值').tagName).toBe('STRONG')
    const chips = within(view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button')
    expect(chips.map(chip => chip.textContent)).toEqual(['继续', '没听懂', en['card.goDeeper'], en['card.coreMechanism']])
    const [go] = chips
    if (go === undefined) throw new Error('the card offers no reply')
    fireEvent.click(go)
    await settle()
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, '继续')
    // The reply closes the card: its replies take no more clicks.
    expect(chips.every(chip => chip.hasAttribute('disabled'))).toBe(true)
    expect(b.learning.answerCard).not.toHaveBeenCalled()
  })

  it('ends an explanation with two replies of its own, which go into the conversation as what the learner said', async () => {
    const b = bench()
    const { view } = shown(b, settled(CALL, { ...EXPLAIN, chips: [] }))
    const group = view.getByRole('group', { name: en['card.chipsLabel'] })
    expect(within(group).getAllByRole('button').map(chip => chip.textContent)).toEqual([en['card.goDeeper'], en['card.coreMechanism']])
    // How many replies there are tells the stylesheet how many share a row.
    expect(group.getAttribute('data-count')).toBe('2')
    fireEvent.click(within(group).getByRole('button', { name: en['card.coreMechanism'] }))
    await settle()
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, en['card.coreMechanism'])
    expect(b.learning.answerCard).not.toHaveBeenCalled()
  })

  it('shows each of those two replies once, in the words of the page, and on an explanation only', () => {
    const b = bench()
    // The agent's reply that repeats one of them is read as what the learner would click, and is left out.
    const repeated = shown(b, settled(CALL, { ...EXPLAIN, chips: [en['card.goDeeper'], `**${en['card.coreMechanism']}**`, '继续'] }))
    const group = repeated.view.getByRole('group', { name: en['card.chipsLabel'] })
    expect(within(group).getAllByRole('button').map(chip => chip.textContent)).toEqual(['继续', en['card.goDeeper'], en['card.coreMechanism']])
    expect(group.getAttribute('data-count')).toBe('3')
    cleanup()
    const longer = shown(b, settled(CALL, { ...EXPLAIN, chips: ['看完了', '继续', '换个例子', '没听懂', '再讲一遍为什么'] }))
    expect(longer.view.getByRole('group', { name: en['card.chipsLabel'] }).getAttribute('data-count')).toBe('7')
    // A question and code wait for what is written on them: the two replies would close them with nothing in its place.
    for (const card of [REPLIES, PICK, FILL, CODE]) {
      cleanup()
      const other = shown(b, settled(CALL, card))
      expect(within(other.container).queryByRole('button', { name: en['card.goDeeper'] })).toBeNull()
      expect(within(other.container).queryByRole('button', { name: en['card.coreMechanism'] })).toBeNull()
    }
  })

  it('shows a question that only offers replies, with nothing to read above it', async () => {
    const b = bench()
    const { view } = shown(b, settled(CALL, REPLIES))
    expect(view.container.querySelector('[data-nstep-card="replies"]')?.textContent).toBe(REPLIES.title + '没学过')
    fireEvent.click(view.getByRole('button', { name: '没学过' }))
    await settle()
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, '没学过')
  })

  it('judges a choice on the page, marking the option picked and the one that was right', async () => {
    const b = bench()
    const kept = async (correct: boolean | null): Promise<void> => {
      b.learning.answerCard.mockImplementationOnce(async (callId, answer) => ok({ callId, answer, correct }))
    }
    // A wrong option: marked as picked, while the right one is marked as the answer.
    await kept(false)
    const wrong = shown(b, settled('call-wrong', PICK))
    const right = option(wrong, '竹子')
    const picked = option(wrong, '肉')
    const other = option(wrong, '鱼')
    fireEvent.click(picked)
    await settle()
    expect(b.learning.answerCard).toHaveBeenCalledWith('call-wrong', '肉')
    expect(within(wrong.container).getByText(en['card.wrong'])).toBeTruthy()
    expect(within(wrong.container).getByText(PICK.explanation)).toBeTruthy()
    expect(right.hasAttribute('data-picked')).toBe(false)
    expect(right.hasAttribute('data-right')).toBe(true)
    expect(picked.hasAttribute('data-picked')).toBe(true)
    expect(picked.hasAttribute('data-right')).toBe(false)
    expect(other.hasAttribute('data-picked')).toBe(false)
    expect(other.hasAttribute('data-right')).toBe(false)
    expect(wrong.container.querySelector('[data-correct]')?.getAttribute('data-correct')).toBe('false')
    // The verdict says the judgment alone: the option picked stays marked above it, and is not quoted again.
    expect(wrong.container.querySelector('[data-correct] p')?.textContent).toBe(en['card.wrong'])
    // The right option: picked, and marked as the answer.
    await kept(true)
    const exact = shown(b, settled('call-right', PICK))
    fireEvent.click(option(exact, '竹子'))
    await settle()
    expect(within(exact.container).getByText(en['card.correct'])).toBeTruthy()
    expect(option(exact, '竹子').hasAttribute('data-right')).toBe(true)
    expect(exact.container.querySelector('[data-correct]')?.getAttribute('data-correct')).toBe('true')
    // An answer the backend leaves to the agent says so, and marks no option.
    await kept(null)
    const judged = shown(b, settled('call-judged', PICK))
    fireEvent.click(option(judged, '肉'))
    await settle()
    expect(within(judged.container).getByText(en['card.judged'])).toBeTruthy()
    expect(judged.container.querySelector('[data-correct]')).toBeNull()
    expect(within(judged.container).getByText(PICK.explanation)).toBeTruthy()
  })

  it('shows a title, an option, and a reply in plain words, and sends the reply as the learner read it', async () => {
    const b = bench()
    b.learning.answerCard.mockImplementationOnce(async (callId, answer) => ok({ callId, answer, correct: true }))
    const card = shown(b, settled(CALL, {
      ...PICK, title: '**小测**：熊猫吃什么？', question: '看图选一选：',
      options: [{ text: '`竹子`', correct: true }, { text: '**肉**', correct: false }, { text: '鱼。', correct: false }],
      chips: ['**继续**', '- 换一道题', '不知道，**先讲讲**'],
    }))
    // No mark the model wrote around a title, an option, or a reply reaches the page.
    expect(card.view.getByText('小测：熊猫吃什么？').tagName).toBe('P')
    expect(within(card.container).getAllByRole('button', { name: '竹子' })).toHaveLength(1)
    expect(within(card.container).queryByRole('button', { name: '`竹子`' })).toBeNull()
    const chips = within(card.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button')
    expect(chips.map(chip => chip.textContent)).toEqual(['继续', '换一道题', '不知道，先讲讲'])
    fireEvent.click(chips[1]!)
    await settle()
    // What goes into the conversation is what the learner read and clicked.
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, '换一道题')
    // An option is answered with the line the learner read: what reaches the conversation as their own words carries no mark.
    cleanup()
    const picked = shown(b, settled('call-pick', {
      ...PICK, options: [{ text: '`竹子`', correct: true }, { text: '**肉**', correct: false }, { text: '鱼', correct: false }],
    }))
    fireEvent.click(within(picked.container).getByRole('button', { name: '肉' }))
    await settle()
    expect(b.learning.answerCard).toHaveBeenCalledWith('call-pick', '肉')
  })

  it('shows no reply that only asks to complete the step: the page completes it by its own button', async () => {
    const b = bench()
    const card = shown(b, settled(CALL, {
      ...PICK, chips: ['**好，完成这一步**', '这一步可以完成了', '点完成这一步', '完成这一步要多久？', '再讲一个例子'],
    }))
    const chips = within(card.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button')
    expect(chips.map(chip => chip.textContent)).toEqual(['完成这一步要多久？', '再讲一个例子'])
  })

  it('shows no reply on a question or a code card that only says the work is done', async () => {
    const b = bench()
    // The answer is written on the question, and code is handed in on its card: a reply that says the work
    // is done would close the card with nothing in its place.
    const question = shown(b, settled(CALL, { ...FILL, chips: ['**写好了**', '画完了，说结果', '第 3 层和第 4 层有点混'] }))
    const replies = within(question.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button')
    expect(replies.map(chip => chip.textContent)).toEqual(['第 3 层和第 4 层有点混'])
    cleanup()
    const code = shown(b, settled(CALL, { ...EXPLAIN, kind: 'code', chips: ['写好了', '运行报错了'] }))
    expect(within(code.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent))
      .toEqual(['运行报错了'])
    // Nor one that says the learner is ready to answer: it closes the question with nothing in its place.
    cleanup()
    const ready = shown(b, settled(CALL, { ...FILL, chips: ['我记得，先答', '想不起来了，再讲一遍'] }))
    expect(within(ready.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent))
      .toEqual(['想不起来了，再讲一遍'])
    // Nor one that says the work is done and doubts it: the answer is still not there. One that carries the
    // answer stays.
    cleanup()
    const unsure = shown(b, settled(CALL, {
      ...FILL, chips: ['我数出来了，但不确定对不对', '想好了，就是不知道对吗', '顺序我记得，但理由说不清', '我数出来了，是 2 个一组', '记不清顺序了'],
    }))
    expect(within(unsure.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent))
      .toEqual(['我数出来了，是 2 个一组', '记不清顺序了'])
    // Nor one that hands over a count of the work and asks the agent to look at it: what was written is still not there.
    // A reply that goes on to give the answer stays.
    cleanup()
    const handed = shown(b, settled(CALL, {
      ...FILL, chips: ['写了两句你看看', '写好了，帮我看看', '画了一段，你帮我看看对不对', '算出来是42', '写的是 panda'],
    }))
    expect(within(handed.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent))
      .toEqual(['算出来是42', '写的是 panda'])
    // A question shown while a verification of the step waits is one the verification asks: it has no reply at
    // all, as each would be an answer the agent wrote. An explanation shown meanwhile keeps its replies.
    cleanup()
    const asked = shown(b, settled(CALL, { ...FILL, chips: ['想不起来了，给点提示', '第 3 层和第 4 层有点混'] }))
    act(() => { asked.board.setVerifying(true) })
    expect(asked.view.queryByRole('group', { name: en['card.chipsLabel'] })).toBeNull()
    cleanup()
    const explaining = shown(b, settled(CALL, { ...EXPLAIN, chips: ['继续'] }))
    act(() => { explaining.board.setVerifying(true) })
    expect(within(explaining.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent))
      .toEqual(['继续', en['card.goDeeper'], en['card.coreMechanism']])
    // On an explanation there is nothing to hand in: a reply that says the reading is done goes on with it.
    cleanup()
    const reading = shown(b, settled(CALL, { ...EXPLAIN, chips: ['看完了', '继续'] }))
    expect(within(reading.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent))
      .toEqual(['看完了', '继续', en['card.goDeeper'], en['card.coreMechanism']])
  })

  it('shows no reply on a card of any kind while a change of the goal waits for the learner, and the replies once it is settled', () => {
    const b = bench()
    const waiting: readonly LearningCard[] = [
      EXPLAIN, REPLIES, { ...FILL, chips: ['装值的盒子。', '想不起来了，给点提示'] }, PICK, { ...CODE, chips: ['不知道从哪开始'] },
    ]
    for (const card of waiting) {
      const shownCard = shown(b, settled(CALL, card))
      const replies = (): (string | null)[] =>
        within(shownCard.view.getByRole('group', { name: en['card.chipsLabel'] })).getAllByRole('button').map(chip => chip.textContent)
      const before = replies()
      expect(before.length).toBeGreaterThan(0)
      // The decision is taken on the status column's card or the Today page's: a reply here would send the agent
      // words that settle nothing.
      act(() => { shownCard.board.setDeciding(true) })
      expect(shownCard.view.queryByRole('group', { name: en['card.chipsLabel'] })).toBeNull()
      // The card itself stays as it was: its body, options, and field are still there to read.
      act(() => { shownCard.board.setDeciding(false) })
      expect(replies()).toEqual(before)
      cleanup()
    }
  })

  it('asks once when the title already carries the question', async () => {
    const b = bench()
    const once = shown(b, settled(CALL, { ...PICK, title: '数一下：★ 在第几线上', question: '★ 在第几线上？' }))
    expect(within(once.container).getAllByText(/第几线上/)).toHaveLength(1)
    // The options are still named by the question, for whoever does not read the title.
    expect(within(once.container).getByRole('list', { name: '★ 在第几线上？' })).toBeTruthy()
    // A question the title does not carry is asked apart.
    cleanup()
    const twice = shown(b, settled(CALL, { ...PICK, title: '小测', question: '看图选一选：' }))
    expect(within(twice.container).getByText('看图选一选：')).toBeTruthy()
  })

  it('shows the answer a card took before the conversation was opened again', async () => {
    const b = bench()
    b.learning.cardAnswers.mockResolvedValueOnce(ok([{ callId: brandString<CardId>(CALL), answer: '竹子', correct: true }]))
    const card = shown(b, settled(CALL, CHOICE))
    await settle()
    expect(option(card, '竹子').hasAttribute('data-right')).toBe(true)
    expect(option(card, '竹子').hasAttribute('data-picked')).toBe(true)
    expect(option(card, '肉').hasAttribute('disabled')).toBe(true)
  })

  it('says of a fill unlike its reference answers that it does not match them, and draws no cross', async () => {
    const b = bench()
    b.learning.answerCard.mockImplementationOnce(async (callId, answer) => ok({ callId, answer, correct: false }))
    const card = shown(b, settled('call-unlike', FILL))
    const input = card.view.getByRole('textbox', { name: FILL.question })
    fireEvent.change(input, { target: { value: '装值的盒子。' } })
    fireEvent.submit(input.closest('form')!)
    await settle()
    // The page compared the words alone; the agent judges the meaning.
    expect(card.view.getByText(said('card.yourAnswer', '装值的盒子。'))).toBeTruthy()
    expect(card.view.getByText(en['card.mismatch'])).toBeTruthy()
    expect(card.view.queryByText(en['card.wrong'])).toBeNull()
    expect(card.container.querySelector('[data-correct="false"] svg')).toBeNull()
  })

  it('takes what the learner writes to a fill, and shows how the page judged it', async () => {
    const b = bench()
    const { view } = shown(b, settled(CALL, FILL))
    const input = view.getByRole('textbox', { name: FILL.question })
    const submit = view.getByRole('button', { name: en['card.submit'] })
    const form = input.closest('form')
    if (form === null) throw new Error('the fill has no form')
    // Nothing written is no answer.
    expect(submit.hasAttribute('disabled')).toBe(true)
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.submit(form)
    expect(b.learning.answerCard).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '装值的盒子。' } })
    expect(submit.hasAttribute('disabled')).toBe(false)
    fireEvent.submit(form)
    await settle()
    expect(b.learning.answerCard).toHaveBeenCalledWith(CALL, '装值的盒子。')
    expect(view.getByText(said('card.yourAnswer', '装值的盒子。'))).toBeTruthy()
    expect(view.getByText(en['card.correct'])).toBeTruthy()
    // A card with no explanation shows none, and no way to answer again.
    expect(view.container.querySelector('[data-correct="true"]')?.childElementCount).toBe(1)
    expect(view.queryByRole('textbox')).toBeNull()
    expect(view.queryByRole('button', { name: en['card.submit'] })).toBeNull()
  })

  it('submits what the learner writes to a fill on Enter, and lets Shift+Enter break the line', async () => {
    const b = bench()
    const { view } = shown(b, settled(CALL, FILL))
    const input = view.getByRole('textbox', { name: FILL.question })
    // Nothing written is no answer, on Enter as on the button.
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(b.learning.answerCard).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '装值的盒子。' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(b.learning.answerCard).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    await settle()
    expect(b.learning.answerCard).toHaveBeenCalledWith(CALL, '装值的盒子。')
  })

  it('takes no input once the step of the conversation is over, whatever the card', () => {
    const b = bench()
    const choice = shown(b, settled(CALL, CHOICE))
    const fill = shown(b, settled('call-fill', FILL))
    const code = shown(b, settled('call-code', { ...EXPLAIN, kind: 'code', chips: ['运行报错了'] }))
    act(() => { choice.board.setClosed(true) })
    expect(option(choice, '竹子').hasAttribute('disabled')).toBe(true)
    expect(option(choice, '继续').hasAttribute('disabled')).toBe(true)
    expect(fill.view.getByRole('textbox', { name: FILL.question }).hasAttribute('disabled')).toBe(true)
    expect(isReadOnly(editorOf(code))).toBe(true)
    expect(option(code, '运行报错了').hasAttribute('disabled')).toBe(true)
    // A step a branch set aside and back on hand: its cards take input again.
    act(() => { choice.board.setClosed(false) })
    expect(option(choice, '竹子').hasAttribute('disabled')).toBe(false)
    expect(fill.view.getByRole('textbox', { name: FILL.question }).hasAttribute('disabled')).toBe(false)
    expect(isReadOnly(editorOf(code))).toBe(false)
  })

  it('lets only the newest card take input, and only while the conversation is idle', () => {
    const b = bench()
    const older = shown(b, settled('call-old', CHOICE))
    const newer = shown(b, settled('call-new', CHOICE, { seq: 41 }))
    expect(option(older, '竹子').hasAttribute('disabled')).toBe(true)
    expect(option(newer, '竹子').hasAttribute('disabled')).toBe(false)
    // The agent answering, or the card's own request on its way, closes the card meanwhile.
    act(() => { newer.session.set({ ...newer.session.getSnapshot(), running: true }) })
    expect(option(newer, '竹子').hasAttribute('disabled')).toBe(true)
    act(() => { newer.session.set({ ...newer.session.getSnapshot(), running: false }) })
    expect(option(newer, '竹子').hasAttribute('disabled')).toBe(false)
    act(() => { newer.board.enter('call-new') })
    expect(option(newer, '竹子').hasAttribute('disabled')).toBe(true)
    expect(option(newer, '竹子').closest('[data-nstep-card]')?.hasAttribute('data-busy')).toBe(true)
    expect(option(older, '继续').hasAttribute('disabled')).toBe(true)
  })

  it('closes a question once one of its replies was sent', async () => {
    const b = bench()
    const card = shown(b, settled(CALL, CHOICE))
    fireEvent.click(within(card.container).getByRole('button', { name: '继续' }))
    await settle()
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, '继续')
    expect(option(card, '竹子').hasAttribute('disabled')).toBe(true)
    expect(option(card, '竹子').hasAttribute('data-right')).toBe(false)
    expect(b.learning.answerCard).not.toHaveBeenCalled()
    expect(card.container.querySelector('[data-correct]')).toBeNull()
  })

  it('takes no input while the call has no result, and leaves a past fill with no way to answer it', () => {
    const b = bench()
    const newest = shown(b, settled('call-new', CHOICE))
    const arriving = shown(b, started(JSON.stringify(CHOICE), 'call-arriving'))
    expect(option(arriving, '竹子').hasAttribute('disabled')).toBe(true)
    const past = shown(b, settled('call-past', FILL, { seq: 20 }))
    expect(within(past.container).getByText(FILL.question)).toBeTruthy()
    expect(within(past.container).queryByRole('textbox')).toBeNull()
    expect(option(newest, '竹子').hasAttribute('disabled')).toBe(false)
  })

  it('says nothing of a part the card left out', () => {
    const b = bench()
    const bare = { ...PICK, title: '', question: '', explanation: '', chips: [] }
    const { view } = shown(b, settled(CALL, bare))
    expect(view.container.querySelector('[data-nstep-card="choice"]')?.childElementCount).toBe(1)
    expect(view.getByRole('button', { name: '竹子' })).toBeTruthy()
    expect(view.queryByRole('group')).toBeNull()
  })

  it('read a question as Markdown, as the body: a model puts the code to read into it', () => {
    const b = bench()
    const { view } = shown(b, settled(CALL, { ...PICK, question: '这段代码打印的是什么？**先猜再选**' }))
    expect(view.getByText('先猜再选').tagName).toBe('STRONG')
  })

  it('read what a card says about an answer as Markdown, as the body', async () => {
    const b = bench()
    const card = shown(b, settled(CALL, { ...PICK, explanation: '`df.columns` 是列名。' }))
    fireEvent.click(option(card, '竹子'))
    await settle()
    expect(within(card.container).getByText('df.columns').tagName).toBe('CODE')
  })

  it('mark inline code with the full-width mark beside it, on the side the mark is on', () => {
    const b = bench()
    const body = shown(b, settled(CALL, {
      ...EXPLAIN, body: '先用`read_excel()`（工作目录里）读表，`merge()`把它们合起来。「`main.py`」是入口，再运行 `python main.py`。\n\n```python\nprint(1)\n```',
    }))
    // L: a comma or a closing bracket before the code, whose blank half comes after it. R: an opening bracket after it.
    const sides = (root: HTMLElement): string[] => [...root.querySelectorAll('code')].map((code) => {
      const mark = (side: string, letter: string): string => (code.hasAttribute(side) ? letter : '')
      return `${code.textContent}=${mark('data-cjk-before', 'L')}${mark('data-cjk-after', 'R')}`
    })
    // Opening marks before the code and closing ones after it keep their blank half on the other side; a code block
    // stands on lines of its own.
    expect(sides(body.container)).toEqual(['read_excel()=R', 'merge()=L', 'main.py=', 'python main.py=', 'print(1)='])
    // A question is Markdown too.
    const question = shown(b, settled('call-2', { ...PICK, question: '，`groupby()` 之后呢？' }))
    expect(sides(question.container)).toEqual(['groupby()=L'])
  })

  it('says when an answer did not go through, and leaves the card to take it again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const b = bench()
    b.learning.answerCard.mockResolvedValueOnce(refused('learning/bad-answer', 'no option of this card'))
    const { view } = shown(b, settled(CALL, CHOICE))
    fireEvent.click(within(view.container).getByRole('button', { name: '肉' }))
    await settle()
    error.mockRestore()
    expect(view.getByRole('alert').textContent).toBe(en['card.failed'])
    expect(within(view.container).getByRole('button', { name: '肉' }).hasAttribute('disabled')).toBe(false)
    expect(view.container.querySelector('[data-correct]')).toBeNull()
  })
})
