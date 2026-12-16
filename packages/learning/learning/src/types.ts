/**
 * Wire and domain types of the learning agent: goals, actions, branches,
 * knowledge items, evidence, gap flags, and the next-step decision.
 * Browser-safe: no Node or Cordis imports.
 * @module @deepseek-ai/dsh-learning/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The learner's input was blank. */
    'learning/blank-input': Record<string, never>
    /** There is no goal to act on. */
    'learning/no-goal': Record<string, never>
    /** The goal is not paused. */
    'learning/not-paused': Record<string, never>
    /** No goal change waits for the learner. */
    'learning/no-proposal': Record<string, never>
    /** There is no action to start, to adjust, or whose conversation to forget. */
    'learning/no-action': Record<string, never>
    /** There is no branch to leave. */
    'learning/no-branch': Record<string, never>
    /** The gap report does not exist or no longer waits. */
    'learning/no-gap': Record<string, never>
    /** The file is not a learning backup this build understands. */
    'learning/bad-backup': Record<string, never>
    /** A questionnaire answer is not one of the options its step offers. */
    'learning/bad-preferences': Record<string, never>
    /** The model choice names no provider or no model. */
    'learning/invalid-model': Record<string, never>
    /** The provider does not offer the chosen model. */
    'learning/unknown-model': Record<string, never>
    /** No card of that id takes an answer. */
    'learning/no-card': Record<string, never>
    /** The answer names no option of its card, or is blank. */
    'learning/bad-answer': Record<string, never>
    /** The code is blank, or longer than a card runs. */
    'learning/bad-code': Record<string, never>
    /** The code was never run, or changed since its last run. */
    'learning/no-run': Record<string, never>
    /** The waiting next step does not come in that size, or no next step waits. */
    'learning/no-offer': Record<string, never>
    /** A step was asked to start while its goal is paused. */
    'learning/paused': Record<string, never>
    /** The conversation of the step in hand was asked to be forgotten. */
    'learning/conversation-in-hand': Record<string, never>
    /**
     * Conversations asked to be forgotten could not be archived first, and stay listed.
     * `kept` is how many stayed; `asked`, how many were asked for.
     */
    'learning/not-archived': { kept: number; asked: number }
  }
}

/** Identity of a learning goal. */
export type GoalId = Branded<'LearningGoalId'>
/** Identity of a learning action (one next step). */
export type ActionId = Branded<'LearningActionId'>
/** Identity of a branch (a side trip that fills a knowledge gap). */
export type BranchId = Branded<'LearningBranchId'>
/** Identity of a knowledge item. */
export type KnowledgeId = Branded<'LearningKnowledgeId'>
/** Identity of an evidence record. */
export type EvidenceId = Branded<'LearningEvidenceId'>
/** Identity of a gap flag reported by the tutoring agent. */
export type GapFlagId = Branded<'LearningGapFlagId'>

/** Identity of a conversation card: the tool call that showed it. */
export type CardId = Branded<'LearningCardId'>

/** Lifecycle of a learning goal. */
export type LearningGoalStatus = 'exploring' | 'active' | 'paused' | 'completed' | 'archived'

/** Kind of work one action asks the learner to do. */
export type LearningActionType = 'learn' | 'practice' | 'read' | 'build' | 'review' | 'explore' | 'clarify'

/** Tools an action's conversation may use. */
export type LearningToolTier = 'none' | 'code' | 'full'

/** Lifecycle of a learning action. */
export type LearningActionStatus =
  | 'recommended'
  | 'in_progress'
  | 'awaiting_verification'
  | 'completed'
  | 'paused'
  | 'replaced'

/** Lifecycle of a branch. */
export type LearningBranchStatus = 'in_progress' | 'awaiting_verification' | 'finished' | 'abandoned'

/** How well a knowledge item is mastered. `demonstrated` requires passing evidence. */
export type LearningMastery = 'unknown' | 'introduced' | 'developing' | 'demonstrated' | 'needs_review'

/** Kind of evidence that a learner produced something. */
export type LearningEvidenceType = 'recall' | 'explanation' | 'exercise' | 'code' | 'summary'

/** Lifecycle of a gap flag. */
export type LearningGapFlagStatus = 'open' | 'accepted' | 'dismissed'

/** The decision the next-step call submits. */
export type LearningDecision =
  | 'start_learning'
  | 'practice'
  | 'read'
  | 'build'
  | 'review'
  | 'clarify_goal'
  | 'start_branch'
  | 'resume_mainline'
  | 'pause'

/** Why the next-step decision ran. */
export type LearningTrigger =
  | 'goal_confirmed'
  | 'action_completed'
  | 'verify_failed_twice'
  | 'gap_flag'
  | 'adjust'
  | 'branch_ended'
  | 'branch_abandoned'
  | 'resume'
  | 'goal_revised'
  | 'retry'

/** Which world a conversation session runs in. */
export type LearningSessionMode = 'onboarding' | 'teach' | 'decide'

/** Product state derived from the stored records. */
export type LearningAppState =
  | 'onboarding'
  | 'exploring_goal'
  | 'awaiting_decision'
  | 'waiting_for_action'
  | 'action_in_progress'
  | 'branch_in_progress'
  | 'awaiting_verification'
  | 'revising_goal'
  | 'paused'
  | 'blocked'
  | 'goal_completed'

/** A learning goal. Identity survives revisions; `version` counts confirmed revisions. */
export interface LearningGoal {
  id: GoalId
  title: string
  description: string
  /** The agent's restatement of what the learner wants, in the learner's terms. */
  aiUnderstanding: string
  status: LearningGoalStatus
  version: number
  createdAt: string
  updatedAt: string
}

/** Kind of a recorded goal change. */
export type LearningGoalEventKind = 'create' | 'revise' | 'pause' | 'resume' | 'complete' | 'archive'

/** One recorded goal change. */
export interface LearningGoalEvent {
  id: string
  goalId: GoalId
  kind: LearningGoalEventKind
  fromVersion: number
  toVersion: number
  changeReason: string
  status: 'proposed' | 'confirmed' | 'rejected'
  createdAt: string
  confirmedAt: string | null
}

/** A goal change together with the complete goal before and after it, as the store and an export carry it. */
export interface LearningGoalChange extends LearningGoalEvent {
  before: LearningGoal | null
  after: LearningGoal
  /** The agent's submission when the change is a proposal awaiting the learner; null otherwise. */
  proposal: LearningGoalProposal | null
}

/**
 * A goal understanding or revision proposed by the agent and awaiting the learner's confirmation.
 * The scope and the limits are empty for a proposal submitted before they existed.
 */
export interface LearningGoalProposal {
  id: string
  kind: 'create' | 'revise'
  title: string
  description: string
  aiUnderstanding: string
  baseline: string
  expectations: string
  timeConstraint: string
  changeReason: string
  /** What the goal covers, one point a line. */
  scope: string[]
  /** What the learner asked to leave out, one point a line. */
  limits: string[]
  createdAt: string
}

/** How big a bite one next step takes: one small point, one whole point, or a whole stage. */
export type LearningStepSize = 'small' | 'standard' | 'large'

/** How hard a next step is for this learner; a small step can still be a hard one. */
export type LearningStepDifficulty = 'gentle' | 'moderate' | 'stretch'

/** The same next step at another of its sizes, beside the size the agent recommends. */
export interface LearningStepOffer {
  actionType: LearningActionType
  title: string
  /** One sentence on what the step has the learner do at this size. */
  summary: string
  /** The few things the step has the learner do at this size, one short line each. */
  tasks: string[]
  description: string
  /** Who this size suits now. */
  rationale: string
  successCriteria: string[]
  estimatedMinutes: number | null
  relatedKnowledge: string[]
  toolTier: LearningToolTier
  size: LearningStepSize
  difficulty: LearningStepDifficulty
}

/** One learning action: the next step, a finished step, or a step inside a branch. */
export interface LearningAction {
  id: ActionId
  goalId: GoalId
  branchId: BranchId | null
  actionType: LearningActionType
  title: string
  description: string
  /** One sentence on what the step has the learner do; empty for a step decided before it was written down. */
  summary: string
  /** The few things the step has the learner do, one short line each. */
  tasks: string[]
  /** Why the agent chose this action. */
  rationale: string
  /** Verifiable conditions; evidence must cover every one before the action completes. */
  successCriteria: string[]
  estimatedMinutes: number | null
  toolTier: LearningToolTier
  /** How big a bite the step takes; null for a step decided before steps came in sizes. */
  size: LearningStepSize | null
  /** How hard the step is for the learner; null for a step decided before steps carried one. */
  difficulty: LearningStepDifficulty | null
  /**
   * The same next step at its two other sizes, while the step waits to be started. A step that was
   * started, and one put back after a branch, comes without them.
   */
  alternatives: LearningStepOffer[]
  status: LearningActionStatus
  verifyFailedCount: number
  /** Order in which the agent proposed this action within its goal. */
  sequence: number
  /** Conversation session hosting this action, once started. */
  sessionId: SessionId | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}

/** A side trip that fills a knowledge gap; nests at most three deep. */
export interface LearningBranch {
  id: BranchId
  goalId: GoalId
  parentBranchId: BranchId | null
  /** 1 for a branch off the mainline, up to the depth limit. */
  depth: number
  sourceActionId: ActionId
  sourceActionTitle: string
  knowledgeGap: string
  whyRequired: string
  minimumScope: string
  minimumSuccessCriteria: string[]
  exitCondition: string
  returnPoint: string
  returnActionId: ActionId | null
  status: LearningBranchStatus
  createdAt: string
  closedAt: string | null
}

/** One knowledge item and its mastery. */
export interface LearningKnowledgeItem {
  id: KnowledgeId
  goalId: GoalId
  concept: string
  description: string
  mastery: LearningMastery
  lastAssessedAt: string | null
  updatedAt: string
}

/** Something the learner produced, with the action and criteria it demonstrates. */
export interface LearningEvidence {
  id: EvidenceId
  actionId: ActionId
  knowledgeId: KnowledgeId | null
  concept: string
  evidenceType: LearningEvidenceType
  /** The learner's words or code, quoted. */
  content: string
  outcome: 'pass' | 'fail'
  /** Indexes into the action's `successCriteria` this record demonstrates. */
  criterionIndexes: number[]
  createdAt: string
}

/** A knowledge gap the tutoring agent reported; the learner decides whether to branch. */
export interface LearningGapFlag {
  id: GapFlagId
  actionId: ActionId
  gap: string
  whyItBlocks: string
  minimumNeeded: string
  status: LearningGapFlagStatus
  createdAt: string
}

/** The next-step decision is not running. */
export interface LearningDecisionIdle {
  phase: 'idle'
}

/** The next-step decision is running for one trigger. */
export interface LearningDecisionRunning {
  phase: 'running'
  trigger: LearningTrigger
}

/** The next-step decision failed; the previous state is unchanged. */
export interface LearningDecisionFailed {
  phase: 'failed'
  trigger: LearningTrigger
  error: string
}

/** Status of the background next-step decision. */
export type LearningDecisionStatus = LearningDecisionIdle | LearningDecisionRunning | LearningDecisionFailed

/** One row of the learning path shown beside the conversation. */
export interface LearningPathItem {
  actionId: ActionId
  branchId: BranchId | null
  depth: number
  title: string
  actionType: LearningActionType
  status: LearningActionStatus
  sequence: number
  /** The conversation the step opened, while it still has one: the path opens it. */
  sessionId: SessionId | null
}

/** A goal the learner finished before the current one, read on its own. */
export interface LearningGoalHistory {
  goal: LearningGoal
  /** The goal's steps in proposal order, as the path of the current goal lists them. */
  path: LearningPathItem[]
  knowledge: LearningKnowledgeItem[]
  /** The goal's newest changes, as the Goal page lists them for the current goal. */
  goalEvents: LearningGoalEvent[]
  /** When the learner marked the goal completed; the goal's last change when its record carries no such event. */
  completedAt: string
}

/** The action that just completed, to acknowledge on the Today page. */
export interface LearningCompletion {
  actionId: ActionId
  title: string
  completedAt: string
}

/** A verification waiting for the learner's answers. */
export interface LearningVerification {
  actionId: ActionId
  pendingCriteria: number[]
}

/** The goal dialogue session that is open. */
export interface LearningGoalDialogue {
  sessionId: SessionId
  kind: 'create' | 'revise'
}

/** The model the learner chose for every next-step decision and every new learning conversation. */
export interface LearningModelChoice {
  /** Provider route, as the Models page lists it. */
  readonly provider: string
  /** Model id inside that provider. */
  readonly model: string
}

/** How much time the learner can usually give one sitting. */
export type LearningTimeBudget = 'fragments' | 'weekly_sessions' | 'weekend' | 'variable' | 'unsure'

/** The shape of the goal the learner holds before the goal dialogue names it. */
export type LearningGoalShape = 'concrete' | 'systematic' | 'curious' | 'required' | 'habit'

/** What the learner does when a new subject blocks them. */
export type LearningStuckStyle = 'try' | 'example' | 'ask' | 'pause' | 'frustrated'

/** How much structure the learner wants before acting. */
export type LearningGuidance = 'direct' | 'choice' | 'map' | 'explore' | 'ask'

/** How the learner wants a finished attempt discussed. */
export type LearningFeedback = 'blunt' | 'sandwich' | 'sample' | 'explain' | 'action'

/**
 * The welcome questionnaire's answers: what shapes how this learner is taught, independent of what
 * they learn. Stored before any goal exists, unlike {@link LearningProfileText}.
 */
export interface LearningPreferences {
  timeBudget: LearningTimeBudget
  goalShape: LearningGoalShape
  stuckStyle: LearningStuckStyle
  guidance: LearningGuidance
  feedback: LearningFeedback
}

/** Everything the Today page, the right column, and the Goal page render. */
export interface LearningSnapshot {
  /** Grows on every stored change; equal values mean an unchanged snapshot. */
  revision: number
  state: LearningAppState
  /**
   * False until the selected route lists the selected model; a route that names a credential lists none
   * until its key is stored. No learning conversation can run then.
   */
  modelConfigured: boolean
  /**
   * Whether the selected route's own endpoint answered the last connectivity probe: false when it did not
   * (not running, unreachable, or refusing the request); true when it did. Absent when the route declares no
   * endpoint of its own — a provider the adapter's catalog ships is never asked — or when no probe has
   * answered yet; the pages then show no warning. Nothing here gates a conversation: the start controls
   * stay usable, and the first model call reports the failure itself.
   */
  modelReachable?: boolean
  /** The learner's baseline, expectations, and time, as the goal dialogue recorded them. */
  profile: LearningProfileText | null
  /** The welcome questionnaire's answers, or null before the learner answers it. */
  preferences: LearningPreferences | null
  goal: LearningGoal | null
  goalProposal: LearningGoalProposal | null
  /** True while a suggested pause waits for the learner. */
  pauseProposal: boolean
  goalDialogue: LearningGoalDialogue | null
  recommendedAction: LearningAction | null
  currentAction: LearningAction | null
  verification: LearningVerification | null
  branchStack: LearningBranch[]
  path: LearningPathItem[]
  knowledge: LearningKnowledgeItem[]
  recentActions: LearningAction[]
  /** Evidence recorded for the current or recommended action. */
  evidence: LearningEvidence[]
  gapFlags: LearningGapFlag[]
  decision: LearningDecisionStatus
  lastCompleted: LearningCompletion | null
  goalEvents: LearningGoalEvent[]
}

/** Baseline frame of the `learning/follow` stream. */
export interface LearningBaselineFrame {
  type: 'baseline'
  state: LearningSnapshot
}

/** Change frame of the `learning/follow` stream`. */
export interface LearningChangedFrame {
  type: 'changed'
  state: LearningSnapshot
}

/** Frames of the `learning/follow` stream: a complete snapshot, then every new one. */
export type LearningFrame = LearningBaselineFrame | LearningChangedFrame

/** The learner's baseline, preferences, and constraints as free text. */
export interface LearningProfileText {
  /** What the learner already knows and has done. */
  baseline: string
  /** What the learner wants to be able to do. */
  expectations: string
  /** Time the learner can invest. */
  timeConstraint: string
}

/** A portable copy of every learning record, for export and restore. */
export interface LearningExport {
  format: 'nstep-learning-backup'
  version: number
  exportedAt: string
  profile: LearningProfileText | null
  /** The welcome questionnaire's answers; null for a backup taken before the learner answered it. */
  preferences: LearningPreferences | null
  goals: LearningGoal[]
  goalEvents: LearningGoalChange[]
  actions: LearningAction[]
  knowledge: LearningKnowledgeItem[]
  evidence: LearningEvidence[]
  branches: LearningBranch[]
  gapFlags: LearningGapFlag[]
  /** The cards with the answers they took; empty for a backup taken before cards were kept. */
  cards: LearningCardRecord[]
}

/** The proposal the goal-dialogue agent submits with `submit_goal_proposal`. */
export interface GoalProposalSubmission {
  kind: 'create' | 'revise'
  title: string
  description: string
  understanding: string
  baseline: string
  expectations: string
  timeConstraint: string
  changeReason: string
  scope: string[]
  limits: string[]
}

/** One evidence record the tutoring agent submits with `record_evidence`. */
export interface EvidenceSubmission {
  concept: string
  evidenceType: LearningEvidenceType
  content: string
  outcome: 'pass' | 'fail'
  criteria: number[]
}

/** What recording evidence told the tutoring agent about the action's coverage. */
export interface EvidenceResult {
  coveredCriteria: number[]
  pendingCriteria: number[]
  allCovered: boolean
}

/** A knowledge gap the tutoring agent reports with `flag_gap`. */
export interface GapFlagSubmission {
  gap: string
  whyItBlocks: string
  minimumNeeded: string
}

/** A goal change the tutoring agent proposes with `propose_goal_change`. */
export interface GoalChangeSubmission {
  title: string
  description: string
  reason: string
  reuseAnalysis: string
}

/** Per-criterion verdict the tutoring agent submits with `submit_verification`. */
export interface VerificationVerdict {
  index: number
  concept: string
  passed: boolean
  feedback: string
}

/** What a verification changed. */
export interface VerificationResult {
  /** True when the evidence now covers every criterion and the action completed. */
  completed: boolean
  pendingCriteria: number[]
}

/** The next action proposed by the next-step decision. */
export interface NextActionProposal {
  actionType: LearningActionType
  title: string
  /** One sentence on what the step has the learner do. */
  summary: string
  /** The few things the step has the learner do, one short line each. */
  tasks: string[]
  description: string
  estimatedMinutes: number | null
  successCriteria: string[]
  relatedKnowledge: string[]
  toolTier: LearningToolTier
  size: LearningStepSize
  difficulty: LearningStepDifficulty
}

/** The same next action at another of its sizes. */
export interface AlternativeActionProposal extends NextActionProposal {
  /** Who this size suits now. */
  rationale: string
}

/** The branch proposed by the next-step decision. */
export interface BranchProposal {
  knowledgeGap: string
  whyRequired: string
  minimumScope: string
  successCriteria: string[]
  exitCondition: string
  returnPoint: string
}

/** One knowledge-item state the next-step decision reports. */
export interface KnowledgeUpdate {
  concept: string
  description: string
  mastery: LearningMastery
}

/** The decision object the next-step call submits with `submit_next_step`. */
export interface NextStepSubmission {
  decision: LearningDecision
  rationale: string
  confidence: number | null
  /** What happened in the dialogue that just ended; stored as the session summary. */
  sessionSummary: string
  knowledgeUpdates: KnowledgeUpdate[]
  nextAction: NextActionProposal | null
  /** The same next step at its two other sizes; empty for a decision that names no action to take, and for a question. */
  alternativeActions: AlternativeActionProposal[]
  branchProposal: BranchProposal | null
}

/** The goal as the next-step decision reads it. */
export interface DecisionGoal {
  title: string
  description: string
  understanding: string
  status: LearningGoalStatus
}

/** One knowledge item as the next-step decision reads it. */
export interface DecisionKnowledge {
  concept: string
  description: string
  mastery: LearningMastery
  lastAssessedAt: string | null
}

/** One evidence record as the next-step decision reads it. */
export interface DecisionEvidence {
  concept: string
  evidenceType: LearningEvidenceType
  outcome: string
  criterionIndexes: number[]
  createdAt: string
}

/** One past action as the next-step decision reads it. */
export interface DecisionAction {
  sequence: number
  title: string
  actionType: LearningActionType
  status: LearningActionStatus
  depth: number
}

/** One active branch as the next-step decision reads it. */
export interface DecisionBranch {
  depth: number
  knowledgeGap: string
  minimumSuccessCriteria: string[]
  exitCondition: string
  returnPoint: string
  coveredCriteria: number[]
}

/** One open gap flag as the next-step decision reads it. */
export interface DecisionGapFlag {
  gap: string
  whyItBlocks: string
  minimumNeeded: string
}

/** The learning context handed to the next-step decision. */
export interface DecisionContext {
  trigger: LearningTrigger
  triggerDetail: string
  goal: DecisionGoal
  profile: LearningProfileText
  preferences: LearningPreferences | null
  knowledge: DecisionKnowledge[]
  recentEvidence: DecisionEvidence[]
  actionHistory: DecisionAction[]
  branchStack: DecisionBranch[]
  openGapFlags: DecisionGapFlag[]
  dialogueTail: string
}

/** Asking to complete succeeded: every criterion already had passing evidence. */
export interface CompleteDone {
  kind: 'completed'
}

/** Asking to complete started a verification of the listed criteria in the action's session. */
export interface CompleteVerify {
  kind: 'verify'
  pendingCriteria: number[]
  sessionId: SessionId
}

/** Asking to complete did nothing; there is no completable action. */
export interface CompleteUnavailable {
  kind: 'unavailable'
  error: string
}

/** Result of asking to complete the current action. */
export type CompleteResult = CompleteDone | CompleteVerify | CompleteUnavailable

/**
 * What a conversation card holds: an explanation, a question answered in the page, code the learner writes and
 * runs there, or replies to click.
 */
export type LearningCardKind = 'explain' | 'choice' | 'fill' | 'replies' | 'code'

/** A language a code card runs. Each names a program on the machine the product serves from. */
export type CodeLanguage = 'python' | 'javascript' | 'bash'

/** One answer of a choice card. */
export interface LearningCardOption {
  /** The answer as the learner reads it. */
  readonly text: string
  /** Whether it is the one right answer. */
  readonly correct: boolean
}

/**
 * A card the agent ends one of its turns with. Which fields apply follows the kind: `explain` has a title and
 * markdown body, `choice` and `fill` have a question and an explanation, `replies` has a title; any kind may
 * offer chips, which go out as the learner's own message when clicked.
 */
export interface LearningCard {
  readonly kind: LearningCardKind
  readonly title: string
  readonly body: string
  readonly question: string
  /** The answers of a choice card; exactly one is right. */
  readonly options: readonly LearningCardOption[]
  /**
   * The answers a fill card accepts. They are compared without case, surrounding whitespace, and ending
   * punctuation; none leaves the judging to the agent.
   */
  readonly accepted: readonly string[]
  /** A sentence or two shown once the learner has answered. */
  readonly explanation: string
  readonly chips: readonly string[]
  /** The language a code card runs. It is python for every other kind, so that the field is always set. */
  readonly language: CodeLanguage
  /** The code a code card opens with; empty when the learner starts from a blank editor. */
  readonly starter: string
}

/** What one run of a code card produced, on the machine the product serves from. */
export interface LearningCodeRun {
  readonly language: CodeLanguage
  /** The code as it ran. */
  readonly code: string
  /** The process's exit status; null when it was stopped or could not start. */
  readonly exitCode: number | null
  /** Whether the run was stopped at the time limit. */
  readonly timedOut: boolean
  readonly stdout: string
  readonly stderr: string
  /** How long the run took. */
  readonly durationMs: number
}

/** How the learner answered one card. */
export interface LearningCardAnswer {
  readonly callId: CardId
  /** The answer as the agent reads it. */
  readonly answer: string
  /** Whether the answer was right; null when the agent judges it. */
  readonly correct: boolean | null
  /** The run that went with the code the learner handed in; absent for every other answer. */
  readonly run?: LearningCodeRun | undefined
}

/** A stored card and the answer it has taken, if any. */
export interface LearningCardRecord {
  readonly callId: CardId
  /** The action whose tutoring showed the card; null in the goal dialogue. */
  readonly actionId: ActionId | null
  /** The learning-session record whose conversation showed the card. */
  readonly sessionId: string
  /** The conversation that showed the card. */
  readonly dshSessionId: SessionId
  /** The agent preset that conversation runs with, as it was when the card was shown. */
  readonly preset: string
  readonly card: LearningCard
  /** The learner's answer; null until the card is answered. */
  readonly answer: string | null
  /** Whether the answer was right; null until answered, and when the agent judges it. */
  readonly correct: boolean | null
  readonly answeredAt: string | null
  /** The run that went with the code the learner handed in; null for every other card. */
  readonly run: LearningCodeRun | null
  readonly createdAt: string
}
