/**
 * The cards of one conversation: which card on screen takes input, the answers its question cards
 * took, the replies its cards sent, and what its code cards ran. React-free; the card view reaches a
 * board through the selector hook the renderer binds to it.
 */
import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LearningCard, LearningCardAnswer, LearningCodeRun } from '@deepseek-ai/dsh-learning/types'
import { memoryCodeDrafts, type CodeDraftStore } from './code-drafts.ts'

/** What the cards of one conversation show at once. A new object is published only when something in it changed. */
export interface CardBoardView {
  /** The position of the newest card call in the conversation; a card before it takes no more input. */
  readonly latest: number
  /** The position of the newest call that showed a card; a call the tool refused before it shows nothing. */
  readonly shown: number
  /** The answers the conversation's question cards took, by card. */
  readonly answers: ReadonlyMap<string, LearningCardAnswer>
  /** What each card's replies sent, by card. */
  readonly sent: ReadonlyMap<string, string>
  /** What the last run of each code card produced, by card. */
  readonly runs: ReadonlyMap<string, LearningCodeRun>
  /** The cards whose request is on its way. */
  readonly busy: ReadonlySet<string>
  /** The code cards whose code is running. */
  readonly running: ReadonlySet<string>
  /** The cards whose last request did not go through. */
  readonly failed: ReadonlySet<string>
  /** The step this conversation belongs to is over: no card takes input, whatever its position. */
  readonly closed: boolean
  /** A verification of the step in progress waits for answers: a question shown meanwhile comes without replies. */
  readonly verifying: boolean
  /** A change of the goal waits for the learner's decision in this conversation: every card shown meanwhile comes without replies. */
  readonly deciding: boolean
}

/** What a card's request left behind once it went through. */
export interface CardSettlement {
  /** The reply the learner sent from the card. */
  readonly sent?: string | undefined
  /** The answer the backend kept. */
  readonly answer?: LearningCardAnswer | undefined
}

/** What the card view is handed for the conversation it stands in. */
export interface CardFace {
  /** The conversation's cards. */
  hooks: { cards: HostObservable<CardBoardView> }
  /**
   * Note a card call the conversation shows; the newest on screen is the one that takes input.
   * @param seq - the call's position in the conversation.
   * @param shown - whether the call left a card.
   */
  see: (seq: number, shown: boolean) => void
  /**
   * Send what one of a card's replies says, as the learner's own message.
   * @param callId - the card.
   * @param text - the reply.
   */
  reply: (callId: string, text: string) => void
  /**
   * Give a card the learner's answer.
   * @param callId - the card.
   * @param text - the option the learner picked, or what they wrote.
   */
  answer: (callId: string, text: string) => void
  /**
   * Keep what the learner wrote on a code card, so that the card shows it again when it comes back on screen.
   * @param callId - the card.
   * @param code - the code as the learner wrote it.
   */
  keep: (callId: string, code: string) => void
  /**
   * What the learner last wrote on a code card, from before the card left the screen.
   * @param callId - the card.
   * @returns the code; undefined when the learner wrote nothing on that card yet.
   */
  written: (callId: string) => string | undefined
  /**
   * Run what the learner wrote on a code card.
   * @param callId - the card.
   * @param code - the code as the learner wrote it.
   */
  run: (callId: string, code: string) => void
  /**
   * Hand a code card's code and its last run to the agent.
   * @param callId - the card.
   */
  handIn: (callId: string) => void
}

const NOTHING: CardBoardView = {
  latest: 0, shown: 0, answers: new Map(), sent: new Map(), runs: new Map(), busy: new Set(), running: new Set(), failed: new Set(),
  closed: false, verifying: false, deciding: false,
}

/**
 * The cards of one conversation. The learning model owns one board per conversation.
 */
export class CardBoard implements HostObservable<CardBoardView> {
  private view = NOTHING
  private readonly listeners = new Set<() => void>()
  /**
   * What the learner wrote on each code card, kept off the view: a keystroke re-renders no other card.
   */
  private readonly drafts: CodeDraftStore

  /**
   * @param stored - the answers the backend keeps for the conversation; read once, when the board opens.
   * @param drafts - what keeps the code the learner wrote and did not hand in; the page's memory unless told otherwise.
   */
  constructor(
    private readonly stored: () => Promise<LearningCardAnswer[]>,
    drafts: CodeDraftStore = memoryCodeDrafts(),
  ) {
    this.drafts = drafts
    void this.open()
  }

  /** @returns the current view; the same reference until something in it changes. */
  readonly getSnapshot = (): CardBoardView => this.view

  /**
   * Observe the view.
   * @param listener - called after each published change.
   * @returns unsubscribe.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Note the position of a card call the conversation shows.
   * @param seq - the call's position in the conversation.
   * @param shown - whether the call left a card; the tool refuses some calls, and the agent then shows a corrected card.
   */
  see(seq: number, shown: boolean): void {
    const latest = Math.max(seq, this.view.latest)
    const newest = shown ? Math.max(seq, this.view.shown) : this.view.shown
    if (latest === this.view.latest && newest === this.view.shown) return
    this.publish({ latest, shown: newest })
  }

  /**
   * Say whether the step this conversation belongs to is over. Once it is, no card takes input: a reply or an
   * answer would go into a step that no longer takes them.
   * @param closed - whether the step is over.
   */
  setClosed(closed: boolean): void {
    if (closed === this.view.closed) return
    this.publish({ closed })
  }

  /**
   * Say whether a verification of this conversation's step waits for answers. A question shown meanwhile is one
   * the verification asks: its replies are not shown, as each would be an answer the agent wrote.
   * @param verifying - whether the verification waits.
   */
  setVerifying(verifying: boolean): void {
    if (verifying === this.view.verifying) return
    this.publish({ verifying })
  }

  /**
   * Say whether a change of the goal waits for the learner's decision in this conversation. A card shown meanwhile
   * comes without replies: the decision is taken on the card at the end of the conversation or on the Today page, and a reply would
   * only send the agent words that settle nothing.
   * @param deciding - whether a goal change waits.
   */
  setDeciding(deciding: boolean): void {
    if (deciding === this.view.deciding) return
    this.publish({ deciding })
  }

  /**
   * A card's request is on its way.
   * @param callId - the card.
   */
  enter(callId: string): void {
    const busy = new Set(this.view.busy)
    const failed = new Set(this.view.failed)
    busy.add(callId)
    failed.delete(callId)
    this.publish({ busy, failed })
  }

  /**
   * A card's request went through.
   * @param callId - the card.
   * @param settlement - what it left behind.
   */
  settle(callId: string, settlement: CardSettlement): void {
    const answers = new Map(this.view.answers)
    const sent = new Map(this.view.sent)
    if (settlement.answer !== undefined) {
      answers.set(callId, settlement.answer)
      // The code handed in is the answer the backend keeps; the draft it was written from goes.
      this.drafts.drop(callId)
    }
    if (settlement.sent !== undefined) sent.set(callId, settlement.sent)
    this.publish({ answers, sent, busy: without(this.view.busy, callId) })
  }

  /**
   * Keep what the learner wrote on a code card.
   * @param callId - the card.
   * @param code - the code as the learner wrote it.
   */
  keep(callId: string, code: string): void {
    // A card the backend holds an answer for was handed in: it keeps no draft.
    if (this.view.answers.has(callId)) return
    this.drafts.write(callId, code)
  }

  /**
   * What the learner last wrote on a code card.
   * @param callId - the card.
   * @returns the code; undefined when the learner wrote nothing on that card yet.
   */
  draft(callId: string): string | undefined {
    return this.drafts.read(callId)
  }

  /**
   * The learner set a code card's code running.
   * @param callId - the card.
   */
  startRun(callId: string): void {
    this.publish({
      busy: added(this.view.busy, callId), running: added(this.view.running, callId), failed: without(this.view.failed, callId),
    })
  }

  /**
   * A code card's run ended.
   * @param callId - the card.
   * @param run - what the run printed; null when the request did not go through, which the card then says.
   */
  endRun(callId: string, run: LearningCodeRun | null): void {
    const runs = new Map(this.view.runs)
    if (run !== null) runs.set(callId, run)
    this.publish({
      runs,
      busy: without(this.view.busy, callId),
      running: without(this.view.running, callId),
      failed: run === null ? new Set([...this.view.failed, callId]) : this.view.failed,
    })
  }

  /**
   * A card's request did not go through; the card takes input again.
   * @param callId - the card.
   */
  fail(callId: string): void {
    this.publish({ busy: without(this.view.busy, callId), failed: new Set([...this.view.failed, callId]) })
  }

  /** Take the answers the backend kept. An answer given since the board opened is the one shown. */
  private async open(): Promise<void> {
    let stored: LearningCardAnswer[]
    try {
      stored = await this.stored()
    } catch (error: unknown) {
      // The cards stay usable without their earlier answers: each shows as unanswered.
      console.error('[learning] The answers of this conversation’s cards could not be read:', error)
      return
    }
    const answers = new Map<string, LearningCardAnswer>(stored.map(answer => [answer.callId, answer]))
    for (const [callId, answer] of this.view.answers) answers.set(callId, answer)
    // A card the backend holds an answer for was handed in before the page opened again: what was written on it goes.
    for (const callId of answers.keys()) this.drafts.drop(callId)
    this.publish({ answers })
  }

  private publish(change: Partial<CardBoardView>): void {
    this.view = { ...this.view, ...change }
    notifySubscribers(this.listeners, '[learning] Conversation cards')
  }
}

function without<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set)
  next.delete(value)
  return next
}

function added<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set)
  next.add(value)
  return next
}

const KINDS: readonly string[] = ['explain', 'choice', 'fill', 'replies', 'code']
const LANGUAGES: readonly string[] = ['python', 'javascript', 'bash']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/**
 * Read the card of one Tool call from the arguments the model sent.
 * @param argsRaw - the call's arguments as JSON text.
 * @returns the card, or null when the text is not a card: truncated while streaming, or not what the tool takes.
 * A code card runs python unless the model named a language the card can run.
 */
export function cardFrom(argsRaw: string | undefined): LearningCard | null {
  if (argsRaw === undefined) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(argsRaw)
  } catch (_notJson) {
    // A call still streaming its arguments, or one the model malformed, shows as no card.
    return null
  }
  if (!isRecord(parsed) || typeof parsed.kind !== 'string' || !KINDS.includes(parsed.kind)) return null
  return {
    kind: parsed.kind as LearningCard['kind'],
    title: textOf(parsed.title),
    body: textOf(parsed.body),
    question: textOf(parsed.question),
    options: listOf(parsed.options).flatMap((option: unknown) => isRecord(option) && typeof option.text === 'string'
      ? [{ text: option.text, correct: option.correct === true }]
      : []),
    accepted: listOf(parsed.accepted).filter((item: unknown): item is string => typeof item === 'string'),
    explanation: textOf(parsed.explanation),
    chips: listOf(parsed.chips).filter((item: unknown): item is string => typeof item === 'string'),
    language: typeof parsed.language === 'string' && LANGUAGES.includes(parsed.language)
      ? parsed.language as LearningCard['language']
      : 'python',
    starter: textOf(parsed.starter),
  }
}
