/**
 * A learning backend a spec scripts: the stream the learning model follows, the answer to every write
 * the pages make, the frame's navigation, and the props every learning page takes. The model, the
 * stream carrier, and the renderer's selector hook are the production ones.
 */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindSnapshotSelector, makeTranslate, TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import type { RenderResult } from '@testing-library/react'
import { render } from '@testing-library/react'
import { createElement, type ComponentType, type FunctionComponent } from 'react'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { BrowserFileActions } from '@deepseek-ai/dsh-client-ui-file-actions/src/client/files.ts'
import type { DesktopFileActions } from '@deepseek-ai/dsh-client-ui-file-actions/types'
import type {
  ActionId, BranchId, CardId, CompleteResult, EvidenceId, GapFlagId, GoalId, KnowledgeId,
  LearningAction, LearningBranch, LearningCard, LearningCardAnswer, LearningCodeRun, LearningEvidence, LearningExport, LearningFrame,
  LearningGapFlag, LearningGoalHistory,
  LearningGoal, LearningGoalChange, LearningGoalProposal, LearningKnowledgeItem, LearningPathItem, LearningSnapshot, LearningStepOffer,
} from '@deepseek-ai/dsh-learning/types'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Mock } from 'vitest'
import { vi } from 'vitest'
import { learningFace } from '../src/client/face.ts'
import type { LearningInjected } from '../src/client/face.ts'
import { en } from '../src/client/locales.ts'
import { LearningModel } from '../src/client/model.ts'
import type { LearningNavigation } from '../src/client/model.ts'

/** The namespace's copy, with the shared vocabulary behind it. */
export const t = makeTranslate(en, commonEn)

/** What one remote call resolves to: its answer, or its refusal. */
export type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly details: object } }

/** A remote call's success. */
export function ok<T>(value: T): Answer<T> {
  return { ok: true, value }
}

/** A remote call's refusal. */
export function refused(code: string, message: string): Answer<never> {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * One generation of the learning stream: frames queued are delivered in order until the test ends it,
 * as a lost carrier does, fails it, or the stream cancels the generation.
 */
export class Feed {
  private readonly queue: LearningFrame[] = []
  private waiter: ((result: Promise<IteratorResult<LearningFrame>>) => void) | null = null
  private settled: Promise<IteratorResult<LearningFrame>> | null = null

  /** Queue one frame for the stream's consumer. */
  push(frame: LearningFrame): void {
    const waiter = this.waiter
    if (waiter === null) {
      this.queue.push(frame)
      return
    }
    this.waiter = null
    waiter(Promise.resolve({ value: frame, done: false }))
  }

  /** End the generation cleanly, as a lost carrier does. */
  end(): void {
    this.settle(Promise.resolve({ value: undefined, done: true }))
  }

  /** Fail the generation, as a route that cannot be reached does. */
  fail(error: Error): void {
    this.settle(Promise.reject(error))
  }

  private settle(result: Promise<IteratorResult<LearningFrame>>): void {
    if (this.settled !== null) return
    this.settled = result
    const waiter = this.waiter
    this.waiter = null
    waiter?.(result)
  }

  /**
   * The feed as the backend's stream for one generation.
   * @param signal - the generation's cancellation; a read waiting for a frame rejects when it aborts.
   * @returns the stream the model's carrier reads.
   */
  over(signal: AbortSignal): AsyncIterable<LearningFrame> {
    return {
      [Symbol.asyncIterator]: (): AsyncIterator<LearningFrame> => ({
        next: (): Promise<IteratorResult<LearningFrame>> => {
          if (signal.aborted) return Promise.reject(signal.reason as Error)
          const next = this.queue.shift()
          if (next !== undefined) return Promise.resolve({ value: next, done: false })
          if (this.settled !== null) return this.settled
          return new Promise<IteratorResult<LearningFrame>>((resolve, reject) => {
            const aborted = (): void => {
              this.waiter = null
              reject(signal.reason as Error)
            }
            this.waiter = (result) => {
              signal.removeEventListener('abort', aborted)
              resolve(result)
            }
            signal.addEventListener('abort', aborted, { once: true })
          })
        },
      }),
    }
  }
}

/** When every fixture was recorded. */
export const TIME = '2026-06-01T09:00:00.000Z'
const TIME_MS = Date.parse(TIME)

/** Every write the pages make, as the backend answers it; a spec scripts what it needs. */
export type LearningRemote = ReturnType<typeof learningRemote>

/** The `learning` Remote namespace with every method answering successfully by default. */
export function learningRemote() {
  return {
    follow: vi.fn(),
    sayToGoal: vi.fn(async () => ok(SessionId('session-goal'))),
    confirmGoal: vi.fn(async () => ok(undefined)),
    declineGoal: vi.fn(async () => ok(undefined)),
    startAction: vi.fn(async () => ok(SessionId('session-step'))),
    chooseStep: vi.fn(async () => ok(SessionId('session-step-chosen'))),
    adjustAction: vi.fn(async () => ok(undefined)),
    requestComplete: vi.fn(async () => ok<CompleteResult>({ kind: 'completed' })),
    returnToMainline: vi.fn(async () => ok(undefined)),
    acceptGap: vi.fn(async () => ok(undefined)),
    dismissGap: vi.fn(async () => ok(undefined)),
    selectModel: vi.fn(async () => ok(undefined)),
    pauseGoal: vi.fn(async () => ok(undefined)),
    resumeGoal: vi.fn(async () => ok(undefined)),
    completeGoal: vi.fn(async () => ok(undefined)),
    retryDecision: vi.fn(async () => ok(undefined)),
    exportData: vi.fn(async () => ok<LearningExport>(EMPTY_EXPORT)),
    pastGoals: vi.fn(async () => ok<LearningGoalHistory[]>([])),
    restoreData: vi.fn(async () => ok(undefined)),
    savePreferences: vi.fn(async () => ok(undefined)),
    clearData: vi.fn(async () => ok(undefined)),
    deleteConversations: vi.fn(async () => ok(undefined)),
    // The backend judges every answer right, unless a spec scripts what it keeps.
    answerCard: vi.fn(async (callId: CardId, answer: string) => ok<LearningCardAnswer>({ callId, answer, correct: true })),
    cardAnswers: vi.fn(async () => ok<LearningCardAnswer[]>([])),
    // The backend runs every code well and keeps what was handed in, unless a spec scripts what it does.
    runCode: vi.fn(async (_callId: CardId, code: string) => ok<LearningCodeRun>({
      language: 'python', code, exitCode: 0, timedOut: false, stdout: code === PRINT ? 'hello\n' : '', stderr: '', durationMs: 120,
    })),
    submitCode: vi.fn(async (callId: CardId) => ok<LearningCardAnswer>({ callId, answer: PRINT, correct: null })),
  }
}

/** The code a code card's fixtures open with, and what printing it writes. */
export const PRINT = 'print("hello")'

/** A single-choice question a tutoring turn ended with. */
export const CHOICE: LearningCard = {
  kind: 'choice', title: '小测', body: '', question: '熊猫主食是什么？',
  options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }], accepted: [], explanation: '熊猫几乎只吃竹子。', chips: ['继续'],
  language: 'python', starter: '',
}

/** A code card: a task to write code for, and the code it opens with. */
export const CODE: LearningCard = {
  kind: 'code', title: '打印 hello', body: '写一行代码，打印出 hello。', question: '', options: [], accepted: [], explanation: '',
  chips: ['不知道从哪开始'], language: 'python', starter: PRINT,
}

/** What running the code a code card opens with produces. */
export const RUN: LearningCodeRun = {
  language: 'python', code: PRINT, exitCode: 0, timedOut: false, stdout: 'hello\n', stderr: '', durationMs: 120,
}

/**
 * The settled call that showed a card.
 * @param callId - the call's id, and the card's.
 * @param card - the card the call sent.
 * @param patch - what differs from a call the tool accepted.
 * @returns the call as the conversation holds it.
 */
export function settled(callId: string, card: LearningCard, patch: Partial<ToolResultNode> = {}): ToolResultNode {
  const argsRaw = JSON.stringify(card)
  return {
    kind: 'tool-result', seq: 40, time: TIME_MS, callId, name: 'show_card', args: PartialArguments.fromText(argsRaw),
    call: { name: 'show_card', argsRaw }, callTime: TIME_MS, content: [{ type: 'text', text: '{"recorded":true}' }], isError: false, ...patch,
  }
}

/** An export of an empty store, as a backup file holds it. */
export const EMPTY_EXPORT: LearningExport = {
  format: 'nstep-learning-backup', version: 1, exportedAt: TIME, profile: null, preferences: null,
  goals: [], goalEvents: [], actions: [], knowledge: [], evidence: [], branches: [], gapFlags: [], cards: [],
}

/** The goal the fixtures work on. */
export const GOAL: LearningGoal = {
  id: brandString<GoalId>('goal-1'), title: '学会写自动化脚本', description: '用 Python 处理每天的记录。', aiUnderstanding: '你想用 Python 自动整理每天的记录。',
  status: 'active', version: 1, createdAt: TIME, updatedAt: TIME,
}

/** The first step of the goal. */
export const ACTION: LearningAction = {
  id: brandString<ActionId>('action-1'), goalId: GOAL.id, branchId: null, sequence: 1, actionType: 'learn', title: '读懂一张表',
  summary: '先看懂一张表有几行几列。', tasks: ['数出行数和列数', '指出某个值在哪一格'],
  description: '读表之前，先看懂一张表有几行几列。', rationale: '后面的练习都要读表。', successCriteria: ['能说出一张表有几行几列', '能指出某个值在哪一格'],
  estimatedMinutes: 30, toolTier: 'none', size: 'standard', difficulty: 'moderate', alternatives: [],
  status: 'recommended', verifyFailedCount: 0, sessionId: null, createdAt: TIME, startedAt: null, completedAt: null,
}

/** The same step as the decision proposed it in its other two sizes. */
export const OTHER_SIZES: LearningStepOffer[] = [
  {
    actionType: 'learn', title: '读懂一张表（小步）', summary: '只数出行数。', tasks: ['数出行数'], description: '只数出行数，然后停下。',
    rationale: '想先走一小步的时候选它。', successCriteria: ['能说出一张表有几行'], estimatedMinutes: 15, relatedKnowledge: [], toolTier: 'none',
    size: 'small', difficulty: 'gentle',
  },
  {
    actionType: 'learn', title: '读懂一张表（整段）', summary: '看懂一张表，再读懂两张。', tasks: ['数出行数和列数', '指出值在哪一格', '比较两张表'],
    description: '看懂一张表，再比较两张表。', rationale: '想一次走远一点的时候选它。', successCriteria: ['能说出一张表有几行几列', '能比较两张表'],
    estimatedMinutes: 60, relatedKnowledge: [], toolTier: 'none', size: 'large', difficulty: 'stretch',
  },
]

/** The first step of the goal as the decision proposed it: in three sizes, the standard one recommended. */
export const SIZED: LearningAction = { ...ACTION, alternatives: OTHER_SIZES }

/** A complete learning state, as the backend publishes it; a fixture changes what its test is about. */
export function snapshot(patch: Partial<LearningSnapshot> = {}): LearningSnapshot {
  return {
    revision: 1, state: 'onboarding', modelConfigured: true, profile: null, preferences: null, goal: null, goalProposal: null, pauseProposal: false,
    goalDialogue: null, recommendedAction: null, currentAction: null, verification: null, branchStack: [], path: [], knowledge: [],
    recentActions: [], evidence: [], gapFlags: [], decision: { phase: 'idle' }, lastCompleted: null, goalEvents: [], ...patch,
  }
}

/** A running bench: the scripted backend, the model over it, and the props the pages take. */
export interface Bench {
  readonly ctx: Context
  readonly learning: LearningRemote
  readonly modelCatalog: Mock<() => Promise<unknown>>
  readonly navigation: { [K in keyof LearningNavigation]: Mock<LearningNavigation[K]> }
  readonly model: LearningModel
  /** The Remote service double, to forward the Host events the pages listen for. */
  readonly remote: TestRemote
  /** The callbacks the pages receive, over the model. */
  readonly face: LearningInjected
  /** The frame's file saving the callbacks keep a backup through, as a browser or as the scripted shell. */
  readonly fileActions: BrowserFileActions
  /** The learning hook the pages read, bound to the model. */
  readonly useLearning: InjectFace<LearningInjected>['useLearning']
  /** Start following the learning state; each call to the backend's stream takes the next feed. */
  follow<F extends readonly Feed[]>(...feeds: F): F
}

/** A feed whose generation opens with the given snapshot. */
export function baseline(state: LearningSnapshot): Feed {
  const feed = new Feed()
  feed.push({ type: 'baseline', state })
  return feed
}

/** Let the stream's consumer deliver what was queued and the pages render it. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
}

/**
 * Mount a learning model over a scripted backend.
 * @param options - a Desktop shell's answer to a save, when the spec scripts one; a browser's download otherwise.
 * @returns the bench.
 */
export function bench(options: { readonly save?: DesktopFileActions['save'] } = {}): Bench {
  const ctx = new Context()
  const learning = learningRemote()
  const modelCatalog = vi.fn(async () => ({ default: { provider: 'learn', model: 'learn-model' }, routableProviders: [], groups: [], failures: [] }))
  const remote = new TestRemote(ctx, { learning, session: { modelCatalog } })
  ctx.provide('remoteAccess', {
    whenAccess: (_endpoint: string, start: () => () => void) => start(),
  })
  const navigation: Bench['navigation'] = {
    openSession: vi.fn(), send: vi.fn(), selectPanel: vi.fn(), showColumn: vi.fn(), hideColumn: vi.fn(),
  }
  const model = new LearningModel(ctx, navigation)
  const desktop: DesktopFileActions | undefined = options.save === undefined
    ? undefined
    : { save: options.save, readClipboardImage: vi.fn() }
  const fileActions = new BrowserFileActions(desktop)
  const face: LearningInjected = { ...learningFace(model, fileActions), hooks: { learning: model } }
  return {
    ctx,
    remote,
    learning,
    modelCatalog,
    navigation,
    model,
    face,
    fileActions,
    useLearning: bindSnapshotSelector(model),
    follow: (<F extends readonly Feed[]>(...feeds: F): F => {
      for (const feed of feeds) learning.follow.mockImplementationOnce((signal: AbortSignal) => feed.over(signal))
      model.follow()
      return feeds
    }),
  }
}

/** The id of a gap report the fixtures use. */
export const FLAG = brandString<GapFlagId>('flag-1')

/** The conversation that carries the goal dialogue. */
export const DIALOGUE = SessionId('session-dialogue')

/** The step started: in progress, in its own conversation. */
export const STARTED: LearningAction = {
  ...ACTION, status: 'in_progress', sessionId: SessionId('session-step'), startedAt: TIME, completedAt: TIME,
}

/** A branch opened from the started step. */
export const BRANCH: LearningBranch = {
  id: brandString<BranchId>('branch-1'), goalId: GOAL.id, parentBranchId: null, depth: 1, sourceActionId: ACTION.id, sourceActionTitle: ACTION.title,
  knowledgeGap: 'DataFrame', whyRequired: '读表要先懂它', minimumScope: '能说出它是什么', minimumSuccessCriteria: ['能说出 DataFrame 是什么'],
  exitCondition: '能说出 DataFrame 是什么', returnPoint: '回到「读懂一张表」', returnActionId: ACTION.id, status: 'in_progress', createdAt: TIME, closedAt: null,
}

/** The first step of a branch, in progress. */
export const IN_BRANCH: LearningAction = {
  ...ACTION, id: brandString<ActionId>('action-2'), sequence: 2, branchId: BRANCH.id, title: '补课：DataFrame 是什么',
  status: 'in_progress', sessionId: SessionId('session-branch'), startedAt: TIME, completedAt: TIME,
}

/** Passing evidence of the first success criterion. */
export const PASSED: LearningEvidence = {
  id: brandString<EvidenceId>('evidence-1'), actionId: STARTED.id, knowledgeId: brandString<KnowledgeId>('knowledge-1'), concept: 'DataFrame',
  evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criterionIndexes: [0], createdAt: TIME,
}

/** A knowledge item of the goal. */
export const KNOWLEDGE: LearningKnowledgeItem = {
  id: brandString<KnowledgeId>('knowledge-1'), goalId: GOAL.id, concept: 'DataFrame', description: '内存里的二维表格', mastery: 'developing',
  lastAssessedAt: null, updatedAt: TIME,
}

/** A gap report waiting for the learner. */
export const GAP: LearningGapFlag = {
  id: FLAG, actionId: STARTED.id, gap: '不知道 DataFrame 是什么', whyItBlocks: '读表之前要先懂它', minimumNeeded: '能说出它是什么',
  status: 'open', createdAt: TIME,
}

/** What the goal dialogue submitted for the goal. */
export const PROPOSAL: LearningGoalProposal = {
  id: 'change-1', kind: 'create', title: GOAL.title, description: GOAL.description, aiUnderstanding: GOAL.aiUnderstanding, baseline: '会一点 Python',
  expectations: '能自己写出脚本', timeConstraint: '每周五小时', changeReason: '', scope: ['读写表格', '整理成想要的格式'], limits: ['不做网页'],
  createdAt: TIME,
}

/** The goal's first recorded change: its creation, as the goal dialogue proposed it. */
export const CREATED: LearningGoalChange = {
  id: 'change-1', goalId: GOAL.id, kind: 'create', fromVersion: 0, toVersion: 1, changeReason: '', before: null, after: GOAL,
  proposal: PROPOSAL, status: 'confirmed', createdAt: TIME, confirmedAt: TIME,
}

/** One row of the path; `sessionId` is the conversation its step kept. */
export function pathItem(
  sequence: number, title: string, status: LearningPathItem['status'], depth = 0, sessionId: SessionId | null = null,
): LearningPathItem {
  return {
    actionId: brandString<ActionId>(`path-${sequence}`), branchId: depth === 0 ? null : BRANCH.id, depth, title, actionType: 'learn', status,
    sequence, sessionId,
  }
}

/** A goal the learner finished before the current one, as the backend lists it for the Goal page. */
export const PAST: LearningGoalHistory = {
  goal: { ...GOAL, id: brandString<GoalId>('goal-0'), title: '学会读一张表', status: 'archived', updatedAt: '2026-05-20T09:00:00.000Z' },
  path: [pathItem(1, '看懂行列', 'completed'), pathItem(2, '读两张表', 'paused')],
  knowledge: [KNOWLEDGE],
  goalEvents: [{ ...CREATED, id: 'change-0' }],
  completedAt: '2026-05-20T09:00:00.000Z',
}

/**
 * Render a learning surface directly, with the props it reads; the runtime share it does not read is
 * left out.
 * @param component - the surface.
 * @param props - the props it reads.
 * @returns the rendered view.
 */
export function show<P extends object>(component: FunctionComponent<P>, props: Partial<P>): RenderResult {
  return render(createElement(component as ComponentType<Partial<P>>, props))
}

/**
 * Render other props into a view `show` made, as a frame passing other geometry does.
 * @param view - the view to render into.
 * @param component - the surface it shows.
 * @param props - the props it reads.
 */
export function redraw<P extends object>(view: RenderResult, component: FunctionComponent<P>, props: Partial<P>): void {
  view.rerender(createElement(component as ComponentType<Partial<P>>, props))
}

/**
 * The props every learning surface reads: the learning hook, the copy, and the callbacks.
 * @param b - the bench.
 * @returns the common props.
 */
export function common(b: Bench) {
  return { ...b.face, useLearning: b.useLearning, t }
}
