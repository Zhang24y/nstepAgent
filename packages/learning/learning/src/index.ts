/**
 * The learning agent: one service that owns the learning records, the four
 * conversation worlds (goal dialogue, tutoring, verification, next-step
 * decision), and the Remote API the Today page, the right column, and the
 * Goal page read.
 * @module @deepseek-ai/dsh-learning
 */

import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
// Type-only: declares the event a key typed on the Models page emits.
import type {} from '@deepseek-ai/dsh-credentials'
import type { Agent, AgentHandle, AgentOptions, ModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { ContextFormed, UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
// Type-only: the optional `sessionTitle` service on the context.
import type {} from '@deepseek-ai/dsh-session-title'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { WorkspaceUnknownSessionError } from '@deepseek-ai/dsh-workspace'
import {
  branchCoverage,
  buildDecisionContext,
  choiceVerdict,
  codeRunTurn,
  coveredCriteria,
  dueForReview,
  fillVerdict,
  goalProposalViolations,
  masteryAfterEvidence,
  mergeReportedMastery,
  pendingCriteria,
  validateNextStep,
} from './domain.ts'
import type { NextStepFacts } from './domain.ts'
import { runLearningCode } from './code-run.ts'
import {
  DECISION_NUDGE, DECISION_PROMPT, GOAL_CHANGE_DECLINED_NOTE, GOAL_CHANGE_PROPOSED_NOTE, GOAL_PROMPT, GOAL_SUBMITTED_NOTE,
  STANDARDS_MET_NOTE, STEP_ASIDE_NOTE, STEP_ENDED_NOTE, STEP_RETURNED_NOTE,
  VERIFICATION_PASSED_NOTE, cardVerdictNote, renderDecisionInput,
  stepWordOf, teachContext, teachPrompt, verificationInstruction,
} from './prompts.ts'
import type { StepWord } from './prompts.ts'
import { createNextStepTool, createRunSnippetTool, createVerificationTool } from './runtime-tools.ts'
import { openLearningDatabase } from './schema.ts'
import { LearningStore } from './store.ts'
import type { LearningSessionRecord } from './store.ts'
import { resolveConfig } from './config.ts'
import type { ResolvedConfig } from './config.ts'
import type {
  ActionId,
  BranchId,
  CardId,
  CompleteResult,
  DecisionContext,
  DecisionGapFlag,
  EvidenceId,
  EvidenceResult,
  EvidenceSubmission,
  GapFlagId,
  GapFlagSubmission,
  GoalChangeSubmission,
  GoalId,
  GoalProposalSubmission,
  KnowledgeId,
  LearningAction,
  LearningBranch,
  LearningCard,
  LearningCardAnswer,
  LearningCardRecord,
  LearningCodeRun,
  LearningEvidence,
  LearningExport,
  LearningFrame,
  LearningGapFlag,
  LearningGoal,
  LearningGoalChange,
  LearningGoalHistory,
  LearningKnowledgeItem,
  LearningMastery,
  LearningModelChoice,
  LearningPathItem,
  LearningPreferences,
  LearningProfileText,
  LearningSessionMode,
  LearningSnapshot,
  LearningStepOffer,
  LearningStepSize,
  LearningTrigger,
  NextStepSubmission,
  VerificationResult,
  VerificationVerdict,
} from './types.ts'
import {
  CARD_ANSWER_CHARS,
  CARD_CODE_CHARS,
  DIALOGUE_TAIL_CHARS,
  EVIDENCE_CONTENT_CHARS,
  MAX_VERIFY_FAILURES,
  MOST_PAST_GOALS,
  PRESET_FULL,
  PRESET_GOAL,
  PRESET_LEARN,
} from './constants.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Owner of the learning records and of every learning conversation. */
    learning: LearningService
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Instructions the learning agent itself adds to a conversation, such as a verification request. */
    'nstep-learning': { kind: 'nstep-learning' } & ContextFormed
  }
}

/** Deployment-varying choices of the learning agent; each one is optional and has a default. */
export type Config = Partial<ResolvedConfig>

/** The learner's turn that starts an action's conversation. */
const START_REQUEST = '开始这一步。'
/** The learner's turn that returns to a paused action's conversation. */
const RESUME_REQUEST = '继续这一步。'
/** The learner's turn that asks to complete an action. */
const COMPLETE_REQUEST = '我觉得这一步做到了。'
/** Name of the system-prompt section holding a learning agent's complete persona. */
const PERSONA_SECTION = 'nstep:persona'
/** Every branch status; used when the path needs all branches. */
const ALL_BRANCH_STATUSES = ['in_progress', 'awaiting_verification', 'finished', 'abandoned'] as const
/**
 * Settings namespace the pi-ai adapter answers model discovery under: the entry id of its row in the base
 * bundle, which is also the plugin's own default. A provider row has its own entry id, but its discovery is
 * served by the adapter's registration, not by its row.
 */
const PI_AI_DISCOVERY_NS = 'llm-pi-ai'

/** One open verification of an action. */
interface VerificationRun {
  /** Indexes of the standards still waiting to be judged; one leaves as it is judged. */
  pending: number[]
  /** Indexes of the standards judged failed that no passing evidence covers yet; the agent judges their next attempt. */
  failed: number[]
  /** Unregisters the verification tool and stops counting the learner's answers. */
  dispose(): void
}

/** A trigger and what the learner or the agent said about it. */
interface DecisionRequest {
  readonly trigger: LearningTrigger
  readonly detail: string
}

/** The dialogue tail of the action that just finished, for the next decision. */
interface DialogueTail {
  readonly actionId: ActionId
  readonly sessionId: SessionId
  readonly tail: string
}

/** Delivers change frames to one follower of the `learning/follow` stream. */
class Follower {
  private readonly queue: LearningFrame[] = []
  private waiting: (() => void) | null = null
  private closed = false

  /** Queue one frame and wake the reader. */
  push(frame: LearningFrame): void {
    this.queue.push(frame)
    this.wake()
  }

  /** End the stream once the queued frames are read. */
  close(): void {
    this.closed = true
    this.wake()
  }

  /**
   * Yield frames in arrival order.
   * @param signal - aborting it ends the iteration.
   * @returns the queued frames and every later one.
   */
  async *read(signal: AbortSignal): AsyncIterable<LearningFrame> {
    while (true) {
      const frame = this.queue.shift()
      if (frame !== undefined) {
        yield frame
        continue
      }
      if (this.closed) return
      await this.arrival(signal)
    }
  }

  private arrival(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // An aborted signal carries an Error in every runtime this product starts; any other reason is wrapped, so the
      // waiter's rejection is an Error.
      const aborted = (): Error => signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason))
      if (signal.aborted) {
        reject(aborted())
        return
      }
      const onAbort = (): void => {
        this.waiting = null
        reject(aborted())
      }
      this.waiting = () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  private wake(): void {
    const waiting = this.waiting
    this.waiting = null
    waiting?.()
  }
}

/** The learning agent service. */
export class LearningService extends TypertRemoteService {
  static inject = ['agents', 'sessions', 'agentDefaultModel', 'agentPresets', 'llm']
  /** The plugin's configuration as the Loader validates it. */
  static Config: z<Config> = z.object({
    databasePath: z.string(),
    workspaceDirectory: z.string(),
    reviewIntervalDays: z.number().step(1).min(1).default(7),
    maxDecisionRetries: z.number().step(1).min(0).default(2),
    decisionTimeoutMs: z.number().step(1).min(1000).default(600_000),
    codeTimeoutSeconds: z.number().step(1).min(1).default(30),
    codeMaxTimeoutSeconds: z.number().step(1).min(1).default(120),
    codeMaxOutputChars: z.number().step(1).min(200).default(8000),
    probeTimeoutMs: z.number().step(1).min(100).default(3000),
    probeRetryMs: z.number().step(1).min(1000).default(30_000),
  })

  private readonly resolved: ResolvedConfig
  private store: LearningStore | null = null
  private revision = 0
  private decision: LearningSnapshot['decision'] = { phase: 'idle' }
  private pending: DecisionRequest | null = null
  private lastRequest: DecisionRequest | null = null
  private draining: Promise<void> | null = null
  private lastTail: DialogueTail | null = null
  /** Counts the changes the learner made to the goal; a decision that was deciding while one happened is discarded. */
  private learnerChanges = 0
  private readonly verifications = new Map<ActionId, VerificationRun>()
  /** Conversations whose next card is stored without its replies, one card each: one that just proposed a goal change. */
  private readonly repliesCleared = new Set<SessionId>()
  /**
   * The wrong option the learner last picked in each tutoring conversation, until they answer a card again. A wrong pick
   * passes no standard: a pass recorded while it is their last answer and quoting it is refused.
   */
  private readonly wrongPicks = new Map<SessionId, string>()
  /**
   * The tutoring conversation that proposed each waiting goal change, by the proposal's event id. A proposal the
   * goal dialogue submits is not here: only the tutoring proposes through a tool, so an absent entry says the
   * dialogue made it. This is what lets a declined proposal be reported to the conversation that made it, rather
   * than guessing from an open dialogue that a learner may have left behind.
   */
  private readonly goalProposers = new Map<string, SessionId>()
  /** The last run of each code card the learner ran in this server's life; what they hand in must be the code of that run. */
  private readonly lastRuns = new Map<CardId, LearningCodeRun>()
  private readonly followers = new Set<Follower>()
  private readonly handles = new Set<AgentHandle>()
  /**
   * The open conversations that were given the persona of a revisit because their step had ended when they opened.
   * A step a branch set aside comes back while such a conversation can still be open: it is then made a tutor again.
   */
  private readonly revisits = new WeakSet<Agent>()
  /** Last answer to whether the model in use is offered by its route, with the route and model asked about. */
  private modelRoute: { key: string; ready: boolean } | null = null
  /** When the model route was last asked about; a publish asks again at most this often. */
  private modelRouteCheckedAt = 0
  /**
   * Last answer about the selected route's own endpoint, with the route asked about: reachable, unreachable,
   * or null for a route that declares no endpoint of its own. Null while no probe has answered for the route
   * in use.
   */
  private gateway: { key: string; reachable: boolean | null } | null = null
  /** The last probe that went out: its route and when, so a publish asks the same route again only past the retry interval. */
  private lastProbe: { provider: string; at: number } | null = null
  /** The probe in flight, aborted by its timeout and by shutdown. */
  private probing: { provider: string; controller: AbortController } | null = null
  /** The retry a failed probe scheduled, so a gateway that comes back clears the warning without a write. */
  private probeRetry: ReturnType<typeof setTimeout> | null = null

  /** @param ctx - Host services supplying agents, sessions, the default model, and presets. */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'learning', { namespace: 'learning' })
    this.resolved = resolveConfig(config)
  }

  protected async [Service.init](): Promise<void> {
    const db = await openLearningDatabase(this.resolved.databasePath)
    this.store = new LearningStore(db)
    await mkdir(this.resolved.workspaceDirectory, { recursive: true })
    this.ctx.effect(() => () => {
      this.stopProbe()
      for (const handle of this.handles) void handle.dispose()
      this.handles.clear()
      for (const follower of this.followers) follower.close()
      this.followers.clear()
      this.store?.close()
      this.store = null
    }, 'learning: close store and agents')
    this.ctx.on('agent/created', ({ agent }) => { this.composeWorld(agent) })
    // A key typed on the Models page and a route edited there both change whether the model can be called, and
    // may have moved the route's endpoint or replaced the key its probe authenticates with.
    const routeChanged = (): void => { this.askModelRoute(); this.askGateway(true) }
    this.ctx.on('credentials/reference-updated', routeChanged)
    this.ctx.on('llm/adapters-updated', routeChanged)
    this.askModelRoute()
    this.askGateway()
    this.recoverAfterRestart()
  }

  // ---- reading ----------------------------------------------------------------

  /**
   * Build everything the pages render from the store and the in-memory run state.
   * @returns everything the pages render, derived from the store and the in-memory run state.
   */
  snapshot(): LearningSnapshot {
    const store = this.requireStore()
    const goal = store.currentGoal()
    const dialogue = store.openDialogue()
    type Blank = Pick<LearningSnapshot, 'modelConfigured' | 'profile' | 'preferences' | 'goalProposal' | 'pauseProposal' | 'currentAction' | 'verification'
      | 'branchStack' | 'path' | 'knowledge' | 'recentActions' | 'evidence' | 'gapFlags' | 'lastCompleted' | 'goalEvents'>
    const blank: Blank = {
      modelConfigured: this.modelConfigured(),
      profile: store.getProfile(),
      preferences: store.getPreferences(),
      goalProposal: null,
      pauseProposal: false,
      currentAction: null,
      verification: null,
      branchStack: [],
      path: [],
      knowledge: [],
      recentActions: [],
      evidence: [],
      gapFlags: [],
      lastCompleted: null,
      goalEvents: [],
    }
    if (goal === null) {
      return {
        revision: this.revision,
        state: dialogue === null ? 'onboarding' : 'exploring_goal',
        ...blank,
        ...this.reachability(),
        goal: null,
        goalDialogue: dialogue === null ? null : { sessionId: dialogue.dshSessionId, kind: 'create' },
        recommendedAction: null,
        decision: this.decision,
      }
    }
    const proposed = store.proposedGoalEvent(goal.id)
    const goalProposal = proposed?.proposal ?? null
    const recommended = store.actionsWithStatus(goal.id, ['recommended']).at(-1) ?? null
    const current = this.currentAction(goal.id)
    const actions = store.actionsForGoal(goal.id)
    const branches = store.branchesWithStatus(goal.id, ALL_BRANCH_STATUSES)
    const focus = current ?? recommended
    const finished = actions.filter(action => action.status === 'completed').at(-1) ?? null
    return {
      revision: this.revision,
      state: this.stateOf(goal, goalProposal, recommended, current),
      modelConfigured: this.modelConfigured(),
      ...this.reachability(),
      profile: store.getProfile(),
      preferences: store.getPreferences(),
      goal,
      goalProposal,
      pauseProposal: proposed?.kind === 'pause',
      goalDialogue: dialogue === null ? null : { sessionId: dialogue.dshSessionId, kind: goal.version === 0 ? 'create' : 'revise' },
      recommendedAction: recommended,
      currentAction: current,
      verification: current !== null && current.status === 'awaiting_verification'
        ? {
          actionId: current.id,
          pendingCriteria: this.verifications.get(current.id)?.pending ?? pendingCriteria(current, store.evidenceForAction(current.id)),
        }
        : null,
      branchStack: branches.filter(branch => branch.status === 'in_progress' || branch.status === 'awaiting_verification'),
      path: this.pathOf(goal.id),
      knowledge: store.knowledgeForGoal(goal.id),
      recentActions: actions.filter(action => action.status !== 'recommended' && action.id !== current?.id).slice(-8).reverse(),
      evidence: focus === null ? [] : store.evidenceForAction(focus.id),
      gapFlags: store.gapFlagsForGoal(goal.id).slice(0, 10),
      decision: this.decision,
      lastCompleted: finished === null
        ? null
        : { actionId: finished.id, title: finished.title, completedAt: finished.completedAt ?? finished.createdAt },
      goalEvents: store.goalEvents(goal.id).slice(0, 10),
    }
  }

  /**
   * Read the complete learning state.
   * @returns the complete learning state.
   */
  @Remote
  read(): LearningSnapshot {
    return this.snapshot()
  }

  /**
   * Follow the learning state; every connection starts with a complete snapshot.
   * @param signal - generation cancellation.
   * @returns the baseline snapshot and every later one.
   */
  @Remote({ mode: 'stream' })
  async *follow(signal: AbortSignal): AsyncIterable<LearningFrame> {
    const follower = new Follower()
    this.followers.add(follower)
    try {
      yield { type: 'baseline', state: this.snapshot() }
      for await (const frame of follower.read(signal)) yield frame
    } finally {
      this.followers.delete(follower)
      follower.close()
    }
  }

  /**
   * Read the goals the learner finished before the current one, for the Goal page's history. A completed goal
   * is the current goal until the learner starts the next one, and history from then on.
   * @returns the finished goals that are not the current one, newest first, at most {@link MOST_PAST_GOALS};
   * each with its path, its knowledge, and its newest changes.
   */
  @Remote
  pastGoals(): LearningGoalHistory[] {
    const store = this.requireStore()
    return store.pastGoals(store.currentGoal()?.id ?? null, MOST_PAST_GOALS).map((goal) => {
      const events = store.goalEvents(goal.id)
      return {
        goal,
        path: this.pathOf(goal.id),
        knowledge: store.knowledgeForGoal(goal.id),
        goalEvents: events.slice(0, 10),
        completedAt: events.find(event => event.kind === 'complete')?.confirmedAt ?? goal.updatedAt,
      }
    })
  }

  // ---- the goal ----------------------------------------------------------------

  /**
   * Start or continue the goal dialogue with something the learner said.
   * @param text - the learner's words.
   * @param signal - request cancellation.
   * @returns the conversation session that carries the dialogue.
   */
  @Remote
  async sayToGoal(text: string, signal: AbortSignal): Promise<SessionId> {
    signal.throwIfAborted()
    const store = this.requireStore()
    if (text.trim() === '') throw new RemoteError('learning/blank-input', 'Say what you want to learn first.', {})
    const open = store.openDialogue()
    if (open !== null) {
      const agent = await this.ensureAgent(open.dshSessionId, PRESET_GOAL, signal)
      agent.followup(this.userTurn(text))
      return open.dshSessionId
    }
    // One goal at a time: a finished goal makes room for the new one.
    const goal = this.archiveIfFinished(store.currentGoal())
    const revising = goal !== null && goal.version > 0
    const handle = await this.openAgent({
      mode: 'onboarding', goalId: goal?.id ?? null, actionId: null, preset: PRESET_GOAL,
      title: revising ? '调整目标' : '定目标',
    })
    if (revising) {
      handle.agent.inject(this.learningNote(reviseNote(goal, store.actionsForGoal(goal.id), store.knowledgeForGoal(goal.id))))
    }
    handle.agent.followup(this.userTurn(text))
    this.publish()
    return handle.agent.session.id
  }

  /**
   * The goal and the goal change that wait for the learner.
   * @param store - the open store.
   * @returns both, or a remote error naming which is missing.
   */
  private waitingGoalChange(store: LearningStore): { goal: LearningGoal; proposed: LearningGoalChange } {
    const goal = store.currentGoal()
    if (goal === null) throw new RemoteError('learning/no-goal', 'There is no goal yet.', {})
    const proposed = store.proposedGoalEvent(goal.id)
    if (proposed === null) throw new RemoteError('learning/no-proposal', 'Nothing waits for the learner.', {})
    return { goal, proposed }
  }

  /* oxlint-disable typescript/require-await -- async keeps a refused or cancelled request a rejection, as Remote callers expect */
  /**
   * Apply the goal proposal that waits for the learner.
   * @param signal - request cancellation.
   */
  @Remote
  async confirmGoal(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const { goal, proposed } = this.waitingGoalChange(store)
    const dialogue = store.openDialogue()
    const now = this.now()
    if (proposed.kind === 'pause') {
      store.transaction(() => {
        store.updateGoal({ ...goal, status: 'paused', updatedAt: now })
        store.settleGoalEvent(proposed.id, 'confirmed', now)
      })
      this.goalProposers.delete(proposed.id)
      this.publish()
      return
    }
    const proposal = proposed.proposal
    // Written inside the transaction; a holder keeps the values visible after it.
    const givenWay: { step: string | null; branches: number } = { step: null, branches: 0 }
    store.transaction(() => {
      // Confirming a revision of a paused goal resumes it: the learner just restated what they want.
      store.updateGoal(proposed.kind === 'revise' && proposed.after.status === 'paused'
        ? { ...proposed.after, status: 'active' }
        : proposed.after)
      store.settleGoalEvent(proposed.id, 'confirmed', now)
      this.goalProposers.delete(proposed.id)
      const previous = store.getProfile()
      if (proposal !== null) {
        store.setProfile({
          baseline: proposal.baseline || previous?.baseline || '',
          expectations: proposal.expectations || previous?.expectations || '',
          timeConstraint: proposal.timeConstraint || previous?.timeConstraint || '',
        }, now)
      }
      store.closeOpenDialogue(now)
      if (proposed.kind !== 'revise') return
      // The branches and the step in progress were decided for the goal as it was: they give way, the branches
      // innermost first, and the next step is decided for the revised goal.
      const branches = this.activeBranches(goal.id)
      for (const branch of branches.reverse()) this.abandonBranch(branch, now)
      this.replaceRecommended(store, goal.id)
      const current = this.currentAction(goal.id)
      if (current !== null) {
        this.setAside(current, 'replaced', now)
        givenWay.step = current.title
      }
      givenWay.branches = branches.length
    })
    // The dialogue that settled the goal now carries the goal's own title.
    const dialogueSession = dialogue !== null ? this.ctx.sessions.get(dialogue.dshSessionId) : undefined
    if (dialogueSession !== undefined) this.title(dialogueSession, proposed.after.title)
    this.learnerChanges += 1
    this.publish()
    this.requestDecision(proposed.kind === 'create' ? 'goal_confirmed' : 'goal_revised', proposed.kind === 'create'
      ? '用户刚确认了目标，这是第一步。'
      : [
        '用户把目标修订成了现在的版本，已有成果要尽量复用。',
        ...(givenWay.step === null ? [] : [`修订前正在进行的「${givenWay.step}」没有完成，就此收掉。`]),
        ...(givenWay.branches === 0 ? [] : [`修订前打开的 ${givenWay.branches} 条补课支线也一并收掉。`]),
      ].join(''))
  }

  /**
   * Decline the waiting goal proposal; the goal dialogue continues with the learner's note. Without a note, a
   * revision the tutoring proposed is reported to that same tutoring conversation ahead of its next turn, and
   * nothing else is said; a revision the goal dialogue submitted says nothing.
   * @param note - what the learner wants changed.
   * @param signal - request cancellation.
   */
  @Remote
  async declineGoal(note: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const { goal, proposed } = this.waitingGoalChange(store)
    // Read before the entry is dropped: this is the conversation a wordless decline is reported to.
    const proposer = this.goalProposers.get(proposed.id)
    store.settleGoalEvent(proposed.id, 'rejected', this.now())
    this.goalProposers.delete(proposed.id)
    this.publish()
    // A pause the learner declines leaves the goal without a next step, as proposing it replaced the decision's.
    if (proposed.kind === 'pause') {
      const said = note.trim() === '' ? '没有说明原因' : `说的是「${note.trim()}」`
      this.requestDecisionWhenIdle(store, goal, 'adjust', `上一个决定建议暂停目标（${proposed.changeReason}），用户不同意，${said}。请另给下一步。`)
    }
    if (note.trim() === '') {
      // A revision the tutoring proposed is declined without a word: the tutor hears of it ahead of its next turn,
      // so that it goes on under the goal as it is. A proposal of the goal dialogue has no proposer and says nothing,
      // as the dialogue settles it.
      if (proposer !== undefined) this.ctx.agents.get(proposer)?.inject(this.learningNote(GOAL_CHANGE_DECLINED_NOTE))
      return
    }
    // The note continues whichever conversation proposed the change: the goal dialogue, or the action's tutoring.
    const open = store.openDialogue()
    if (open !== null) {
      const agent = await this.ensureAgent(open.dshSessionId, PRESET_GOAL, signal)
      agent.followup(this.userTurn(note))
      return
    }
    const tutoring = this.currentAction(goal.id)
    if (tutoring?.sessionId != null) {
      const agent = await this.ensureAgent(tutoring.sessionId, this.presetFor(tutoring), signal)
      agent.followup(this.userTurn(note))
    }
  }

  // ---- actions -----------------------------------------------------------------

  /**
   * Start the recommended action, or return to the one in progress.
   * @param signal - request cancellation.
   * @returns the conversation session that carries the action.
   */
  @Remote
  async startAction(signal: AbortSignal): Promise<SessionId> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = this.requireActiveGoal()
    const current = this.currentAction(goal.id)
    const action = current ?? store.actionsWithStatus(goal.id, ['recommended']).at(-1) ?? null
    if (action === null) throw new RemoteError('learning/no-action', 'There is no action to start.', {})
    // A paused goal starts nothing new; the step in progress, if there is one, can still be returned to.
    if (current === null && goal.status === 'paused') throw new RemoteError('learning/paused', 'The goal is paused.', {})
    return this.beginStep(goal, action, signal)
  }

  /**
   * Start the waiting next step at one of its other sizes. The step takes that size's content and keeps
   * its id and its place in the goal.
   * @param size - the size to start the step at.
   * @param signal - request cancellation.
   * @returns the conversation session that carries the action.
   */
  @Remote
  async chooseStep(size: LearningStepSize, signal: AbortSignal): Promise<SessionId> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = this.requireActiveGoal()
    if (goal.status === 'paused') throw new RemoteError('learning/paused', 'The goal is paused.', {})
    const recommended = store.actionsWithStatus(goal.id, ['recommended']).at(-1) ?? null
    const offer = recommended?.alternatives.find(candidate => candidate.size === size) ?? null
    if (recommended === null || offer === null) {
      throw new RemoteError('learning/no-offer', 'The waiting next step does not come in that size.', {})
    }
    // The step takes the size's content before its conversation opens, so that conversation is told the content it tutors.
    store.offerWith(recommended, offer)
    for (const concept of offer.relatedKnowledge) this.knowledgeItem(goal.id, concept, this.now())
    try {
      return await this.beginStep(goal, { ...recommended, ...offer, alternatives: [] }, signal)
    } catch (error) {
      // Nothing started, because its conversation could not open: the step waits again in all its sizes. A step
      // that waits in sizes has no conversation to resume, so its status was not moved before the failure.
      /* v8 ignore next -- only a resumed step has its status moved before its conversation opens, and such a step comes in no sizes */
      if (store.action(recommended.id)?.status === 'recommended') {
        store.offerWith(recommended, offerOf(recommended), recommended.alternatives)
        this.publish()
      }
      throw error
    }
  }

  /**
   * Start a recommended action, or return to the one in progress.
   * @param goal - the goal the action belongs to.
   * @param action - the recommended action, or the one in progress.
   * @param signal - request cancellation.
   * @returns the conversation session that carries the action.
   */
  private async beginStep(goal: LearningGoal, action: LearningAction, signal: AbortSignal): Promise<SessionId> {
    const store = this.requireStore()
    const preset = this.presetFor(action)
    if (action.sessionId !== null) {
      const resuming = action.status === 'recommended'
      if (resuming) store.updateAction({ ...action, status: 'in_progress' })
      const agent = await this.ensureAgent(action.sessionId, preset, signal)
      if (resuming) {
        agent.followup(this.pageTurn(RESUME_REQUEST))
        this.publish()
      }
      return action.sessionId
    }
    const now = this.now()
    const handle = await this.openAgent({ mode: 'teach', goalId: goal.id, actionId: action.id, preset, title: action.title })
    const sessionId = handle.agent.session.id
    // A step that started comes in the size it was started at. One put back after a branch resumes this
    // conversation, whose tasks and standards are those of that size, so it offers no other.
    store.updateAction({ ...action, status: 'in_progress', startedAt: now, sessionId, alternatives: [] })
    handle.agent.followup(this.pageTurn(START_REQUEST))
    this.publish()
    return sessionId
  }

  /**
   * Replace the recommended action because the learner declined it.
   * @param reason - why the learner declined it.
   * @param signal - request cancellation.
   */
  @Remote
  async adjustAction(reason: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = this.requireActiveGoal()
    const recommended = store.actionsWithStatus(goal.id, ['recommended']).at(-1) ?? null
    if (recommended === null) throw new RemoteError('learning/no-action', 'There is no action to adjust.', {})
    store.updateAction({ ...recommended, status: 'replaced' })
    // A step back from a branch keeps its conversation, and that conversation last heard that the step is back.
    this.tellConversation(recommended, STEP_ENDED_NOTE)
    this.publish()
    this.requestDecision('adjust', `用户拒绝了「${recommended.title}」。原因：${reason.trim() === '' ? '没有说明' : reason.trim()}`)
  }

  /**
   * Ask to complete the current action. It completes at once when passing evidence
   * already covers every success criterion; otherwise a verification starts.
   * @param signal - request cancellation.
   * @returns what happened.
   */
  @Remote
  async requestComplete(signal: AbortSignal): Promise<CompleteResult> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = this.requireActiveGoal()
    const action = this.currentAction(goal.id)
    if (action === null || action.sessionId === null) {
      return { kind: 'unavailable', error: 'There is no action in progress.' }
    }
    const run = this.verifications.get(action.id)
    if (run !== undefined) return { kind: 'verify', pendingCriteria: [...run.pending], sessionId: action.sessionId }
    if (action.status !== 'in_progress') return { kind: 'unavailable', error: 'This action is not waiting to be completed.' }
    const pending = pendingCriteria(action, store.evidenceForAction(action.id))
    if (pending.length === 0) {
      this.complete(action, 'action_completed', `行动「${action.title}」的每条完成标准都有证据覆盖，已完成。`)
      return { kind: 'completed' }
    }
    const sessionId = await this.beginVerification(action, pending, signal)
    return { kind: 'verify', pendingCriteria: pending, sessionId }
  }

  /**
   * Leave the innermost branch and put its saved mainline action back as the next step.
   * @param signal - request cancellation.
   */
  @Remote
  async returnToMainline(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = this.requireActiveGoal()
    const top = this.activeBranches(goal.id).at(-1) ?? null
    if (top === null) throw new RemoteError('learning/no-branch', 'There is no branch to leave.', {})
    const now = this.now()
    store.transaction(() => { this.abandonBranch(top, now) })
    this.learnerChanges += 1
    // A branch opened from a step that was only recommended leaves nothing to continue.
    this.requestDecisionWhenIdle(store, goal, 'branch_abandoned', '主线没有留着待续的行动，需要重新决定下一步。')
    this.publish()
  }

  // ---- gap flags ---------------------------------------------------------------

  /**
   * Agree to fill a reported gap; the next-step decision decides how.
   * @param flagId - the reported gap.
   * @param signal - request cancellation.
   */
  @Remote
  async acceptGap(flagId: GapFlagId, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    this.requireActiveGoal()
    const flag = store.gapFlag(flagId)
    if (flag === null || flag.status !== 'open') throw new RemoteError('learning/no-gap', 'This gap report is no longer open.', {})
    store.updateGapFlag({ ...flag, status: 'accepted' })
    this.publish()
    this.requestDecision('gap_flag', `带学的智能体报告用户缺一个前置知识，用户同意为此补课。缺口：${flag.gap}；它怎么挡住当前这一步：${flag.whyItBlocks}；补到什么程度就够：${flag.minimumNeeded}`)
  }

  /**
   * Decline a reported gap.
   * @param flagId - the reported gap.
   * @param signal - request cancellation.
   */
  @Remote
  async dismissGap(flagId: GapFlagId, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const flag = store.gapFlag(flagId)
    if (flag === null) throw new RemoteError('learning/no-gap', 'This gap report is not stored.', {})
    store.updateGapFlag({ ...flag, status: 'dismissed' })
    this.publish()
  }

  /**
   * Choose the model every next-step decision and every learning conversation uses. A conversation that is
   * already open takes it from its next step; a step that has begun preparing, and a request already sent,
   * finish on the model they started with.
   * @param choice - provider route and model id, as the Models page lists them.
   * @param signal - request cancellation.
   * @throws RemoteError when the choice is blank or the provider does not offer the model.
   */
  @Remote
  async selectModel(choice: LearningModelChoice, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const provider = choice.provider.trim()
    const model = choice.model.trim()
    if (provider === '' || model === '') throw new RemoteError('learning/invalid-model', 'Choose a provider and a model.', {})
    if (!await this.ctx.llm.isModelInCatalog(provider, model)) {
      throw new RemoteError('learning/unknown-model', `"${model}" is not a model that "${provider}" offers.`, {})
    }
    await this.ctx.agentDefaultModel.saveSelection({ provider, model } satisfies ModelSelection)
    // The open conversations take the default as the save left it, which is what a conversation opened later
    // takes: a save that changed nothing changes nothing here either.
    const selection = this.ctx.agentDefaultModel.currentSelection()
    const store = this.requireStore()
    for (const agent of this.ctx.agents.list()) {
      if (store.learningSession(agent.session.id) !== null) this.useModel(agent, selection)
    }
    this.modelRoute = null
    this.askModelRoute()
    this.publish()
  }

  // ---- goal lifecycle ----------------------------------------------------------

  /**
   * Pause the goal; nothing is decided or started until it resumes.
   * @param signal - request cancellation.
   */
  @Remote
  async pauseGoal(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = this.requireActiveGoal()
    const now = this.now()
    store.transaction(() => {
      store.updateGoal({ ...goal, status: 'paused', updatedAt: now })
      store.insertGoalEvent({
        id: randomUUID(), goalId: goal.id, kind: 'pause', fromVersion: goal.version, toVersion: goal.version,
        changeReason: '用户暂停了目标。', before: goal, after: { ...goal, status: 'paused' }, proposal: null,
        status: 'confirmed', createdAt: now, confirmedAt: now,
      })
    })
    // Nothing is decided for a paused goal, so a decision that failed is not shown as waiting for a retry.
    this.decision = { phase: 'idle' }
    this.learnerChanges += 1
    this.publish()
  }

  /**
   * Resume the paused goal and decide the next step when none is waiting.
   * @param signal - request cancellation.
   */
  @Remote
  async resumeGoal(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = store.currentGoal()
    if (goal === null || goal.status !== 'paused') throw new RemoteError('learning/not-paused', 'The goal is not paused.', {})
    const now = this.now()
    store.transaction(() => {
      store.updateGoal({ ...goal, status: 'active', updatedAt: now })
      store.insertGoalEvent({
        id: randomUUID(), goalId: goal.id, kind: 'resume', fromVersion: goal.version, toVersion: goal.version,
        changeReason: '用户恢复了目标。', before: goal, after: { ...goal, status: 'active' }, proposal: null,
        status: 'confirmed', createdAt: now, confirmedAt: now,
      })
    })
    this.publish()
    this.requestDecisionWhenIdle(store, { ...goal, status: 'active' }, 'resume', '用户恢复了暂停的目标。')
  }

  /**
   * Mark the goal completed; its records stay for the Goal page. Nothing waits for the learner on its pages
   * afterwards: a reported gap and a goal change or pause that still waited are closed.
   * @param signal - request cancellation.
   */
  @Remote
  async completeGoal(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    // The current goal is never an archived one; a completed goal cannot be completed again.
    const goal = store.currentGoal()
    if (goal === null || goal.status === 'completed') {
      throw new RemoteError('learning/no-goal', 'There is no goal to complete.', {})
    }
    const now = this.now()
    const replaced: LearningAction[] = []
    store.transaction(() => {
      for (const action of store.actionsWithStatus(goal.id, ['recommended', 'in_progress', 'awaiting_verification'])) {
        store.updateAction({ ...action, status: 'replaced' })
        replaced.push(action)
      }
      this.closeWhatWaits(store, goal, now)
      store.updateGoal({ ...goal, status: 'completed', updatedAt: now })
      store.insertGoalEvent({
        id: randomUUID(), goalId: goal.id, kind: 'complete', fromVersion: goal.version, toVersion: goal.version,
        changeReason: '用户把目标标记为已完成。', before: goal, after: { ...goal, status: 'completed' }, proposal: null,
        status: 'confirmed', createdAt: now, confirmedAt: now,
      })
      store.closeOpenDialogue(now)
    })
    this.decision = { phase: 'idle' }
    // Every verification ends with the goal: its tool unregisters, and a live tutoring agent hears that its step is set
    // aside, so neither keeps asking about a step the page has closed.
    for (const run of this.verifications.values()) run.dispose()
    this.verifications.clear()
    for (const action of replaced) this.tellConversation(action, STEP_ENDED_NOTE)
    this.learnerChanges += 1
    this.publish()
  }

  /**
   * Run the next-step decision again after it failed. A decision that may cut into a step in
   * progress keeps that right when it is run again.
   * @param signal - request cancellation.
   */
  @Remote
  async retryDecision(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    this.requireActiveGoal()
    const previous = this.lastRequest
    // Only a gap report may cut into a step in progress; retried as anything else, a failed gap decision
    // would wait for the very step the learner cannot finish from a blocked page.
    this.requestDecision(previous?.trigger === 'gap_flag' ? 'gap_flag' : 'retry',
      previous === null ? '用户要求重试。' : `上一次没能定出下一步，用户要求重试。原来的事项：${previous.detail}`)
  }

  // ---- data --------------------------------------------------------------------

  /**
   * Read every learning record for a backup file: the cards of started steps come with the answers they
   * took. Conversation transcripts are not included.
   * @returns every learning record, for a backup file. Conversation transcripts are not included.
   */
  @Remote
  exportData(): LearningExport {
    return this.requireStore().exportAll(this.now())
  }

  /**
   * Store the welcome questionnaire's answers. They shape how the learner is taught, never what they learn,
   * so this is stored before any goal exists.
   * @param preferences - the answer chosen at each step of the questionnaire.
   * @param signal - request cancellation.
   */
  @Remote
  async savePreferences(preferences: LearningPreferences, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    // The page can send only the option sets the questionnaire offers.
    const allowed: { readonly [K in keyof LearningPreferences]: readonly LearningPreferences[K][] } = {
      timeBudget: ['fragments', 'weekly_sessions', 'weekend', 'variable', 'unsure'],
      goalShape: ['concrete', 'systematic', 'curious', 'required', 'habit'],
      stuckStyle: ['try', 'example', 'ask', 'pause', 'frustrated'],
      guidance: ['direct', 'choice', 'map', 'explore', 'ask'],
      feedback: ['blunt', 'sandwich', 'sample', 'explain', 'action'],
    }
    for (const field of Object.keys(allowed) as (keyof LearningPreferences)[]) {
      const value = preferences[field]
      if (!(allowed[field] as readonly string[]).includes(value)) {
        throw new RemoteError('learning/bad-preferences', `"${field}" is not one of the questionnaire's answers.`, {})
      }
    }
    this.requireStore().setPreferences(preferences, this.now())
    this.publish()
  }

  /**
   * Replace every learning record with a backup's contents. A card comes back with the conversation record
   * of its step and its answer, so a conversation opened again shows its cards as answered; a card of a goal
   * dialogue does not, as goal dialogues are not restored. The database as it was is copied beside itself first.
   * @param data - a backup produced by `exportData`.
   * @param signal - request cancellation.
   */
  @Remote
  async restoreData(data: LearningExport, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    // The file the learner picked reaches this call as loose values: the parameter type says what this build
    // accepts, not what the file holds.
    const backup = data as { format?: unknown; version?: unknown; goals?: unknown }
    if (backup.format !== 'nstep-learning-backup' || backup.version !== 1 || !Array.isArray(backup.goals)) {
      throw new RemoteError('learning/bad-backup', 'This file is not a learning backup this build understands.', {})
    }
    const store = this.requireStore()
    store.backupTo(`${this.resolved.databasePath}.before-restore-${Date.now()}`)
    store.transaction(() => { store.restoreAll(data) })
    this.decision = { phase: 'idle' }
    this.verifications.clear()
    this.lastTail = null
    this.learnerChanges += 1
    // The backup may have been taken after a step ended and before its next step was decided.
    const goal = store.currentGoal()
    if (goal !== null) this.requestDecisionWhenIdle(store, goal, 'retry', '恢复了备份，里面没有待着的下一步。')
    this.publish()
  }

  /**
   * Delete every learning record. Conversation transcripts are not learning records and stay.
   * @param signal - request cancellation.
   */
  @Remote
  async clearData(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    store.backupTo(`${this.resolved.databasePath}.before-clear-${Date.now()}`)
    store.transaction(() => { store.deleteAll() })
    this.decision = { phase: 'idle' }
    this.verifications.clear()
    this.lastTail = null
    this.learnerChanges += 1
    this.publish()
  }

  /**
   * Forget the conversations of past steps: the cards each showed and the record that binds its Harness session
   * to the step. The steps keep their learning records, evidence included, and their place on the path. Each
   * Harness session is archived first, so a turn running in it stops and it can no longer be run; its log is not
   * deleted. The step in hand, in progress or being verified, is refused, and so is a step that is not known. A
   * conversation the Harness could not archive stays listed with its step; the others are forgotten all the same,
   * and the refusal says how many stayed.
   * @param actionIds - the steps whose conversations to forget; a step whose conversation was forgotten already is left as it is.
   * @param signal - request cancellation.
   */
  @Remote
  async deleteConversations(actionIds: readonly ActionId[], signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const goal = store.currentGoal()
    const inHand = goal === null ? null : this.currentAction(goal.id)
    const actions = actionIds.map((id) => {
      const action = store.action(id)
      if (action === null) throw new RemoteError('learning/no-action', 'There is no such step.', {})
      if (action.id === inHand?.id) {
        throw new RemoteError('learning/conversation-in-hand', 'The conversation of the step in hand cannot be deleted.', {})
      }
      return action
    })
    const registry = this.ctx.get('workspaceRegistry')
    // A conversation is archived before it is forgotten; with no registry to archive with, none is.
    if (registry === undefined && actions.some(action => action.sessionId !== null)) {
      throw new RemoteError('learning/not-archived', 'The Harness registry is not mounted, so no conversation can be archived.', {
        kept: actions.length, asked: actions.length,
      })
    }
    /** The steps whose conversations are archived, and so are to be forgotten; one forgotten already needs no archive. */
    const archived: ActionId[] = []
    /** The steps whose conversations the Harness could not archive. They stay listed, as they were. */
    const kept: LearningAction[] = []
    for (const action of actions) {
      if (action.sessionId === null || registry === undefined) {
        archived.push(action.id)
        continue
      }
      try {
        await registry.archiveSession(action.sessionId, { stopActivity: true })
        archived.push(action.id)
      } catch (error) {
        // A session the Harness holds no more can no longer be run; its records are forgotten all the same.
        if (!(error instanceof WorkspaceUnknownSessionError)) {
          kept.push(action)
          continue
        }
        this.ctx.logger.warn('The conversation %s is no longer held by the Harness; its records are forgotten all the same.', action.sessionId)
        archived.push(action.id)
      }
    }
    // An archived conversation can no longer be run, so it must not stay listed even when another one could not be archived.
    store.transaction(() => {
      for (const action of actions) {
        if (action.sessionId !== null && archived.includes(action.id)) store.forgetConversation(action.sessionId)
      }
    })
    this.publish()
    if (kept.length > 0) {
      throw new RemoteError('learning/not-archived', `The Harness could not archive ${kept.length} of ${actions.length} conversations.`, {
        kept: kept.length, asked: actions.length,
      })
    }
  }
  /* oxlint-enable typescript/require-await */

  // ---- tool entry points (host, not Remote) ------------------------------------

  /**
   * Store a goal proposal from the goal-dialogue agent; it waits for the learner.
   * @param sessionId - the goal-dialogue session.
   * @param submission - what the agent understood.
   */
  submitGoalProposal(sessionId: SessionId, submission: GoalProposalSubmission): void {
    const store = this.requireStore()
    const record = store.learningSession(sessionId)
    if (record === null || record.mode !== 'onboarding') {
      throw new HarnessError('submit_goal_proposal runs only inside a goal dialogue', 'LEARNING_NOT_TEACHING')
    }
    // The page lays the proposal out as it is written: a blank field, or one longer than its place, is refused by name.
    const violations = goalProposalViolations(submission)
    if (violations.length > 0) throw new ToolArgsError(violations)
    const now = this.now()
    const eventId = randomUUID()
    const current = store.currentGoal()
    if (submission.kind === 'create') {
      if (current !== null && current.version > 0) {
        throw new ToolArgsError(['a goal already exists; submit kind "revise" with the complete revised goal'])
      }
      store.transaction(() => {
        const goal = current ?? {
          id: brandString<GoalId>(randomUUID()), title: submission.title, description: submission.description,
          aiUnderstanding: submission.understanding, status: 'exploring' as const, version: 0, createdAt: now, updatedAt: now,
        }
        if (current === null) {
          store.insertGoal(goal)
          store.bindLearningSessionGoal(record.id, goal.id)
        }
        const after: LearningGoal = {
          ...goal, title: submission.title, description: submission.description, aiUnderstanding: submission.understanding,
          status: 'active', version: 1, updatedAt: now,
        }
        store.rejectProposedGoalEvents(goal.id, eventId, now)
        store.insertGoalEvent({
          id: eventId, goalId: goal.id, kind: 'create', fromVersion: 0, toVersion: 1, changeReason: '', before: null, after,
          proposal: {
            id: eventId, kind: 'create', title: submission.title, description: submission.description,
            aiUnderstanding: submission.understanding, baseline: submission.baseline, expectations: submission.expectations,
            timeConstraint: submission.timeConstraint, scope: [...submission.scope], limits: [...submission.limits],
            changeReason: '', createdAt: now,
          },
          status: 'proposed', createdAt: now, confirmedAt: null,
        })
      })
    } else {
      const goal = current
      if (goal === null || goal.version === 0) throw new ToolArgsError(['there is no goal to revise yet'])
      store.transaction(() => {
        const after: LearningGoal = {
          ...goal, title: submission.title, description: submission.description, aiUnderstanding: submission.understanding,
          version: goal.version + 1, updatedAt: now,
        }
        store.rejectProposedGoalEvents(goal.id, eventId, now)
        store.insertGoalEvent({
          id: eventId, goalId: goal.id, kind: 'revise', fromVersion: goal.version, toVersion: after.version,
          changeReason: submission.changeReason, before: goal, after,
          proposal: {
            id: eventId, kind: 'revise', title: submission.title, description: submission.description,
            aiUnderstanding: submission.understanding, baseline: submission.baseline, expectations: submission.expectations,
            timeConstraint: submission.timeConstraint, scope: [...submission.scope], limits: [...submission.limits],
            changeReason: submission.changeReason, createdAt: now,
          },
          status: 'proposed', createdAt: now, confirmedAt: null,
        })
      })
    }
    // The proposal is on show at the end of the dialogue: the words the turn still has only point the learner to it.
    this.ctx.agents.get(sessionId)?.inject(this.learningNote(GOAL_SUBMITTED_NOTE))
    this.publish()
  }

  /**
   * Record something the learner produced during tutoring. A step that ended takes no more evidence: the call
   * is answered with the coverage its records hold and nothing is stored.
   * @param sessionId - the tutoring session.
   * @param submission - the evidence.
   * @returns how the action's success criteria stand now.
   */
  recordEvidence(sessionId: SessionId, submission: EvidenceSubmission): EvidenceResult {
    const store = this.requireStore()
    const action = this.tutoringAction(sessionId)
    if (submission.concept.trim() === '') throw new ToolArgsError(['concept must name the knowledge item'])
    if (submission.content.trim() === '') throw new ToolArgsError(['content must quote what the learner wrote'])
    if (submission.content.length > EVIDENCE_CONTENT_CHARS) {
      throw new ToolArgsError([`content is longer than ${EVIDENCE_CONTENT_CHARS} characters`])
    }
    if (submission.criteria.length === 0) throw new ToolArgsError(['criteria needs at least one index'])
    for (const index of submission.criteria) {
      if (index < 0 || index >= action.successCriteria.length) {
        throw new ToolArgsError([`criteria index ${index} is outside the action's ${action.successCriteria.length} success criteria`])
      }
    }
    // A wrong pick is the learner's last answer, and it passes no standard: the pass is refused, and the tutor has them try again.
    const wrong = this.wrongPicks.get(sessionId)
    if (submission.outcome === 'pass' && wrong !== undefined && quotesWithin(submission.content, wrong)) {
      throw new ToolArgsError(['the learner picked a wrong option for their last answer: record it with outcome "fail", and let them try again before a pass'])
    }
    // The conversation of a step that ended is history: what the agent files for it changes nothing, so the
    // call is answered with the coverage the records hold and stores no evidence.
    if (ended(action)) return coverageOf(action, store.evidenceForAction(action.id))
    const now = this.now()
    let result: EvidenceResult = { coveredCriteria: [], pendingCriteria: [], allCovered: false }
    // Written inside the transaction; a holder keeps the value visible after it.
    const recorded = { verified: false }
    store.transaction(() => {
      const item = this.knowledgeAfterEvidence(action.goalId, submission.concept, submission.outcome, now)
      store.insertEvidence({
        id: brandString<EvidenceId>(randomUUID()), actionId: action.id, knowledgeId: item.id, concept: item.concept,
        evidenceType: submission.evidenceType, content: submission.content, outcome: submission.outcome,
        criterionIndexes: [...submission.criteria], createdAt: now,
      })
      result = coverageOf(action, store.evidenceForAction(action.id))
      // A verification open on the action is over once passing evidence covers every standard.
      recorded.verified = result.allCovered && this.verifications.has(action.id)
    })
    const run = this.verifications.get(action.id)
    if (run === undefined) {
      // The tutoring agent is told in its own turn that the step is taught, so that it closes the step instead of asking on.
      if (result.allCovered) this.ctx.agents.get(sessionId)?.inject(this.learningNote(STANDARDS_MET_NOTE))
      this.publish()
    } else if (recorded.verified) {
      run.dispose()
      this.verifications.delete(action.id)
      // The tutoring agent is told in its own turn, so that it does not go on asking or teaching.
      this.ctx.agents.get(sessionId)?.inject(this.learningNote(VERIFICATION_PASSED_NOTE))
      this.complete(action, 'action_completed', `验证通过：行动「${action.title}」已完成。`)
    } else {
      // A standard this evidence covered leaves the verification: no question is asked for it again.
      run.pending = run.pending.filter(index => result.pendingCriteria.includes(index))
      this.publish()
    }
    return result
  }

  /**
   * Store a knowledge gap the tutoring agent reported.
   * @param sessionId - the tutoring session.
   * @param submission - the gap.
   */
  flagGap(sessionId: SessionId, submission: GapFlagSubmission): void {
    const store = this.requireStore()
    const action = this.tutoringAction(sessionId)
    const required: readonly (readonly [string, string])[] = [
      ['gap', submission.gap], ['whyItBlocks', submission.whyItBlocks], ['minimumNeeded', submission.minimumNeeded],
    ]
    for (const [field, value] of required) {
      if (value.trim() === '') throw new ToolArgsError([`${field} must not be blank`])
    }
    store.insertGapFlag({
      id: brandString<GapFlagId>(randomUUID()), actionId: action.id, gap: submission.gap, whyItBlocks: submission.whyItBlocks,
      minimumNeeded: submission.minimumNeeded, status: 'open', createdAt: this.now(),
    })
    this.publish()
  }

  /**
   * Store a goal change the tutoring agent proposed; it waits for the learner. The tutoring conversation is
   * told in its own turn that the goal is unchanged until then, and the next card it shows comes without replies.
   * @param sessionId - the tutoring session.
   * @param submission - the proposed change.
   */
  proposeGoalChange(sessionId: SessionId, submission: GoalChangeSubmission): void {
    const store = this.requireStore()
    const action = this.tutoringAction(sessionId)
    const required: readonly (readonly [string, string])[] = [
      ['title', submission.title], ['description', submission.description], ['reason', submission.reason],
    ]
    for (const [field, value] of required) {
      if (value.trim() === '') throw new ToolArgsError([`${field} must not be blank`])
    }
    const goal = store.goal(action.goalId)
    if (goal === null) throw new HarnessError('the goal of this action is no longer stored', 'LEARNING_NOT_FOUND')
    const profile = store.getProfile()
    const now = this.now()
    const eventId = randomUUID()
    const changeReason = submission.reuseAnalysis.trim() === ''
      ? submission.reason
      : `${submission.reason}（已有成果：${submission.reuseAnalysis}）`
    store.transaction(() => {
      const after: LearningGoal = {
        ...goal, title: submission.title, description: submission.description, version: goal.version + 1, updatedAt: now,
      }
      store.rejectProposedGoalEvents(goal.id, eventId, now)
      store.insertGoalEvent({
        id: eventId, goalId: goal.id, kind: 'revise', fromVersion: goal.version, toVersion: after.version,
        changeReason, before: goal, after,
        proposal: {
          id: eventId, kind: 'revise', title: submission.title, description: submission.description,
          aiUnderstanding: goal.aiUnderstanding, baseline: profile?.baseline ?? '', expectations: profile?.expectations ?? '',
          timeConstraint: profile?.timeConstraint ?? '', changeReason,
          // The tutoring agent restates the goal in one description; the page reads the scope and the limits from it.
          scope: [], limits: [], createdAt: now,
        },
        status: 'proposed', createdAt: now, confirmedAt: null,
      })
    })
    // The tutoring agent hears in its own turn that its proposal waits for the learner, so that the turn does not
    // speak as though the goal had changed; the card it ends that turn with comes without replies. The proposal
    // records the conversation that made it, so a later decline reaches that conversation and no other.
    this.goalProposers.set(eventId, sessionId)
    this.repliesCleared.add(sessionId)
    this.ctx.agents.get(sessionId)?.inject(this.learningNote(GOAL_CHANGE_PROPOSED_NOTE))
    this.publish()
  }

  /**
   * Store a card the agent ended one of its turns with, so the page can take the learner's answer to it.
   * @param sessionId - the conversation that showed the card.
   * @param card - the card.
   * @param callId - the tool call that showed it; the card's id.
   */
  showCard(sessionId: SessionId, card: LearningCard, callId: CardId): void {
    const store = this.requireStore()
    const record = store.learningSession(sessionId)
    if (record === null || record.mode === 'decide') {
      throw new ToolArgsError(['show_card runs only in a conversation the learner reads'])
    }
    // A goal dialogue has no action; a tutoring conversation's preset follows its action's tool tier.
    const preset = record.actionId === null ? PRESET_GOAL : this.presetFor(this.tutoringAction(sessionId))
    // A question a verification asks comes without replies: the learner answers it in their own words, and a
    // reply would be an answer the agent wrote.
    const verifying = record.actionId !== null && this.verifications.has(record.actionId)
    const asked = verifying && (card.kind === 'fill' || card.kind === 'choice')
    // So does the first card after the tutoring proposed a goal change: whether the goal changes is for the
    // learner to settle on the page, and a reply would only send the agent's words into the conversation.
    const proposed = this.repliesCleared.delete(sessionId)
    store.insertCard({
      callId, actionId: record.actionId, sessionId: record.id, dshSessionId: sessionId, preset,
      card: asked || proposed ? { ...card, chips: [] } : card, createdAt: this.now(),
    })
  }

  /**
   * Record how the learner answered a card, and have the agent answer to it. The first answer is the one kept.
   * @param callId - the card.
   * @param answer - the option the learner picked, or what they wrote.
   * @param signal - request cancellation.
   * @returns the answer as it is kept, with whether it was right; null when the agent judges it.
   */
  @Remote
  async answerCard(callId: CardId, answer: string, signal: AbortSignal): Promise<LearningCardAnswer> {
    signal.throwIfAborted()
    const store = this.requireStore()
    const card = store.card(callId)
    if (card === null || (card.card.kind !== 'choice' && card.card.kind !== 'fill')) {
      throw new RemoteError('learning/no-card', 'This card takes no answer.', {})
    }
    if (card.answer !== null) return { callId, answer: card.answer, correct: card.correct }
    const verdict = card.card.kind === 'choice' ? choiceVerdict(card.card, answer) : fillVerdict(card.card, answer)
    if (answer.trim() === '' || answer.length > CARD_ANSWER_CHARS || (card.card.kind === 'choice' && verdict === null)) {
      throw new RemoteError('learning/bad-answer', 'This is not an answer the card takes.', {})
    }
    store.storeCardAnswer(callId, answer, verdict, this.now())
    if (card.card.kind === 'choice' && verdict === false) this.wrongPicks.set(card.dshSessionId, answer)
    else this.wrongPicks.delete(card.dshSessionId)
    // The learner's answer reaches the agent as their own turn, as though they had typed it. The verdict the page
    // shows on it reaches the agent ahead of it, so that the agent's reply and its evidence say the same.
    const agent = await this.ensureAgent(card.dshSessionId, card.preset, signal)
    if (verdict !== null) agent.inject(this.learningNote(cardVerdictNote(card.card.kind === 'choice', verdict)))
    agent.followup(this.userTurn(answer))
    return { callId, answer, correct: verdict }
  }

  /**
   * Run what the learner wrote on a code card. The run reaches no model: the learner may run a card as often as
   * they like, and the agent hears of it only when they hand it in.
   * @param callId - the code card.
   * @param code - the code as the learner wrote it.
   * @param signal - request cancellation.
   * @returns what the run printed, how it ended, and how long it took.
   */
  @Remote
  async runCode(callId: CardId, code: string, signal: AbortSignal): Promise<LearningCodeRun> {
    signal.throwIfAborted()
    const card = this.codeCard(callId)
    // A card the learner handed in is closed: what the agent judged is the code of that moment.
    if (card.answer !== null) throw new RemoteError('learning/no-card', 'This code card was handed in.', {})
    if (code.trim() === '' || code.length > CARD_CODE_CHARS) {
      throw new RemoteError('learning/bad-code', 'This is not code a card runs.', {})
    }
    // A code card runs where the `full` tier's tools do, so that the practice files the agent prepared are in reach.
    const run = await runLearningCode(card.card.language, code, {
      directory: this.resolved.workspaceDirectory,
      defaultTimeoutSeconds: this.resolved.codeTimeoutSeconds,
      maxTimeoutSeconds: this.resolved.codeMaxTimeoutSeconds,
      maxOutputChars: this.resolved.codeMaxOutputChars,
    }, this.resolved.codeTimeoutSeconds, signal)
    this.lastRuns.set(callId, run)
    return run
  }

  /**
   * Hand the code the learner wrote on a code card, with what its last run printed, to the agent as the learner's own
   * turn. The code is the code of that run, so the agent judges what ran.
   * @param callId - the code card.
   * @param signal - request cancellation.
   * @returns the answer as it is kept; the agent judges it.
   */
  @Remote
  async submitCode(callId: CardId, signal: AbortSignal): Promise<LearningCardAnswer> {
    signal.throwIfAborted()
    const card = this.codeCard(callId)
    // The first hand-in is the one kept: a repeated one neither stores again nor wakes the agent again.
    if (card.answer !== null) return { callId, answer: card.answer, correct: card.correct, ...(card.run === null ? {} : { run: card.run }) }
    const run = this.lastRuns.get(callId)
    if (run === undefined) throw new RemoteError('learning/no-run', 'The code was not run since it last changed.', {})
    this.requireStore().storeCardAnswer(callId, run.code, null, this.now(), run)
    const agent = await this.ensureAgent(card.dshSessionId, card.preset, signal)
    agent.followup(this.userTurn(codeRunTurn(run)))
    return { callId, answer: run.code, correct: null, run }
  }

  /**
   * The code card of that id, handed in or not.
   * @param callId - the card.
   * @returns the card.
   */
  private codeCard(callId: CardId): LearningCardRecord {
    const card = this.requireStore().card(callId)
    if (card === null || card.card.kind !== 'code') {
      throw new RemoteError('learning/no-card', 'There is no code card of that id.', {})
    }
    return card
  }

  /**
   * The answers a conversation's cards have taken, so a page opened again shows them as answered.
   * @param sessionId - the conversation.
   * @returns every answered card of that conversation, oldest first.
   */
  @Remote
  cardAnswers(sessionId: SessionId): LearningCardAnswer[] {
    return this.requireStore().answeredCards(sessionId)
  }

  // ---- conversation worlds -----------------------------------------------------

  /**
   * Give a newly created or resumed learning agent its persona, its tier's extra tools, and the model in use.
   * A learning conversation arrives here however it opens: through the service's own resume, or through the
   * conversation page.
   */
  private composeWorld(agent: Agent): void {
    const store = this.requireStore()
    const record = store.learningSession(agent.session.id)
    if (record === null) return
    this.useModel(agent, this.ctx.agentDefaultModel.currentSelection())
    const action = record.actionId === null ? null : store.action(record.actionId)
    if (record.mode === 'decide') {
      this.addPersona(agent, DECISION_PROMPT)
      return
    }
    if (record.mode === 'onboarding' || action === null) {
      this.addPersona(agent, GOAL_PROMPT)
      return
    }
    // A step back from a branch is not a revisit: the conversation goes on where it stood. One whose last word about
    // the step says it was set aside hears that it is back before its first turn. A step the learner only revisits
    // takes no more evidence: its conversation says so, or the tutor would keep filing it. A step not yet started is
    // written as in progress right after its conversation opens, so only a step that ended counts as a revisit.
    const revisited = ended(action)
    if (revisited) this.revisits.add(agent)
    else this.tellStepBack(agent)
    this.addPersona(agent, this.teachingPersona(action, revisited))
    if (action.toolTier === 'code') {
      const directory = join(this.resolved.workspaceDirectory, 'scratch', action.id)
      agent.ctx.effect(() => agent.ctx.tools.register(createRunSnippetTool({
        directory,
        defaultTimeoutSeconds: this.resolved.codeTimeoutSeconds,
        maxTimeoutSeconds: this.resolved.codeMaxTimeoutSeconds,
        maxOutputChars: this.resolved.codeMaxOutputChars,
      })), 'learning: run_snippet')
    }
  }

  /** Register a conversation's complete persona. A later registration of the same conversation replaces the earlier one. */
  private addPersona(agent: Agent, text: string): void {
    agent.ctx.effect(() => agent.ctx.systemPrompt.section({ name: PERSONA_SECTION, order: 0, text, complete: true }), 'learning: persona')
  }

  /**
   * The persona of a step's conversation: its tutoring prompt and learning context, with what a revisit adds when the
   * step has ended.
   * @param action - the step the conversation belongs to.
   * @param revisited - whether the step has ended and the learner only reads and asks.
   * @returns the complete persona.
   */
  private teachingPersona(action: LearningAction, revisited: boolean): string {
    const revisit = revisited ? '\n\n【回看】这一步已经结束或暂时搁置，用户只是回看当时的对话、顺便提问。照常回答，不要再记证据、不要再提交验证。' : ''
    return teachPrompt(action, this.tutoringContext(action)) + revisit
  }

  /** The "学习上下文" block of one action. */
  private tutoringContext(action: LearningAction): string {
    const store = this.requireStore()
    const goal = store.goal(action.goalId)
    const branch = action.branchId === null ? null : store.branch(action.branchId)
    return teachContext({
      goalTitle: goal?.title ?? '',
      goalDescription: goal?.description ?? '',
      baseline: store.getProfile()?.baseline ?? '',
      preferences: store.getPreferences(),
      action,
      knowledge: store.knowledgeForGoal(action.goalId),
      branch: branch === null
        ? null
        : { knowledgeGap: branch.knowledgeGap, minimumScope: branch.minimumScope, exitCondition: branch.exitCondition },
    })
  }

  /**
   * Create a learning agent and its session record.
   * @returns the owned handle.
   */
  private async openAgent(options: {
    readonly mode: LearningSessionMode
    readonly goalId: GoalId | null
    readonly actionId: ActionId | null
    readonly preset: string | null
    /** Hide the session from session lists; used by the private decision. */
    readonly side?: true
    /** Title pinned on the new conversation; without it the first message names it. */
    readonly title?: string
    readonly setup?: (agentCtx: Context) => void
  }): Promise<AgentHandle> {
    const store = this.requireStore()
    const sessionId = SessionId(`session-${randomUUID()}`)
    store.insertLearningSession({
      id: randomUUID(), goalId: options.goalId, actionId: options.actionId, dshSessionId: sessionId, mode: options.mode,
      status: 'open', summary: '', startedAt: this.now(), endedAt: null,
    })
    try {
      const handle = await this.ctx.agents.create({
        sessionId,
        meta: {
          cwd: this.resolved.workspaceDirectory,
          ...(options.side === true ? { origin: 'side' as const } : {}),
          ...(options.preset === null ? {} : { agentPreset: options.preset }),
        },
        agentOptions: this.modelOptions(),
        setup: async (agentCtx) => {
          installModelSelection(agentCtx)
          if (options.preset !== null) await this.ctx.agentPresets.mount(agentCtx, options.preset)
          options.setup?.(agentCtx)
        },
      })
      this.title(handle.agent.session, options.title)
      this.handles.add(handle)
      return handle
    } catch (error: unknown) {
      store.deleteLearningSession(sessionId)
      throw error
    }
  }

  /**
   * Pin the title of one learning conversation, so a session list names the goal
   * dialogue or the step and no model call is spent on inventing a title.
   * @param session - the conversation's session.
   * @param title - the title; undefined leaves the session's title alone.
   */
  private title(session: Session, title: string | undefined): void {
    if (title === undefined) return
    const titles = this.ctx.get('sessionTitle')
    if (titles === undefined) {
      this.ctx.logger.warn('learning: no session-title service is mounted; learning conversations keep their default titles')
      return
    }
    titles.rename(session, title)
  }

  /** The live agent of a learning session, resuming it with its preset when it is cold. */
  private async ensureAgent(sessionId: SessionId, preset: string, signal: AbortSignal): Promise<Agent> {
    const live = this.ctx.agents.get(sessionId)
    if (live !== undefined) return live
    signal.throwIfAborted()
    const handle = await this.ctx.agents.resume({
      resumeSessionId: sessionId,
      agentOptions: this.modelOptions(),
      signal,
      setup: async (agentCtx) => {
        installModelSelection(agentCtx)
        await this.ctx.agentPresets.mount(agentCtx, preset)
      },
    })
    return handle.agent
  }

  private async release(handle: AgentHandle): Promise<void> {
    /* v8 ignore next -- the disposer has already disposed and dropped every handle it held */
    if (!this.handles.delete(handle)) return
    await handle.dispose()
  }

  private modelOptions(): AgentOptions {
    return { ...this.ctx.agentDefaultModel.currentSelection() }
  }

  /**
   * Put a learning conversation on the model in use. A conversation records the model its requests used and keeps
   * it when it resumes, so it is told the model each time it opens and whenever a model is chosen. The model is
   * read again at the start of each step, so a step that has begun preparing is not touched.
   * @param agent - the conversation's live agent.
   * @param selection - the model to use; a choice that names no route leaves the conversation alone.
   */
  private useModel(agent: Agent, selection: Readonly<ModelSelection>): void {
    if (selection.provider.trim() === '' || selection.model.trim() === '') return
    agent.model.select(selection)
  }

  private modelConfigured(): boolean {
    const selection = this.ctx.agentDefaultModel.currentSelection()
    if (selection.provider.trim() === '' || selection.model.trim() === '') return false
    // Until the route has been asked about, the model counts as callable: the answer arrives with the next
    // snapshot.
    return this.modelRoute?.key !== modelRouteKey(selection) || this.modelRoute.ready
  }

  /**
   * Ask whether the route offers the model in use, and publish when the answer changed. A route that names
   * a credential offers no model until its key is stored; a route that names none, such as a local gateway,
   * offers its models as soon as it is declared.
   */
  private askModelRoute(): void {
    const selection = this.ctx.agentDefaultModel.currentSelection()
    const provider = selection.provider.trim()
    if (provider === '') return
    const key = modelRouteKey(selection)
    const model = selection.model.trim()
    this.modelRouteCheckedAt = Date.now()
    void this.ctx.llm.isModelInCatalog(provider, model).then((ready) => {
      this.setModelRoute(key, ready)
    }, (error: unknown) => {
      this.ctx.logger.warn(`learning: could not read whether the model route offers its model: ${String(error)}`)
      this.setModelRoute(key, false)
    })
  }

  /** Record the route's answer and publish the change; an unchanged answer publishes nothing. */
  private setModelRoute(key: string, ready: boolean): void {
    if (this.modelRoute?.key === key && this.modelRoute.ready === ready) return
    this.modelRoute = { key, ready }
    if (this.store !== null) this.publish()
  }

  /** The snapshot's reachability field; absent while no probe has answered, and for a route with nothing to ask. */
  private reachability(): { modelReachable?: boolean } {
    const reachable = this.gateway?.reachable
    return reachable === undefined || reachable === null ? {} : { modelReachable: reachable }
  }

  /**
   * Ask whether the selected route's endpoint answers, and publish when the answer changed. Only a route the
   * adapter declares without a catalog of its own — a local gateway, a self-hosted server — is asked, by its
   * model listing: that is the one request the product makes to it before a conversation, and a catalog
   * route would answer from the catalog without a network call. A probe in flight or an answer of reachable keeps a
   * second one from going out unless forced; a failure is asked again when the retry it schedules fires, and when a
   * snapshot is published after the retry interval. The answer reaches the pages with the next snapshot; the probe
   * itself never throws to a page.
   * @param force - probe again at once, for an event that may have moved the endpoint or its key.
   */
  private askGateway(force = false): void {
    const provider = this.ctx.agentDefaultModel.currentSelection().provider.trim()
    if (provider === '' || !this.declaresEndpoint(provider)) {
      this.setGateway(provider, null, null)
      return
    }
    const answered = this.gateway?.key === provider ? this.gateway.reachable : null
    const inFlight = this.probing?.provider === provider
    if (!force && (inFlight || answered === true)) return
    this.stopProbe()
    const controller = new AbortController()
    this.probing = { provider, controller }
    this.lastProbe = { provider, at: Date.now() }
    const timeout = setTimeout(() => { controller.abort() }, this.resolved.probeTimeoutMs)
    void this.ctx.llm.discoverModels(PI_AI_DISCOVERY_NS, { provider }, controller.signal).then(() => {
      this.setGateway(provider, true, controller)
    }, (error: unknown) => {
      // Only a request that could not be completed counts as unreachable: a failure of the listing itself
      // (an unregistered discovery, an unusable stored key, a protocol with no listing) says nothing about
      // the endpoint, so the last answer stands, and keeps its retry when that answer is a failure.
      const failed = error instanceof HarnessError && (error.code === 'ABORTED' || error.code === 'DISCOVERY_FAILED')
      this.ctx.logger.debug(`learning: the model route "${provider}" ${failed ? 'did not answer its probe' : 'could not be probed'}: ${String(error)}`)
      this.setGateway(provider, failed ? false : answered, controller)
    }).finally(() => { clearTimeout(timeout) })
  }

  /** Whether the adapter declares the route without a catalog of its own, so that it has an endpoint to ask. */
  private declaresEndpoint(provider: string): boolean {
    return this.ctx.llm.listConfigurableProviders().some(route => route.provider === provider && route.declared === true)
  }

  /**
   * Record the probe's answer for its route, schedule the retry a failure calls for, and publish a changed
   * answer. An answer that arrives after a newer probe went out, or after shutdown, is dropped.
   * @param key - the route the probe asked about.
   * @param reachable - whether its endpoint answered; null for a route with no endpoint of its own to ask.
   * @param probe - the probe that answered; null when no request went out.
   */
  private setGateway(key: string, reachable: boolean | null, probe: AbortController | null): void {
    if (probe !== null && this.probing?.controller !== probe) return
    this.probeDone(probe)
    const changed = this.gateway?.key !== key || this.gateway.reachable !== reachable
    this.gateway = { key, reachable }
    /* v8 ignore next -- shutdown aborts the probe and its retry first, so no caller reaches a closed store here */
    if (this.store === null) return
    // A failure is asked again on its own, so a gateway that comes back clears the warning without a write.
    if (reachable === false && this.probeRetry === null) {
      this.probeRetry = setTimeout(() => {
        this.probeRetry = null
        this.askGateway()
      }, this.resolved.probeRetryMs)
    }
    if (changed) this.publish()
  }

  /** Note the probe as finished; a null probe, or one already replaced, has nothing to finish. */
  private probeDone(probe: AbortController | null): void {
    if (probe !== null && this.probing?.controller === probe) this.probing = null
  }

  /** Abort the probe in flight and drop the retry a failure scheduled; shutdown and a new probe call this. */
  private stopProbe(): void {
    if (this.probeRetry !== null) {
      clearTimeout(this.probeRetry)
      this.probeRetry = null
    }
    this.probing?.controller.abort()
    this.probing = null
  }

  private presetFor(action: LearningAction): string {
    return action.toolTier === 'full' ? PRESET_FULL : PRESET_LEARN
  }

  private userTurn(text: string): UserMessage {
    return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  }

  private learningNote(text: string): UserMessage {
    return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'nstep-learning', form: 'instructions' } })
  }

  /**
   * A turn the page sends for the learner, as when a button starts, resumes, or completes a step. The model reads the
   * same words as the learner's own turn; the page shows it as a row that says the product sent it, not as a bubble.
   * @param text - the words the page sends.
   * @returns the message to follow up the conversation with.
   */
  private pageTurn(text: string): UserMessage {
    return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'nstep-learning' } })
  }

  // ---- verification ------------------------------------------------------------

  private async beginVerification(action: LearningAction, pending: number[], signal: AbortSignal): Promise<SessionId> {
    const store = this.requireStore()
    const sessionId = action.sessionId
    /* v8 ignore next -- requestComplete refuses an action without a conversation before it comes here */
    if (sessionId === null) throw new HarnessError('this action has no conversation to verify in', 'LEARNING_NOT_TEACHING')
    const agent = await this.ensureAgent(sessionId, this.presetFor(action), signal)
    let userAnswers = 0
    // The product's own request below reaches the conversation as the learner's words; it is no answer to verify.
    const stopCounting = agent.ctx.on('session/event', (session, event) => {
      if (session === agent.session && event.type === 'user/message' && event.data.source.kind === 'user'
        && extractTextContent(event.data.content) !== COMPLETE_REQUEST) {
        userAnswers += 1
      }
    })
    const unregister = agent.ctx.tools.register(createVerificationTool({
      userAnswers: () => userAnswers,
      submit: (verdicts, userAnswer) => Promise.resolve(this.settleVerification(action.id, verdicts, userAnswer)),
    }))
    this.verifications.set(action.id, {
      pending: [...pending],
      failed: [],
      dispose: () => {
        unregister()
        stopCounting()
      },
    })
    store.updateAction({ ...action, status: 'awaiting_verification' })
    // Every pending index numbers one of the action's own criteria, as its coverage numbered them.
    /* v8 ignore next -- a pending index always names one of the action's own criteria */
    const unproven = pending.map(index => ({ index, criterion: action.successCriteria[index] ?? '' }))
    agent.inject(this.learningNote(verificationInstruction(unproven)))
    agent.followup(this.pageTurn(COMPLETE_REQUEST))
    this.publish()
    return sessionId
  }

  private settleVerification(
    actionId: ActionId, verdicts: VerificationVerdict[], userAnswer: string,
  ): VerificationResult {
    const store = this.requireStore()
    const run = this.verifications.get(actionId)
    const action = store.action(actionId)
    if (action === null) throw new HarnessError('no verification is open for this action', 'LEARNING_NOT_VERIFYING')
    // The verdicts of a verification that is no longer in memory are taken after its records.
    if (run === undefined) return this.settleLateVerdicts(action, verdicts, userAnswer)
    // A verdict on a standard that passing evidence already covers says nothing the page does not show, so it
    // is dropped: an agent that files the evidence of its own question and then judges every standard would
    // otherwise wait out a refusal.
    const covered = new Set(coveredCriteria(action, store.evidenceForAction(action.id)))
    const fresh = verdicts.filter(verdict => !covered.has(verdict.index))
    for (const verdict of fresh) {
      // A standard the verification judged failed is taught again while the others wait for their question: the
      // agent judges the learner's next attempt as it judged the first.
      if (!run.pending.includes(verdict.index) && !run.failed.includes(verdict.index)) {
        throw new ToolArgsError([`criterion ${verdict.index} is not waiting for verification; verify only ${run.pending.join(', ')}`])
      }
    }
    const judged = fresh.map(verdict => verdict.index)
    // The agent asks one question at a time. A standard leaves the verification as it is judged and as passing
    // evidence covers it; the rest still wait for their question.
    const asking = (uncovered: number[]): number[] => run.pending.filter(index => uncovered.includes(index) && !judged.includes(index))
    const now = this.now()
    let remaining: number[] = []
    let waiting: number[] = []
    // Written inside the transaction; a holder keeps the declared type visible after it.
    const outcome = { completed: false, failed: false, open: false }
    store.transaction(() => {
      this.fileVerdicts(action, fresh, userAnswer, now)
      remaining = pendingCriteria(action, store.evidenceForAction(action.id))
      waiting = asking(remaining)
      if (remaining.length === 0) {
        outcome.completed = true
      } else if (waiting.length > 0) {
        outcome.open = true
      } else if (action.verifyFailedCount + 1 >= MAX_VERIFY_FAILURES) {
        outcome.failed = true
      } else {
        store.updateAction({ ...action, status: 'in_progress', verifyFailedCount: action.verifyFailedCount + 1 })
      }
    })
    if (outcome.open) {
      // The verification goes on with the standards still waiting. A standard judged failed has left it: the
      // tutoring agent teaches it again meanwhile, and its next verdict on the standard is taken.
      run.pending = waiting
      run.failed = [...run.failed, ...fresh.filter(verdict => !verdict.passed).map(verdict => verdict.index)]
        .filter((index, position, all) => all.indexOf(index) === position && remaining.includes(index))
      this.publish()
      return { completed: false, pendingCriteria: waiting }
    }
    run.dispose()
    this.verifications.delete(action.id)
    if (outcome.completed) {
      this.complete(action, 'action_completed', `验证通过：行动「${action.title}」已完成。`)
    } else if (outcome.failed) {
      this.giveUp(action)
    } else {
      this.publish()
    }
    // The verification is over: nothing in it waits for a question any more.
    return { completed: outcome.completed, pendingCriteria: [] }
  }

  /**
   * Take the verdicts of a verification that is no longer in memory. A step that ended keeps its records as
   * they are: nothing is filed, and the answer says whether the step is completed and what its evidence covers.
   * A step still in tutoring, as after a restore, files them as a verification does; a failed standard is not
   * counted, as no verification is open to count it in.
   * @param action - the action the verdicts were submitted for.
   * @param verdicts - the verdicts, one per standard the agent judged.
   * @param userAnswer - the learner's answer, quoted.
   * @returns whether the action is completed and which of its criteria still lack passing evidence.
   * @throws ToolArgsError when a verdict names a standard the step does not have.
   */
  private settleLateVerdicts(action: LearningAction, verdicts: readonly VerificationVerdict[], userAnswer: string): VerificationResult {
    const store = this.requireStore()
    if (ended(action)) {
      // A step that ended asks no more questions, so it names no pending criterion: an agent that hears of uncovered
      // criteria here would keep putting questions to a step the page has already closed.
      return { completed: action.status === 'completed', pendingCriteria: [] }
    }
    for (const verdict of verdicts) {
      if (verdict.index < 0 || verdict.index >= action.successCriteria.length) {
        throw new ToolArgsError([`criterion ${verdict.index} is outside the action's ${action.successCriteria.length} success criteria`])
      }
    }
    // A verdict on a standard that passing evidence already covers is dropped, as it is in an open verification.
    const covered = new Set(coveredCriteria(action, store.evidenceForAction(action.id)))
    store.transaction(() => { this.fileVerdicts(action, verdicts.filter(verdict => !covered.has(verdict.index)), userAnswer, this.now()) })
    const remaining = pendingCriteria(action, store.evidenceForAction(action.id))
    if (remaining.length > 0) {
      this.publish()
      return { completed: false, pendingCriteria: remaining }
    }
    this.complete(action, 'action_completed', `验证通过：行动「${action.title}」已完成。`)
    return { completed: true, pendingCriteria: [] }
  }

  /**
   * File each verdict as the evidence of the learner's answer, moving the knowledge item it is filed under
   * as {@link masteryAfterEvidence} says. Run inside a transaction.
   * @param action - the action whose standards were judged.
   * @param verdicts - the verdicts to file.
   * @param userAnswer - the learner's answer, quoted.
   * @param now - the time of the change, in ISO form.
   */
  private fileVerdicts(action: LearningAction, verdicts: readonly VerificationVerdict[], userAnswer: string, now: string): void {
    const store = this.requireStore()
    for (const verdict of verdicts) {
      const item = this.knowledgeAfterEvidence(action.goalId, verdict.concept, verdict.passed ? 'pass' : 'fail', now)
      store.insertEvidence({
        id: brandString<EvidenceId>(randomUUID()), actionId: action.id, knowledgeId: item.id, concept: item.concept,
        evidenceType: action.toolTier === 'none' ? 'recall' : 'code', content: userAnswer,
        outcome: verdict.passed ? 'pass' : 'fail', criterionIndexes: [verdict.index], createdAt: now,
      })
    }
  }

  // ---- finishing an action -----------------------------------------------------

  /** Mark an action completed, grant demonstrated mastery, close its dialogue, and decide what is next. */
  private complete(action: LearningAction, trigger: LearningTrigger, detail: string): void {
    const store = this.requireStore()
    const now = this.now()
    store.transaction(() => {
      store.updateAction({ ...action, status: 'completed', completedAt: now })
      for (const record of store.evidenceForAction(action.id)) {
        if (record.outcome !== 'pass' || record.knowledgeId === null) continue
        const item = store.knowledge(record.knowledgeId)
        /* v8 ignore next -- every evidence record names a knowledge item the goal keeps */
        if (item === null) continue
        // Whatever note the last decision wrote about the item predates what the learner showed in this step;
        // the next decision writes the item again from the evidence.
        store.updateKnowledge({ ...item, description: '', mastery: 'demonstrated', lastAssessedAt: now, updatedAt: now })
      }
      this.rememberDialogueTail(action, now)
    })
    this.publish()
    this.requestDecision(trigger, detail)
  }

  /** Set aside an action the learner could not verify, and decide a smaller step. */
  private giveUp(action: LearningAction): void {
    const store = this.requireStore()
    const now = this.now()
    store.transaction(() => {
      store.updateAction({ ...action, status: 'replaced', verifyFailedCount: action.verifyFailedCount + 1 })
      // A tutoring conversation still open has the persona it was made with: tell it that the step is set aside.
      this.tellConversation(action, STEP_ENDED_NOTE)
      this.rememberDialogueTail(action, now)
    })
    this.publish()
    this.requestDecision('verify_failed_twice', `用户在行动「${action.title}」上连续 ${MAX_VERIFY_FAILURES} 次没有通过验证。`)
  }

  /** Capture the end of an action's dialogue and close its session record. */
  private rememberDialogueTail(action: LearningAction, now: string): void {
    const store = this.requireStore()
    const sessionId = action.sessionId
    if (sessionId === null) return
    this.lastTail = { actionId: action.id, sessionId, tail: this.dialogueTailOf(sessionId) }
    store.closeLearningSession(sessionId, '', now)
  }

  /**
   * Set an action aside: a verification open on it ends, its status becomes `status`, and the end of its
   * dialogue is kept for the next decision. Run inside a transaction.
   * @param action - the action that gives way.
   * @param status - what the action becomes: `replaced`, or `paused` for a step that comes back later.
   * @param now - the time of the change, in ISO form.
   */
  private setAside(action: LearningAction, status: 'replaced' | 'paused', now: string): void {
    const store = this.requireStore()
    this.verifications.get(action.id)?.dispose()
    this.verifications.delete(action.id)
    store.updateAction({ ...action, status })
    this.rememberDialogueTail(action, now)
    // A live tutoring agent has the persona it was made with: tell it in its own conversation that the step is set
    // aside, so it stops asking about a step the page has closed instead of reading the next turn as tutoring.
    this.tellConversation(action, status === 'paused' ? STEP_ASIDE_NOTE : STEP_ENDED_NOTE)
  }

  private dialogueTailOf(sessionId: SessionId): string {
    const agent = this.ctx.agents.get(sessionId)
    if (agent === undefined) return ''
    const lines: string[] = []
    for (const message of agent.session.deriveMessages()) {
      if (message.role === 'user') {
        lines.push(`user: ${extractTextContent(message.content)}`)
      } else if (message.role === 'assistant') {
        const text = extractTextContent(message.content)
        if (text.trim() !== '') lines.push(`assistant: ${text}`)
      }
    }
    const joined = lines.join('\n\n')
    return joined.length > DIALOGUE_TAIL_CHARS ? joined.slice(joined.length - DIALOGUE_TAIL_CHARS) : joined
  }

  // ---- the next-step decision --------------------------------------------------

  private requestDecision(trigger: LearningTrigger, detail: string): void {
    const earlier = this.pending
    this.pending = {
      trigger,
      detail: earlier === null ? detail : `${detail}\n另有早先留下的事项（${earlier.trigger}）：${earlier.detail}`,
    }
    this.lastRequest = { trigger, detail }
    if (this.draining !== null) return
    this.draining = this.drainDecisions().catch((error: unknown) => {
      this.ctx.logger.error(`learning: next-step decision crashed: ${String(error)}`)
    }).finally(() => { this.draining = null })
  }

  /** Run queued decisions one at a time; an action in progress holds later ones until it finishes. */
  private async drainDecisions(): Promise<void> {
    while (this.pending !== null) {
      // Nothing is decided for a goal that is closed, or once the service has shut down.
      const goal = this.store?.currentGoal()
      if (goal?.status !== 'active') {
        this.pending = null
        return
      }
      const store = this.requireStore()
      const request = this.pending
      // A gap report is the one trigger that may cut into an action in progress.
      if (request.trigger !== 'gap_flag' && this.currentAction(goal.id) !== null) return
      this.pending = null
      await this.runDecision(store, goal, request)
    }
  }

  private async runDecision(store: LearningStore, goal: LearningGoal, request: DecisionRequest): Promise<void> {
    this.decision = { phase: 'running', trigger: request.trigger }
    this.publish()
    const changes = this.learnerChanges
    try {
      this.sweepReviews(store)
      const submission = await this.askNextStep(goal.id, this.decisionContext(store, goal, request))
      // A decision the learner overtakes is discarded rather than applied to a goal it no longer describes.
      if (this.overtaken(store, changes)) return
      store.transaction(() => { this.applyNextStep(store, goal, submission) })
      if (request.trigger === 'gap_flag' && submission.decision !== 'start_branch') { this.settleGapFlags(store, goal.id) }
      // A branch the decision closed may leave no mainline step to continue.
      if (submission.decision === 'resume_mainline') this.requestDecisionWhenIdle(store, goal, 'branch_ended', '')
      this.decision = { phase: 'idle' }
    } catch (error: unknown) {
      this.decision = { phase: 'failed', trigger: request.trigger, error: toError(error).message }
      if (this.overtaken(store, changes)) return
    }
    this.publish()
  }

  /**
   * Whether the learner changed the goal while a decision was deciding, so that its result describes
   * a goal that no longer exists. Such a decision ends as if it had not run: there is nothing to retry.
   */
  private overtaken(store: LearningStore, changes: number): boolean {
    if (changes === this.learnerChanges && store.currentGoal()?.status === 'active') return false
    this.decision = { phase: 'idle' }
    this.publish()
    return true
  }

  private decisionContext(store: LearningStore, goal: LearningGoal, request: DecisionRequest): DecisionContext {
    const emptyProfile: LearningProfileText = { baseline: '', expectations: '', timeConstraint: '' }
    const gapFlags: DecisionGapFlag[] = store.gapFlagsForGoal(goal.id)
      .filter(flag => flag.status === 'open' || flag.status === 'accepted')
      .slice(0, 10)
      .map(flag => ({ gap: flag.gap, whyItBlocks: flag.whyItBlocks, minimumNeeded: flag.minimumNeeded }))
    return buildDecisionContext({
      trigger: request.trigger,
      triggerDetail: request.detail,
      goal,
      profile: store.getProfile() ?? emptyProfile,
      preferences: store.getPreferences(),
      knowledge: store.knowledgeForGoal(goal.id),
      evidence: store.recentEvidence(goal.id, 200),
      actions: store.actionsForGoal(goal.id),
      branches: store.branchesWithStatus(goal.id, ALL_BRANCH_STATUSES),
      gapFlags,
      dialogueTail: this.lastTail?.tail ?? '',
    })
  }

  /** Run one private, hidden decision session and return the submitted decision. */
  private async askNextStep(goalId: GoalId, context: DecisionContext): Promise<NextStepSubmission> {
    const store = this.requireStore()
    // Assigned inside the tool body and the error listener; a list keeps the declared type visible after the await.
    const staged: NextStepSubmission[] = []
    const rejections: HarnessError[] = []
    const failures: Error[] = []
    let attempts = 0
    // Set by the timer below; a holder keeps the declared type visible after the await.
    const clock = { timedOut: false }
    // The refusal that ends the decision cancels its agent, which exists only after the tool below is built.
    const opened: { agent: Agent | undefined } = { agent: undefined }
    const terminal = (message: string): HarnessError => new HarnessError(message, 'LEARNING_DECISION_REJECTED')
    const tool = createNextStepTool({
      accept: (submission) => {
        const violations = validateNextStep(submission, this.nextStepFacts(store, goalId))
        if (violations.length === 0) {
          staged.push(submission)
          return
        }
        throw new ToolArgsError(violations)
      },
      rejected: (message) => {
        attempts += 1
        if (attempts <= this.resolved.maxDecisionRetries) return null
        const exhausted = terminal(`the next step was rejected ${attempts} times: ${message}`)
        rejections.push(exhausted)
        opened.agent?.cancel({ kind: 'hook', reason: 'nstep-next-step-rejected' })
        return exhausted
      },
    })
    const owned = await this.openAgent({
      mode: 'decide', goalId, actionId: null, preset: null, side: true,
      setup: (agentCtx) => {
        agentCtx.effect(() => agentCtx.tools.register(tool), 'learning: submit_next_step')
        agentCtx.effect(() => agentCtx.tools.restrict({ allow: [] }), 'learning: decision tool mask')
      },
    })
    opened.agent = owned.agent
    const agent = owned.agent
    const stopErrors = this.ctx.on('agent/error', ({ agent: subject, error }) => {
      if (subject === agent && failures.length === 0) failures.push(toError(error))
    })
    const timer = setTimeout(() => {
      clock.timedOut = true
      agent.cancel({ kind: 'hook', reason: 'nstep-decision-timeout' })
    }, this.resolved.decisionTimeoutMs)
    try {
      agent.followup(this.userTurn(renderDecisionInput(context)))
      await agent.whenIdle()
      // A turn that ended with nothing submitted and nothing wrong is the model's own slip, a thought and no call:
      // it is asked once more, under the same time limit, before the learner is told the step was not decided.
      if (staged.length === 0 && !clock.timedOut && rejections.length === 0 && failures.length === 0) {
        agent.followup(this.userTurn(DECISION_NUDGE))
        await agent.whenIdle()
      }
    } finally {
      clearTimeout(timer)
      stopErrors()
    }
    const submitted = staged[0]
    const summary = submitted === undefined ? '模型没有提交下一步。' : `${submitted.decision}：${submitted.rationale}`
    store.updateLearningSessionSummary(agent.session.id, summary)
    if (submitted !== undefined && this.lastTail !== null && submitted.sessionSummary.trim() !== '') {
      store.updateLearningSessionSummary(this.lastTail.sessionId, submitted.sessionSummary)
    }
    await this.ctx.sessions.flush(agent.session)
    await this.release(owned)
    if (submitted !== undefined) return submitted
    if (clock.timedOut) throw new HarnessError(`the next step did not arrive within ${this.resolved.decisionTimeoutMs} ms`, 'LEARNING_DECISION_TIMEOUT')
    const [rejection] = rejections
    if (rejection !== undefined) throw rejection
    const [failure] = failures
    if (failure !== undefined) throw failure
    throw new HarnessError('the model ended the decision without submitting a next step', 'LEARNING_DECISION_MISSING')
  }

  private nextStepFacts(store: LearningStore, goalId: GoalId): NextStepFacts {
    const top = this.activeBranches(goalId).at(-1) ?? null
    const actions = store.actionsForGoal(goalId)
    return {
      nextBranchDepth: (top?.depth ?? 0) + 1,
      topBranch: top === null ? null : {
        minimumSuccessCriteria: top.minimumSuccessCriteria,
        coveredCriteria: branchCoverage(top, actions, id => store.evidenceForAction(id)),
      },
      canBranch: this.currentAction(goalId) !== null || actions.some(action => action.status === 'paused' || action.status === 'replaced'),
    }
  }

  /**
   * Store the decision the next-step tool accepted: knowledge updates first, then the branch or
   * action it names. It runs right after the acceptance, with no change the learner made in between.
   */
  private applyNextStep(store: LearningStore, goal: LearningGoal, submission: NextStepSubmission): void {
    const now = this.now()
    if (submission.decision === 'pause') {
      store.rejectProposedGoalEvents(goal.id, null, now)
      store.insertGoalEvent({
        id: randomUUID(), goalId: goal.id, kind: 'pause', fromVersion: goal.version, toVersion: goal.version,
        changeReason: submission.rationale, before: goal, after: { ...goal, status: 'paused' }, proposal: null,
        status: 'proposed', createdAt: now, confirmedAt: null,
      })
      return
    }
    const top = this.activeBranches(goal.id).at(-1) ?? null
    for (const update of submission.knowledgeUpdates) this.applyKnowledgeUpdate(store, goal.id, update, now)
    if (submission.decision === 'resume_mainline') {
      /* v8 ignore next -- validateNextStep, when the next-step tool accepted the decision, refuses leaving a branch that is not there */
      if (top === null) throw new HarnessError('there is no branch to leave', 'LEARNING_DECISION_REJECTED')
      store.updateBranch({ ...top, status: 'finished', closedAt: now })
      // A step of the branch still in progress gives way with it; the recommended steps give way next, and
      // restoring the set-aside step after that keeps it.
      for (const action of store.actionsWithStatus(goal.id, ['in_progress', 'awaiting_verification'])) {
        /* v8 ignore next -- only the innermost open step is ever in progress, and it lies in the branch being closed */
        if (action.branchId !== top.id) continue
        this.setAside(action, 'replaced', now)
      }
      this.replaceRecommended(store, goal.id)
      this.restoreReturnAction(store, top)
      return
    }
    this.replaceRecommended(store, goal.id)
    if (submission.decision === 'start_branch') {
      const proposal = submission.branchProposal
      const next = submission.nextAction
      /* v8 ignore next -- the next-step tool refuses a start_branch without a proposal and a first step */
      if (proposal === null || next === null) throw new HarnessError('start_branch needs a proposal and a first action', 'LEARNING_DECISION_REJECTED')
      const source = this.branchSource(store, goal.id)
      /* v8 ignore next -- the same validation refuses a start_branch with no earlier action to branch from */
      if (source === null) throw new HarnessError('there is no earlier action to branch from', 'LEARNING_DECISION_REJECTED')
      const branch: LearningBranch = {
        id: brandString<BranchId>(randomUUID()), goalId: goal.id, parentBranchId: top?.id ?? null, depth: (top?.depth ?? 0) + 1,
        sourceActionId: source.id, sourceActionTitle: source.title, knowledgeGap: proposal.knowledgeGap,
        whyRequired: proposal.whyRequired, minimumScope: proposal.minimumScope,
        minimumSuccessCriteria: [...proposal.successCriteria], exitCondition: proposal.exitCondition,
        returnPoint: proposal.returnPoint, returnActionId: source.id, status: 'in_progress', createdAt: now, closedAt: null,
      }
      if (source.status === 'in_progress' || source.status === 'awaiting_verification') {
        // A verification open on the step set aside ends with it; the step comes back to its tutoring when it returns.
        this.setAside(source, 'paused', now)
      }
      store.insertBranch(branch)
      this.insertAction(store, goal.id, submission, branch.id, now)
      return
    }
    this.insertAction(store, goal.id, submission, top?.id ?? null, now)
  }

  /**
   * The action a new branch leads back to: the one in progress, or else the last one set aside.
   * @param store - the open store.
   * @param goalId - the goal.
   * @returns the action, or null when there is none, which the rules refuse to branch from.
   */
  private branchSource(store: LearningStore, goalId: GoalId): LearningAction | null {
    // A branch is accepted only when such an action exists, as the next-step tool checked.
    /* v8 ignore next -- the last operand is reached only when there is none, which refuses the branch */
    return this.currentAction(goalId) ?? store.actionsWithStatus(goalId, ['paused', 'replaced']).at(-1) ?? null
  }

  private insertAction(store: LearningStore, goalId: GoalId, submission: NextStepSubmission, branchId: BranchId | null, now: string): void {
    const next = submission.nextAction
    // pause and resume_mainline return before they reach this, and validateNextStep refuses every other
    // decision that names no next action.
    /* v8 ignore next -- every decision that reaches this names a next action */
    if (next === null) return
    for (const concept of next.relatedKnowledge) this.knowledgeItem(goalId, concept, now)
    store.insertAction({
      id: brandString<ActionId>(randomUUID()), goalId, branchId, actionType: next.actionType, title: next.title,
      summary: next.summary, tasks: [...next.tasks], description: next.description, rationale: submission.rationale,
      successCriteria: [...next.successCriteria], estimatedMinutes: next.estimatedMinutes, toolTier: next.toolTier,
      size: next.size, difficulty: next.difficulty, alternatives: submission.alternativeActions.map(offer => ({ ...offer })),
      status: 'recommended', verifyFailedCount: 0,
      sequence: store.nextSequence(goalId), sessionId: null, createdAt: now, startedAt: null, completedAt: null,
    })
  }

  private applyKnowledgeUpdate(
    store: LearningStore, goalId: GoalId,
    update: { concept: string; description: string; mastery: LearningMastery }, now: string,
  ): void {
    const existing = store.knowledgeByConcept(goalId, update.concept) ?? this.itemNamed(store, goalId, update.concept)
    if (existing === null) {
      store.insertKnowledge({
        id: brandString<KnowledgeId>(randomUUID()), goalId, concept: update.concept, description: update.description,
        mastery: update.mastery, lastAssessedAt: null, updatedAt: now,
      })
      return
    }
    store.updateKnowledge({
      ...existing,
      description: update.description.trim() === '' ? existing.description : update.description,
      mastery: mergeReportedMastery(existing.mastery, update.mastery),
      updatedAt: now,
    })
  }

  /**
   * The knowledge item one piece of evidence is filed under, moved on by that evidence as {@link masteryAfterEvidence}
   * says.
   * @param goalId - the goal.
   * @param concept - the concept as the model wrote it.
   * @param outcome - whether the evidence passed.
   * @param now - the time of the change, in ISO form.
   * @returns the item as it stood before this evidence moved it.
   */
  private knowledgeAfterEvidence(goalId: GoalId, concept: string, outcome: 'pass' | 'fail', now: string): LearningKnowledgeItem {
    const store = this.requireStore()
    const item = this.knowledgeItem(goalId, concept, now)
    const mastery = masteryAfterEvidence(item.mastery, outcome)
    if (mastery !== item.mastery) store.updateKnowledge({ ...item, mastery, updatedAt: now })
    return item
  }

  /** Find or create the knowledge item of one concept; a new item starts unknown. */
  private knowledgeItem(goalId: GoalId, concept: string, now: string): LearningKnowledgeItem {
    const store = this.requireStore()
    const existing = store.knowledgeByConcept(goalId, concept) ?? this.itemNamed(store, goalId, concept)
    if (existing !== null) return existing
    const item: LearningKnowledgeItem = {
      id: brandString<KnowledgeId>(randomUUID()), goalId, concept, description: '', mastery: 'unknown', lastAssessedAt: null, updatedAt: now,
    }
    store.insertKnowledge(item)
    return item
  }

  /**
   * The knowledge item a concept names by its own name with a note added: an explanation behind a colon
   * ("DataFrame：内存里的二维表格") or a bracketed aside at its end ("医疗险与重疾险的区别（具体情形判断）").
   * Such a concept files under the item the goal keeps, not under a second one beside it. A concept that
   * names no item of the goal files under itself.
   * @param store - the goal's store.
   * @param goalId - the goal.
   * @param concept - the concept as the model wrote it.
   * @returns the item whose name the concept starts with, or null when none does.
   */
  private itemNamed(store: LearningStore, goalId: GoalId, concept: string): LearningKnowledgeItem | null {
    const name = /^([^：:（）()\s][^：:（）()]{0,39}?)\s*(?:[：:]\s*\S|[（(][^（）()]*[）)]\s*$)/.exec(concept)?.[1]?.trim()
    return name === undefined ? null : store.knowledgeByConcept(goalId, name)
  }

  /**
   * Put a finished or abandoned branch's saved action back as the next step. Run inside a transaction.
   * @param store - the goal's store.
   * @param branch - the branch that ended.
   */
  private restoreReturnAction(store: LearningStore, branch: LearningBranch): void {
    if (branch.returnActionId === null) return
    const returned = store.action(branch.returnActionId)
    if (returned === null || returned.status !== 'paused') return
    const back = { ...returned, status: 'recommended' as const, verifyFailedCount: 0 }
    store.updateAction(back)
    // A conversation still open heard, or still waits to hear, that the step was set aside: it hears now that the
    // step is back. One opened later is told as it opens.
    /* v8 ignore next -- only a step in progress is set aside for a branch, and a step in progress has a conversation */
    if (returned.sessionId !== null) {
      this.tellConversation(back, STEP_RETURNED_NOTE)
      // A conversation opened while the step was set aside was made the guide of a revisit: it is a tutor again.
      const agent = this.ctx.agents.get(returned.sessionId)
      if (agent !== undefined && this.revisits.delete(agent)) this.addPersona(agent, this.teachingPersona(back, false))
    }
  }

  /**
   * Send an instruction into the open conversation of a step. A conversation that is not open hears nothing: what it
   * heard is in its history, and a conversation that opens again is told what it needs as it opens.
   * @param action - the step whose conversation is told.
   * @param text - the instruction.
   */
  private tellConversation(action: LearningAction, text: string): void {
    if (action.sessionId === null) return
    this.ctx.agents.get(action.sessionId)?.inject(this.learningNote(text))
  }

  /**
   * Tell a conversation opening on a step that is not ended that the step is back, when the last word it heard about
   * the step says the step was set aside. A conversation open while a branch opens hears that word, and one open
   * while the branch is left hears that the step is back. A conversation closed before the branch is left is told
   * nothing in between, and one closed with a word still waiting loses that word: told nothing here, it answers its
   * next turn as if the step were still away.
   * @param agent - the conversation's agent, before its first turn.
   */
  private tellStepBack(agent: Agent): void {
    let last: StepWord | undefined
    // A word still waiting in the inbox is said by the turn about to start, before any word added now.
    const waiting = [...agent.inbox.nextStep, ...agent.inbox.nextTurn.slice(0, 1)]
    for (const message of agent.session.deriveMessages()) {
      if (message.role === 'user') last = stepWordOf(message) ?? last
    }
    for (const note of waiting) last = stepWordOf(note) ?? last
    if (last === 'away') agent.inject(this.learningNote(STEP_RETURNED_NOTE))
  }

  private abandonBranch(branch: LearningBranch, now: string): void {
    const store = this.requireStore()
    store.updateBranch({ ...branch, status: 'abandoned', closedAt: now })
    for (const action of store.actionsWithStatus(branch.goalId, ['in_progress', 'awaiting_verification', 'recommended'])) {
      if (action.branchId !== branch.id) continue
      this.setAside(action, 'replaced', now)
    }
    this.replaceRecommended(store, branch.goalId)
    this.restoreReturnAction(store, branch)
  }

  /**
   * Replace the recommended actions of a goal: the learner or a decision named another step. A step a branch set
   * aside and put back keeps its conversation, and that conversation last heard that the step is back: it hears now
   * that the step ended.
   * @param store - the goal's store.
   * @param goalId - the goal.
   */
  private replaceRecommended(store: LearningStore, goalId: GoalId): void {
    for (const action of store.actionsWithStatus(goalId, ['recommended'])) {
      store.updateAction({ ...action, status: 'replaced' })
      this.tellConversation(action, STEP_ENDED_NOTE)
    }
  }

  /** A gap report the decision answered without branching is closed as declined. */
  private settleGapFlags(store: LearningStore, goalId: GoalId): void {
    for (const flag of store.gapFlagsForGoal(goalId)) {
      if (flag.status === 'accepted') store.updateGapFlag({ ...flag, status: 'dismissed' })
    }
  }

  /**
   * Close what waits for the learner on the pages of a goal that is completed: a reported gap blocked a step that
   * is over, and a goal change or a pause was proposed for a goal that no longer continues.
   * @param store - the learning store, inside a transaction.
   * @param goal - the goal being completed, or completed before.
   * @param now - the time the proposal is settled at.
   */
  private closeWhatWaits(store: LearningStore, goal: LearningGoal, now: string): void {
    // A report closed as declined already is written again for nothing.
    for (const flag of store.gapFlagsForGoal(goal.id).filter(flag => flag.status !== 'dismissed')) {
      store.updateGapFlag({ ...flag, status: 'dismissed' })
    }
    const proposed = store.proposedGoalEvent(goal.id)
    if (proposed !== null) store.settleGoalEvent(proposed.id, 'rejected', now)
  }

  /**
   * Whether a branch of the goal was opened since the gap was reported: the next-step decision that came of the
   * learner's agreement to fill it.
   * @param store - the learning store.
   * @param goalId - the goal the gap was reported in.
   * @param flag - the gap report the learner agreed to fill.
   * @returns whether such a branch exists.
   */
  private gapFilled(store: LearningStore, goalId: GoalId, flag: LearningGapFlag): boolean {
    return store.branchesWithStatus(goalId, ALL_BRANCH_STATUSES).some(branch => branch.createdAt >= flag.createdAt)
  }

  /** Mark demonstrated knowledge that went unassessed for too long as due for review. */
  private sweepReviews(store: LearningStore): void {
    const now = this.now()
    for (const goal of store.listGoals()) {
      for (const item of store.knowledgeForGoal(goal.id)) {
        if (dueForReview(item, now, this.resolved.reviewIntervalDays)) {
          store.updateKnowledge({ ...item, mastery: 'needs_review', updatedAt: now })
        }
      }
    }
  }

  /**
   * Ask for the next step when an active goal has nothing waiting: no action in progress, no recommended
   * action, and no goal change for the learner to settle. Every page needs one of them.
   */
  private requestDecisionWhenIdle(store: LearningStore, goal: LearningGoal, trigger: LearningTrigger, detail: string): void {
    if (goal.status !== 'active' || this.currentAction(goal.id) !== null
      || store.actionsWithStatus(goal.id, ['recommended']).length > 0 || store.proposedGoalEvent(goal.id) !== null) return
    this.requestDecision(trigger, detail)
  }

  /**
   * Repair state a restart interrupted, then finish a decision that never ran. A gap the learner agreed to fill is
   * decided by one next-step decision; when the restart interrupts that decision, the gap is open again, so the
   * page asks the learner once more instead of keeping an agreement nothing came of. One that the decision
   * answered with a branch stays accepted.
   */
  private recoverAfterRestart(): void {
    const store = this.requireStore()
    const now = this.now()
    store.transaction(() => {
      // A verification lives in memory only; one a restart interrupted returns its action to tutoring.
      for (const goal of store.listGoals()) {
        for (const action of store.actionsWithStatus(goal.id, ['awaiting_verification'])) {
          store.updateAction({ ...action, status: 'in_progress' })
        }
        // A goal completed while something still waited for the learner on its pages has nothing waiting now.
        if (goal.status === 'completed') {
          this.closeWhatWaits(store, goal, now)
          continue
        }
        for (const flag of store.gapFlagsForGoal(goal.id)) {
          if (flag.status === 'accepted' && !this.gapFilled(store, goal.id, flag)) {
            store.updateGapFlag({ ...flag, status: 'open' })
          }
        }
      }
      store.closeStaleDecisionSessions(now)
    })
    this.sweepReviews(store)
    const goal = store.currentGoal()
    if (goal !== null) this.requestDecisionWhenIdle(store, goal, 'retry', '上一次没能定出下一步（服务重启过）。')
    this.publish()
  }

  // ---- small helpers -----------------------------------------------------------

  /** @returns the goal to build on: a completed goal becomes history, any other one stays as it is. */
  private archiveIfFinished(goal: LearningGoal | null): LearningGoal | null {
    if (goal === null || goal.status !== 'completed') return goal
    const store = this.requireStore()
    const now = this.now()
    const archived: LearningGoal = { ...goal, status: 'archived', updatedAt: now }
    store.transaction(() => {
      store.updateGoal(archived)
      store.insertGoalEvent({
        id: randomUUID(), goalId: goal.id, kind: 'archive', fromVersion: goal.version, toVersion: goal.version,
        changeReason: '用户开始定新的目标，这个目标留作历史。', before: goal, after: archived, proposal: null,
        status: 'confirmed', createdAt: now, confirmedAt: now,
      })
    })
    return null
  }

  private currentAction(goalId: GoalId): LearningAction | null {
    return this.requireStore().actionsWithStatus(goalId, ['in_progress', 'awaiting_verification']).at(-1) ?? null
  }

  /** The steps of one goal as the path lists them, in proposal order, each with the depth of its branch. */
  private pathOf(goalId: GoalId): LearningPathItem[] {
    const store = this.requireStore()
    const depthOf = new Map(store.branchesWithStatus(goalId, ALL_BRANCH_STATUSES).map(branch => [branch.id, branch.depth]))
    return store.actionsForGoal(goalId).map(action => ({
      actionId: action.id,
      branchId: action.branchId,
      depth: action.branchId === null ? 0 : depthOf.get(action.branchId) ?? 0,
      title: action.title,
      actionType: action.actionType,
      status: action.status,
      sequence: action.sequence,
      sessionId: action.sessionId,
    }))
  }

  private activeBranches(goalId: GoalId): LearningBranch[] {
    return this.requireStore().branchesWithStatus(goalId, ['in_progress', 'awaiting_verification'])
  }

  private stateOf(goal: LearningGoal, proposal: LearningSnapshot['goalProposal'], recommended: LearningAction | null, current: LearningAction | null): LearningSnapshot['state'] {
    if (this.decision.phase === 'failed') return 'blocked'
    if (this.decision.phase === 'running') return 'awaiting_decision'
    if (proposal !== null && proposal.kind === 'revise') return 'revising_goal'
    if (goal.status === 'paused') return 'paused'
    if (goal.status === 'completed') return 'goal_completed'
    if (goal.status === 'exploring') return 'exploring_goal'
    if (current !== null) {
      if (current.status === 'awaiting_verification') return 'awaiting_verification'
      return current.branchId === null ? 'action_in_progress' : 'branch_in_progress'
    }
    return recommended !== null ? 'waiting_for_action' : 'awaiting_decision'
  }

  private tutoringAction(sessionId: SessionId): LearningAction {
    const store = this.requireStore()
    const record: LearningSessionRecord | null = store.learningSession(sessionId)
    if (record === null || record.actionId === null) {
      throw new HarnessError('this conversation is not tutoring an action', 'LEARNING_NOT_TEACHING')
    }
    const action = store.action(record.actionId)
    if (action === null) throw new HarnessError('the action of this conversation is no longer stored', 'LEARNING_NOT_FOUND')
    return action
  }

  private requireActiveGoal(): LearningGoal {
    const goal = this.requireStore().currentGoal()
    if (goal === null || goal.status === 'completed') {
      throw new RemoteError('learning/no-goal', 'There is no goal to work on.', {})
    }
    return goal
  }

  private requireStore(): LearningStore {
    if (this.store === null) throw new HarnessError('the learning store is not open', 'LEARNING_UNAVAILABLE')
    return this.store
  }

  private publish(): void {
    // The default route can change under the product; it is asked about again now and then, and a route whose
    // endpoint failed is probed again once its retry interval has passed.
    if (Date.now() - this.modelRouteCheckedAt > 5_000) this.askModelRoute()
    if (this.lastProbe === null || Date.now() - this.lastProbe.at > this.resolved.probeRetryMs) this.askGateway()
    this.revision += 1
    const state = this.snapshot()
    for (const follower of this.followers) follower.push({ type: 'changed', state })
  }

  /** The wall-clock time records are stamped with; tests override it. */
  protected now(): string {
    return new Date().toISOString()
  }
}

/** A failure as an Error, so that rethrowing and reporting it keep its message. */
/** The content of a step as the size it comes in: what `store.offerWith` writes back for it. */
function offerOf(action: LearningAction): LearningStepOffer {
  const { actionType, title, summary, tasks, description, rationale, successCriteria, estimatedMinutes, toolTier } = action
  // Only what the step shows is written back; its knowledge is kept by concept, not on the step.
  /* v8 ignore next -- a step that comes in sizes was decided with a size and a difficulty; the fallbacks satisfy its types */
  return {
    actionType, title, summary, tasks, description, rationale, successCriteria, estimatedMinutes, relatedKnowledge: [], toolTier,
    size: action.size ?? 'standard', difficulty: action.difficulty ?? 'moderate',
  }
}

function toError(error: unknown): Error {
  /* v8 ignore next -- the loop reports a model route's failure as an Error, as the store does its own */
  return error instanceof Error ? error : new Error(String(error))
}

/** Coverage of one action's criteria. */
function coverageOf(action: LearningAction, evidence: readonly LearningEvidence[]): EvidenceResult {
  const covered = coveredCriteria(action, evidence)
  const rest = pendingCriteria(action, evidence)
  return { coveredCriteria: covered, pendingCriteria: rest, allCovered: rest.length === 0 }
}

/** Whether an action ended — completed, set aside, or replaced — so that its conversation takes no more evidence. */
function ended(action: LearningAction): boolean {
  return action.status === 'completed' || action.status === 'paused' || action.status === 'replaced'
}

/**
 * Whether an evidence text quotes an answer the learner gave: the same words apart from case, blanks and punctuation.
 * An answer too short to be told from text that merely contains it does not count.
 * @param content - the evidence as the agent wrote it.
 * @param answer - what the learner answered.
 * @returns whether the answer is quoted.
 */
function quotesWithin(content: string, answer: string): boolean {
  const flat = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
  const quoted = flat(answer)
  return quoted.length >= 2 && flat(content).includes(quoted)
}

/** What the goal-dialogue agent is told when the learner revises an existing goal. */
function reviseNote(goal: LearningGoal, actions: readonly LearningAction[], knowledge: readonly LearningKnowledgeItem[]): string {
  return [
    '【修订目标】用户想调整已有的目标。请弄清他想改什么，然后调用 submit_goal_proposal，kind 填 revise。',
    `当前目标（第 ${goal.version} 版）：${goal.title} —— ${goal.description}`,
    `你对当前目标的理解：${goal.aiUnderstanding}`,
    `已经做过的行动：${actions.length === 0 ? '还没有' : actions.map(action => `「${action.title}」（${action.status}）`).join('、')}`,
    `知识点：${knowledge.length === 0 ? '还没有记录' : knowledge.map(item => `${item.concept}（${item.mastery}）`).join('、')}`,
    '上面这些是修订前的目标，只说明从哪儿改。题目换了，旧方案里的基础、时间和范围就是对旧题目说的，不要搬进修订后的方案：以用户这次说的为准。',
  ].join('\n')
}

/**
 * Identify the model in use for one answer about whether it can be called.
 * @param selection - the route and model the product starts every agent on.
 * @returns the route and model, which together decide the answer.
 */
function modelRouteKey(selection: ModelSelection): string {
  return `${selection.provider.trim()}\n${selection.model.trim()}`
}

export default LearningService
