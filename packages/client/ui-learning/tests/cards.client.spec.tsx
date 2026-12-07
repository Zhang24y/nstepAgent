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
import type { CardId, LearningCard, LearningCardAnswer } from '@deepseek-ai/dsh-learning/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { act, cleanup, fireEvent, within } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CardBoard, cardFrom } from '../src/client/card-board.ts'
import { cardFace } from '../src/client/face.ts'
import { LearningCardView } from '../src/client/LearningCard.tsx'
import { en } from '../src/client/locales.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { CHOICE, DIALOGUE, TIME, bench, ok, refused, settle, settled, show, t } from './bench.client.ts'
import type { Bench } from './bench.client.ts'

afterEach(cleanup)

/** The conversation the cards stand in. */
const SESSION = SessionId('session-cards')
const CALL = 'call-1'

/** An explanation, with the replies a learner may send. */
const EXPLAIN: LearningCard = {
  kind: 'explain', title: '变量', body: '名字里的**值**可以变。', question: '', options: [], accepted: [], explanation: '', chips: ['继续', '没听懂'],
}

/** The question the goal dialogue asks, with replies and nothing to read. */
const REPLIES: LearningCard = { kind: 'replies', title: '你现在的基础是什么？', body: '', question: '', options: [], accepted: [], explanation: '', chips: ['没学过'] }

/** A question the learner answers in their own words. */
const FILL: LearningCard = { kind: 'fill', title: '', body: '', question: '用一句话说说变量是什么。', options: [], accepted: [], explanation: '', chips: [] }

/** A choice of three, so that one option is neither the one picked nor the right one. */
const PICK: LearningCard = {
  ...CHOICE, options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }, { text: '鱼', correct: false }],
}

/** The call while its arguments stream in. */
const preparing = (callId = CALL): PreparingToolCall => ({
  phase: 'preparing', callId, name: 'show_card', turn: 1, step: 1, time: Date.parse(TIME), subCalls: [], args: PartialArguments.fromText(''),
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
    see: face.see, reply: face.reply, answer: face.answer, t,
  })
  return { view, container: view.container, session, board }
}

/** The option of a choice, by its text. */
function option(card: Shown, text: string): HTMLButtonElement {
  const button = within(card.container).queryByRole('button', { name: text })
  if (button === null || !(button instanceof HTMLButtonElement)) throw new Error(`no option "${text}"`)
  return button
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
      accepted: ['熊猫'], explanation: '', chips: ['继续'],
    })
    // A list that is no list reads as empty.
    expect(cardFrom(JSON.stringify({ kind: 'fill', options: 5, accepted: {}, chips: '继续' })))
      .toEqual({ kind: 'fill', title: '', body: '', question: '', options: [], accepted: [], explanation: '', chips: [] })
  })
})

describe('the cards of a conversation', () => {
  /** An answer the backend kept. */
  const KEPT: LearningCardAnswer = { callId: brandString<CardId>('call-1'), answer: '竹子', correct: true }

  it('keep what each card took, and tell the cards on screen when it changes', async () => {
    const stored = vi.fn(async () => [KEPT])
    const board = new CardBoard(stored)
    const empty = board.getSnapshot()
    expect(empty).toEqual({ latest: 0, shown: 0, answers: new Map(), sent: new Map(), busy: new Set(), failed: new Set() })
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
    expect(chips.map(chip => chip.textContent)).toEqual(['继续', '没听懂'])
    const [go] = chips
    if (go === undefined) throw new Error('the card offers no reply')
    fireEvent.click(go)
    await settle()
    expect(b.navigation.send).toHaveBeenCalledWith(SESSION, '继续')
    // The reply closes the card: its replies take no more clicks.
    expect(chips.every(chip => chip.hasAttribute('disabled'))).toBe(true)
    expect(b.learning.answerCard).not.toHaveBeenCalled()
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
    expect(within(wrong.container).getByText(said('card.picked', '肉'))).toBeTruthy()
    expect(within(wrong.container).getByText(en['card.wrong'])).toBeTruthy()
    expect(within(wrong.container).getByText(PICK.explanation)).toBeTruthy()
    expect(right.hasAttribute('data-picked')).toBe(false)
    expect(right.hasAttribute('data-right')).toBe(true)
    expect(picked.hasAttribute('data-picked')).toBe(true)
    expect(picked.hasAttribute('data-right')).toBe(false)
    expect(other.hasAttribute('data-picked')).toBe(false)
    expect(other.hasAttribute('data-right')).toBe(false)
    expect(wrong.container.querySelector('[data-correct]')?.getAttribute('data-correct')).toBe('false')
    // The right option: picked, and marked as the answer.
    await kept(true)
    const exact = shown(b, settled('call-right', PICK))
    fireEvent.click(option(exact, '竹子'))
    await settle()
    expect(within(exact.container).getByText(said('card.picked', '竹子'))).toBeTruthy()
    expect(within(exact.container).getByText(en['card.correct'])).toBeTruthy()
    expect(option(exact, '竹子').hasAttribute('data-right')).toBe(true)
    expect(exact.container.querySelector('[data-correct]')?.getAttribute('data-correct')).toBe('true')
    // An answer the backend leaves to the agent says so, and marks no option.
    await kept(null)
    const judged = shown(b, settled('call-judged', PICK))
    fireEvent.click(option(judged, '肉'))
    await settle()
    expect(within(judged.container).getByText(said('card.picked', '肉'))).toBeTruthy()
    expect(within(judged.container).getByText(en['card.judged'])).toBeTruthy()
    expect(judged.container.querySelector('[data-correct]')).toBeNull()
    expect(within(judged.container).getByText(PICK.explanation)).toBeTruthy()
  })

  it('shows the answer a card took before the conversation was opened again', async () => {
    const b = bench()
    b.learning.cardAnswers.mockResolvedValueOnce(ok([{ callId: brandString<CardId>(CALL), answer: '竹子', correct: true }]))
    const card = shown(b, settled(CALL, CHOICE))
    await settle()
    expect(within(card.container).getByText(said('card.picked', '竹子'))).toBeTruthy()
    expect(option(card, '竹子').hasAttribute('data-right')).toBe(true)
    expect(option(card, '竹子').hasAttribute('data-picked')).toBe(true)
    expect(option(card, '肉').hasAttribute('disabled')).toBe(true)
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
