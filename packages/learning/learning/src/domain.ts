/**
 * Pure learning rules: evidence coverage, mastery transitions, the derived
 * product state, the next-step decision input, and validation of its output.
 * Nothing here touches storage, the model, or Cordis.
 * @module @deepseek-ai/dsh-learning/domain
 */

import type {
  ActionId,
  DecisionContext,
  DecisionGapFlag,
  LearningAction,
  LearningAppState,
  LearningBranch,
  LearningDecisionStatus,
  LearningCard,
  LearningCardKind,
  LearningCodeRun,
  LearningEvidence,
  LearningGoal,
  LearningKnowledgeItem,
  LearningMastery,
  LearningProfileText,
  LearningTrigger,
  NextStepSubmission,
} from './types.ts'
import {
  CARD_ANSWER_CHARS, CARD_BODY_CHARS, CARD_CHIP_CHARS, CARD_EXPLANATION_CHARS, CARD_OPTION_CHARS, CARD_QUESTION_CHARS,
  CARD_STARTER_CHARS, CARD_TITLE_CHARS, MAX_BRANCH_DEPTH, MAX_CARD_CHIPS, MAX_CARD_OPTIONS,
} from './constants.ts'

/**
 * Indexes of an action's success criteria that passing evidence covers.
 * @param action - the action
 * @param evidence - the evidence to insert
 * @returns the indexes of the standards that passing evidence covers.
 */
export function coveredCriteria(action: Pick<LearningAction, 'successCriteria'>, evidence: readonly LearningEvidence[]): number[] {
  const covered = new Set<number>()
  for (const record of evidence) {
    if (record.outcome !== 'pass') continue
    for (const index of record.criterionIndexes) {
      if (Number.isSafeInteger(index) && index >= 0 && index < action.successCriteria.length) covered.add(index)
    }
  }
  return [...covered].sort((a, b) => a - b)
}

/**
 * Indexes of an action's success criteria that no passing evidence covers yet.
 * @param action - the action
 * @param evidence - the evidence to insert
 * @returns the indexes of the standards without passing evidence, in order.
 */
export function pendingCriteria(action: Pick<LearningAction, 'successCriteria'>, evidence: readonly LearningEvidence[]): number[] {
  const covered = new Set(coveredCriteria(action, evidence))
  return action.successCriteria.map((_, index) => index).filter(index => !covered.has(index))
}

/**
 * Indexes of a branch's minimum success criteria covered by passing evidence of the actions inside that branch.
 * @param branch - the branch whose minimum criteria are the standard
 * @param actions - the actions to count
 * @param evidenceOf - the evidence of one action, by action id
 * @returns the branch criteria that the evidence covers, as indexes into the branch's list.
 */
export function branchCoverage(branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'>, actions: readonly Pick<LearningAction, 'id' | 'branchId'>[], evidenceOf: (actionId: ActionId) => readonly LearningEvidence[]): number[] {
  const covered = new Set<number>()
  for (const action of actions) {
    if (action.branchId !== branch.id) continue
    for (const record of evidenceOf(action.id)) {
      if (record.outcome !== 'pass') continue
      for (const index of record.criterionIndexes) {
        if (index >= 0 && index < branch.minimumSuccessCriteria.length) covered.add(index)
      }
    }
  }
  return [...covered].sort((a, b) => a - b)
}

/**
 * Mastery a knowledge item holds after one evidence record; evidence alone never reaches `demonstrated`.
 * @param current - the mastery state before the evidence
 * @param outcome - whether the evidence passed
 * @returns the state after the evidence.
 */
export function masteryAfterEvidence(current: LearningMastery, outcome: 'pass' | 'fail'): LearningMastery {
  if (current === 'demonstrated') return current
  if (current === 'needs_review' || current === 'developing') return 'developing'
  return outcome === 'pass' ? 'developing' : 'introduced'
}

/** Mastery ranks used when a report must not lower what evidence already established. */
const MASTERY_RANK: Record<LearningMastery, number> = {
  unknown: 0, introduced: 1, developing: 2, needs_review: 3, demonstrated: 4,
}

/**
 * Merge a reported mastery into a stored item. A report can raise a lower
 * mastery, flag a demonstrated item `needs_review`, or replace a due-review
 * flag with what the report says; it cannot grant or revoke `demonstrated`.
 * @param current - the stored mastery.
 * @param reported - the mastery the next-step decision reported.
 * @returns the mastery to store.
 */
export function mergeReportedMastery(current: LearningMastery, reported: LearningMastery): LearningMastery {
  if (reported === 'demonstrated') return current
  if (current === 'demonstrated') return reported === 'needs_review' ? 'needs_review' : current
  // A due-review flag marks a demonstrated item as stale; any fresh report about that item replaces it.
  if (current === 'needs_review') return reported
  return MASTERY_RANK[reported] >= MASTERY_RANK[current] ? reported : current
}

/**
 * Whether a demonstrated item has gone unassessed long enough to deserve review.
 * @param item - the knowledge item
 * @param now - the time of the change, in ISO form
 * @param intervalDays - days without an assessment that make an item due
 * @returns whether the item is due.
 */
export function dueForReview(item: Pick<LearningKnowledgeItem, 'mastery' | 'lastAssessedAt'>, now: string, intervalDays: number): boolean {
  if (item.mastery !== 'demonstrated' || item.lastAssessedAt === null) return false
  return Date.parse(now) - Date.parse(item.lastAssessedAt) >= intervalDays * 86_400_000
}

/** Records the product state is derived from. */
export interface StateInput {
  goal: LearningGoal | null
  /** A proposed goal change waiting for the learner. */
  revising: boolean
  recommended: LearningAction | null
  current: LearningAction | null
  decision: LearningDecisionStatus
}

/**
 * Derive the product state from stored records; nothing stores it separately.
 * @param input - the stored records to derive from
 * @returns the state the pages render.
 */
export function deriveState(input: StateInput): LearningAppState {
  if (input.decision.phase === 'failed') return 'blocked'
  const { goal } = input
  if (goal === null) return input.revising ? 'exploring_goal' : 'onboarding'
  if (input.decision.phase === 'running') return 'awaiting_decision'
  if (input.revising) return 'revising_goal'
  if (goal.status === 'paused') return 'paused'
  if (goal.status === 'completed') return 'goal_completed'
  if (goal.status === 'exploring') return 'exploring_goal'
  const { current } = input
  if (current !== null) {
    if (current.status === 'awaiting_verification') return 'awaiting_verification'
    return current.branchId === null ? 'action_in_progress' : 'branch_in_progress'
  }
  return input.recommended !== null ? 'waiting_for_action' : 'awaiting_decision'
}

/** Records the next-step decision reads. */
export interface DecisionInput {
  trigger: LearningTrigger
  triggerDetail: string
  goal: LearningGoal
  profile: LearningProfileText
  knowledge: readonly LearningKnowledgeItem[]
  evidence: readonly LearningEvidence[]
  actions: readonly LearningAction[]
  branches: readonly LearningBranch[]
  gapFlags: readonly DecisionGapFlag[]
  dialogueTail: string
}

/**
 * Assemble everything the next-step decision is told, bounded to what it can use.
 * @param input - the stored records to derive from
 * @returns what the decision reads.
 */
export function buildDecisionContext(input: DecisionInput): DecisionContext {
  const active = input.branches.filter(branch => branch.status === 'in_progress' || branch.status === 'awaiting_verification')
  return {
    trigger: input.trigger,
    triggerDetail: input.triggerDetail,
    goal: {
      title: input.goal.title,
      description: input.goal.description,
      understanding: input.goal.aiUnderstanding,
      status: input.goal.status,
    },
    profile: input.profile,
    knowledge: input.knowledge.map(item => ({
      concept: item.concept, description: item.description, mastery: item.mastery, lastAssessedAt: item.lastAssessedAt,
    })),
    recentEvidence: input.evidence.slice(0, 20).map(record => ({
      concept: record.concept, evidenceType: record.evidenceType, outcome: record.outcome,
      criterionIndexes: record.criterionIndexes, createdAt: record.createdAt,
    })),
    actionHistory: [...input.actions].reverse().slice(0, 30).reverse().map(action => ({
      sequence: action.sequence, title: action.title, actionType: action.actionType, status: action.status,
      depth: action.branchId === null ? 0 : input.branches.find(branch => branch.id === action.branchId)?.depth ?? 0,
    })),
    branchStack: active.map(branch => ({
      depth: branch.depth,
      knowledgeGap: branch.knowledgeGap,
      minimumSuccessCriteria: branch.minimumSuccessCriteria,
      exitCondition: branch.exitCondition,
      returnPoint: branch.returnPoint,
      coveredCriteria: branchCoverage(branch, input.actions, id =>
        input.evidence.filter(record => record.actionId === id)),
    })),
    openGapFlags: input.gapFlags.map(flag => ({ gap: flag.gap, whyItBlocks: flag.whyItBlocks, minimumNeeded: flag.minimumNeeded })),
    dialogueTail: input.dialogueTail,
  }
}

/** Stored facts the next-step output is validated against. */
export interface NextStepFacts {
  /** Depth a new branch would have: one below the innermost active branch, or 1. */
  nextBranchDepth: number
  /** The innermost active branch, when one is. */
  topBranch: { minimumSuccessCriteria: string[]; coveredCriteria: number[] } | null
  /** Whether an action exists that a new branch could lead back to. */
  canBranch: boolean
}

/** The decision that matches each action type; a mismatch is a violation. */
const DECISION_ACTION_TYPE: Partial<Record<NextStepSubmission['decision'], LearningAction['actionType']>> = {
  start_learning: 'learn', practice: 'practice', read: 'read', build: 'build', review: 'review', clarify_goal: 'clarify',
}

function nonBlank(value: string): boolean {
  return value.trim().length > 0
}

function nextActionViolations(submission: NextStepSubmission): string[] {
  const next = submission.nextAction
  if (next === null) return ['nextAction is required for this decision']
  const violations: string[] = []
  if (!nonBlank(next.title)) violations.push('nextAction.title must not be blank')
  if (!nonBlank(next.description)) violations.push('nextAction.description must not be blank')
  if (next.successCriteria.length === 0) violations.push('nextAction.successCriteria needs at least one verifiable criterion')
  if (next.successCriteria.some(criterion => !nonBlank(criterion))) violations.push('nextAction.successCriteria entries must not be blank')
  if (next.estimatedMinutes !== null && (!Number.isSafeInteger(next.estimatedMinutes) || next.estimatedMinutes <= 0)) {
    violations.push('nextAction.estimatedMinutes must be a positive whole number of minutes or null')
  }
  const expected = DECISION_ACTION_TYPE[submission.decision]
  if (expected !== undefined && next.actionType !== expected) {
    violations.push(`nextAction.actionType must be "${expected}" for decision ${submission.decision}`)
  }
  return violations
}

function branchProposalViolations(submission: NextStepSubmission): string[] {
  const proposal = submission.branchProposal
  if (proposal === null) return ['branchProposal is required for start_branch']
  const violations: string[] = []
  if (!nonBlank(proposal.knowledgeGap)) violations.push('branchProposal.knowledgeGap must not be blank')
  if (!nonBlank(proposal.whyRequired)) violations.push('branchProposal.whyRequired must not be blank')
  if (!nonBlank(proposal.minimumScope)) violations.push('branchProposal.minimumScope must not be blank')
  if (!nonBlank(proposal.exitCondition)) violations.push('branchProposal.exitCondition must not be blank')
  if (!nonBlank(proposal.returnPoint)) violations.push('branchProposal.returnPoint must not be blank')
  if (proposal.successCriteria.length === 0) violations.push('branchProposal.successCriteria needs at least one criterion')
  return violations
}

/**
 * Check a submitted decision against the stored facts.
 * @param submission - the model's output, already schema-valid.
 * @param facts - what the store holds when the decision is applied.
 * @returns violations in reading order; empty means the decision can be applied.
 */
export function validateNextStep(submission: NextStepSubmission, facts: NextStepFacts): string[] {
  const violations: string[] = []
  if (!nonBlank(submission.rationale)) violations.push('rationale must not be blank')
  if (submission.confidence !== null && (submission.confidence < 0 || submission.confidence > 1)) {
    violations.push('confidence must be between 0 and 1, or null')
  }
  for (const update of submission.knowledgeUpdates) {
    if (!nonBlank(update.concept)) violations.push('knowledgeUpdates concept must not be blank')
    if (update.mastery === 'demonstrated') {
      violations.push(`knowledgeUpdates cannot report "${update.concept}" as demonstrated: demonstrated is granted only by evidence`)
    }
  }
  switch (submission.decision) {
    case 'start_branch':
      violations.push(...branchProposalViolations(submission), ...nextActionViolations(submission))
      if (facts.nextBranchDepth > MAX_BRANCH_DEPTH) {
        violations.push(`branches nest at most ${MAX_BRANCH_DEPTH} deep; choose another decision`)
      }
      if (!facts.canBranch) violations.push('there is no earlier action to branch from; continue on the mainline')
      break
    case 'resume_mainline': {
      const top = facts.topBranch
      if (top === null) violations.push('there is no active branch to leave')
      else if (top.coveredCriteria.length < top.minimumSuccessCriteria.length) {
        violations.push('the current branch has not met its minimum success criteria yet; continue inside it or start a nested branch')
      }
      break
    }
    case 'pause':
      break
    default:
      violations.push(...nextActionViolations(submission))
  }
  return violations
}

/** Rules of each card kind, beyond what every card keeps to. */
const CARD_RULES: Record<LearningCardKind, (card: LearningCard) => string[]> = {
  explain: card => [
    ...(nonBlank(card.title) || nonBlank(card.body) ? [] : ['explain needs a title or a body']),
    ...(card.body.length <= CARD_BODY_CHARS ? [] : [`body is longer than ${CARD_BODY_CHARS} characters`]),
  ],
  choice: card => [
    ...(nonBlank(card.question) ? [] : ['question must not be blank']),
    ...(card.options.length >= 2 && card.options.length <= MAX_CARD_OPTIONS
      ? []
      : [`options needs 2 to ${MAX_CARD_OPTIONS} entries`]),
    ...card.options.flatMap((option, index) => [
      ...(nonBlank(option.text) ? [] : [`options[${index}].text must not be blank`]),
      ...(option.text.length <= CARD_OPTION_CHARS ? [] : [`options[${index}].text is longer than ${CARD_OPTION_CHARS} characters`]),
    ]),
    ...(new Set(card.options.map(option => option.text)).size === card.options.length ? [] : ['options must not repeat an answer']),
    ...(card.options.filter(option => option.correct).length === 1 ? [] : ['exactly one option must have correct true']),
  ],
  fill: card => [
    ...(nonBlank(card.question) ? [] : ['question must not be blank']),
    ...card.accepted.flatMap((accepted, index) => [
      ...(nonBlank(accepted) ? [] : [`accepted[${index}] must not be blank`]),
      ...(accepted.length <= CARD_ANSWER_CHARS ? [] : [`accepted[${index}] is longer than ${CARD_ANSWER_CHARS} characters`]),
    ]),
    ...(new Set(card.accepted.map(normalizeCardAnswer)).size === card.accepted.length
      ? []
      : ['accepted must not list one answer twice']),
  ],
  // The question stands in the title or in the body: a model new to the card puts it in either.
  replies: card => [
    ...(nonBlank(card.title) || nonBlank(card.body) ? [] : ['replies needs a title or a body: what the learner is answering']),
    ...(card.chips.length > 0 ? [] : ['replies needs at least one chip']),
  ],
  // The task stands in the title or in the body; the code the learner starts from is theirs to leave out.
  code: card => [
    ...(nonBlank(card.title) || nonBlank(card.body) ? [] : ['code needs a title or a body: what the learner writes']),
    ...(card.starter.length <= CARD_STARTER_CHARS ? [] : [`starter is longer than ${CARD_STARTER_CHARS} characters`]),
  ],
}

/**
 * The learner's turn that carries what they wrote on a code card, and what its run printed, to the agent.
 * @param run - the run the learner handed in.
 * @returns the text the agent reads as the learner's own message.
 */
export function codeRunTurn(run: LearningCodeRun): string {
  const outcome = run.timedOut
    ? '运行超时，被终止了。'
    : run.exitCode === null ? '代码没能运行。' : `退出码 ${run.exitCode}，用时 ${(run.durationMs / 1000).toFixed(1)} 秒。`
  return [
    '我在卡片里写了代码，运行结果如下。',
    '', `\`\`\`${run.language}`, run.code, '\`\`\`', '', outcome, '',
    '标准输出：', '\`\`\`', run.stdout === '' ? '（没有输出）' : run.stdout, '\`\`\`',
    ...(run.stderr === '' ? [] : ['', '标准错误：', '\`\`\`', run.stderr, '\`\`\`']),
  ].join('\n')
}

/**
 * Check a card against the rules of its kind. The tool schema already fixed the types of its fields.
 * @param card - the card the agent submitted.
 * @returns violations in reading order; empty means the card can be shown.
 */
export function cardViolations(card: LearningCard): string[] {
  const shared: string[] = [
    ...(card.title.length <= CARD_TITLE_CHARS ? [] : [`title is longer than ${CARD_TITLE_CHARS} characters`]),
    ...(card.question.length <= CARD_QUESTION_CHARS ? [] : [`question is longer than ${CARD_QUESTION_CHARS} characters`]),
    ...(card.explanation.length <= CARD_EXPLANATION_CHARS
      ? []
      : [`explanation is longer than ${CARD_EXPLANATION_CHARS} characters`]),
    ...(card.chips.length <= MAX_CARD_CHIPS ? [] : [`chips needs at most ${MAX_CARD_CHIPS} entries`]),
    ...card.chips.flatMap((chip, index) => [
      ...(nonBlank(chip) ? [] : [`chips[${index}] must not be blank`]),
      ...(chip.length <= CARD_CHIP_CHARS ? [] : [`chips[${index}] is longer than ${CARD_CHIP_CHARS} characters`]),
    ]),
    ...(new Set(card.chips).size === card.chips.length ? [] : ['chips must not repeat a reply']),
  ]
  return [...shared, ...CARD_RULES[card.kind](card)]
}

/**
 * The text of an answer as cards compare it: one case, single spaces, no ending punctuation.
 * @param text - the answer as it was written.
 * @returns the answer as a fill compares it with the answers it accepts.
 */
export function normalizeCardAnswer(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.。!！?？、,，;；:：]+$/u, '')
}

/**
 * Judge an answer to a choice card.
 * @param card - the card.
 * @param answer - the text of the option the learner picked.
 * @returns whether that option is the right one; null when the answer is no option of the card.
 */
export function choiceVerdict(card: LearningCard, answer: string): boolean | null {
  const option = card.options.find(item => item.text === answer.trim())
  return option === undefined ? null : option.correct
}

/**
 * Judge an answer to a fill card.
 * @param card - the card.
 * @param answer - what the learner wrote.
 * @returns whether an accepted answer equals it; null when the card lists none and the agent judges it.
 */
export function fillVerdict(card: LearningCard, answer: string): boolean | null {
  if (card.accepted.length === 0) return null
  const given = normalizeCardAnswer(answer)
  return card.accepted.some(item => normalizeCardAnswer(item) === given)
}
