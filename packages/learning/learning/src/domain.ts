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
  GoalProposalSubmission,
  LearningAction,
  LearningActionType,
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
  LearningPreferences,
  LearningProfileText,
  LearningStepSize,
  LearningTrigger,
  NextActionProposal,
  NextStepSubmission,
} from './types.ts'
import {
  CARD_ANSWER_CHARS, CARD_BODY_CHARS, CARD_CHIP_CHARS, CARD_EXPLANATION_CHARS, CARD_OPTION_CHARS, CARD_QUESTION_CHARS,
  CARD_STARTER_CHARS, CARD_TITLE_CHARS, GOAL_FACT_CHARS, GOAL_POINT_CHARS, GOAL_TITLE_CHARS, GOAL_UNDERSTANDING_CHARS,
  MAX_BRANCH_DEPTH, MAX_CARD_CHIPS, MAX_CARD_OPTIONS, MAX_GOAL_LIMITS, MAX_GOAL_SCOPE, MAX_STEP_CRITERIA, MAX_STEP_TASKS,
  STEP_CRITERION_CHARS, STEP_OFFER_RATIONALE_CHARS, STEP_QUESTION_CHARS, STEP_SUMMARY_CHARS, STEP_TASK_CHARS, STEP_TITLE_CHARS,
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
 *
 * Evidence names the step's own criteria by index, and a step's criteria are its own wording: the branch's minimum
 * criteria are separate wording on the branch, not the step's list. A criterion of the step therefore counts toward
 * the branch only when it stands for a branch minimum criterion, as {@link standsFor} says. Counting by index alone
 * would let the third standard of a step stand for the third minimum of a branch that never named it; comparing
 * alike wording would let a standard that names something else stand for a minimum. The decision that names a step
 * inside a branch has to make every size of it carry each minimum still open, so a step that ends has met them all.
 * @param branch - the branch whose minimum criteria are the standard
 * @param actions - the actions to count, each with its own criteria
 * @param evidenceOf - the evidence of one action, by action id
 * @returns the branch criteria that the evidence covers, as indexes into the branch's list.
 */
export function branchCoverage(
  branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'>,
  actions: readonly Pick<LearningAction, 'id' | 'branchId' | 'successCriteria'>[],
  evidenceOf: (actionId: ActionId) => readonly LearningEvidence[],
): number[] {
  const covered = new Set<number>()
  for (const action of actions) {
    if (action.branchId !== branch.id) continue
    for (const record of evidenceOf(action.id)) {
      if (record.outcome !== 'pass') continue
      for (const index of record.criterionIndexes) {
        const named = action.successCriteria[index]
        // A criterion that stands for no branch minimum is not covered: the step proved something else.
        if (named === undefined) continue
        branch.minimumSuccessCriteria.forEach((minimum, at) => {
          if (standsFor(named, minimum)) covered.add(at)
        })
      }
    }
  }
  return [...covered].sort((a, b) => a - b)
}

/**
 * Whether a step's success criterion stands for a minimum success criterion of the branch the step lies in: it says
 * the same, on trimmed and whitespace-collapsed text, or it says the same and asks more. A rewording does not stand
 * for it, and neither does a criterion that says only part of it.
 * @param criterion - the criterion of a step inside the branch, as stored.
 * @param minimum - a minimum criterion of the branch, as stored.
 * @returns whether evidence for the step's criterion stands for the branch minimum.
 */
export function standsFor(criterion: string, minimum: string): boolean {
  const named = normalizeCriterion(criterion)
  const wanted = normalizeCriterion(minimum)
  // A blank minimum says nothing a criterion could carry.
  return wanted !== '' && (named === wanted || named.includes(wanted))
}

/**
 * One criterion's text for matching, independent of incidental spacing.
 * @param text - the criterion as stored.
 * @returns the criterion with trimmed, collapsed whitespace.
 */
function normalizeCriterion(text: string): string {
  return text.trim().replace(/\s+/gu, ' ')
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
  preferences: LearningPreferences | null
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
    preferences: input.preferences,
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

/** Every size a step comes in. */
const STEP_SIZES: readonly LearningStepSize[] = ['small', 'standard', 'large']

/** Characters that take room and show nothing. */
const INVISIBLE = /[\u200B-\u200F\u2060\uFEFF]/g

/** A list marker, an ordinal, or a heading mark in front of a line. */
const MARKER = /^(?:(?:#{1,6}|[-*+>]|[•·▪◦■●►▶›»])\s+|[•·▪◦■●►▶›»①-⑳㉑-㉟ⅠⅡⅢ]|[（(]\d{1,2}[)）]|\d{1,2}[.、)）](?!\d))/

/**
 * Read a line of a card as the page shows it: its words without the Markdown marks, and without a list marker
 * or an ordinal in front. The page shows an option as this line and sends the one the learner picked as this
 * line, so the words of an option are told apart as this line.
 * @param text - the line as the model wrote it.
 * @returns the line as the learner reads it.
 */
export function plainLine(text: string): string {
  const words = text.replace(INVISIBLE, '')
    .replace(/```[^\n`]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*(?=\S)([^*\n]+?\S)\*\*/g, '$1')
    .replace(/~~(?=\S)([^~\n]+?\S)~~/g, '$1')
    // A single star emphasizes only where no word or number touches it: `2*3*4` and `a*b` are arithmetic.
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]\n]*\]/g, '$1')
    .replace(/\[\^[^\]\n]*\]/g, '')
    .replace(/<br\s*\/?>\s*/gi, ' ')
    .replace(/\*\*/g, '')
  let shown = words.replace(/\s+/g, ' ').trim()
  // A line may carry a few marks in front, as a numbered item of a bold label does.
  for (let marks = 0; marks < 3 && MARKER.test(shown); marks += 1) shown = shown.replace(MARKER, '').trim()
  return shown.replace(/\s+/g, ' ')
}

/**
 * Check one step's fields, whichever size it is.
 * @param step - the step as the model wrote it.
 * @param label - how the error names the step.
 * @param expected - the action type its decision takes; undefined when the decision takes any.
 * @returns violations in reading order.
 */
function stepViolations(step: NextActionProposal, label: string, expected: LearningActionType | undefined): string[] {
  const violations: string[] = []
  // A step that asks a question carries the question in its title, so its title may be a sentence.
  const titleChars = expected === 'clarify' ? STEP_QUESTION_CHARS : STEP_TITLE_CHARS
  if (!nonBlank(step.title)) violations.push(`${label}.title must not be blank`)
  if (step.title.length > titleChars) violations.push(`${label}.title is longer than ${titleChars} characters`)
  if (!nonBlank(step.summary)) violations.push(`${label}.summary must not be blank`)
  if (step.summary.length > STEP_SUMMARY_CHARS) violations.push(`${label}.summary is longer than ${STEP_SUMMARY_CHARS} characters`)
  if (!nonBlank(step.description)) violations.push(`${label}.description must not be blank`)
  // A question is no step to do: it has nothing to have the learner do.
  if (expected !== 'clarify' && step.tasks.length === 0) violations.push(`${label}.tasks needs at least one thing the learner does`)
  if (step.tasks.length > MAX_STEP_TASKS) violations.push(`${label}.tasks needs at most ${MAX_STEP_TASKS} entries`)
  step.tasks.forEach((task, index) => {
    if (!nonBlank(task)) violations.push(`${label}.tasks[${index}] must not be blank`)
    if (task.length > STEP_TASK_CHARS) violations.push(`${label}.tasks[${index}] is longer than ${STEP_TASK_CHARS} characters`)
  })
  if (step.successCriteria.length === 0) violations.push(`${label}.successCriteria needs at least one verifiable criterion`)
  if (step.successCriteria.length > MAX_STEP_CRITERIA) violations.push(`${label}.successCriteria needs at most ${MAX_STEP_CRITERIA} entries`)
  step.successCriteria.forEach((criterion, index) => {
    if (!nonBlank(criterion)) violations.push(`${label}.successCriteria[${index}] must not be blank`)
    if (criterion.length > STEP_CRITERION_CHARS) {
      violations.push(`${label}.successCriteria[${index}] is longer than ${STEP_CRITERION_CHARS} characters`)
    }
  })
  if (step.estimatedMinutes !== null && (!Number.isSafeInteger(step.estimatedMinutes) || step.estimatedMinutes <= 0)) {
    violations.push(`${label}.estimatedMinutes must be a positive whole number of minutes or null`)
  }
  if (expected !== undefined && step.actionType !== expected) {
    violations.push(`${label}.actionType must be "${expected}" for this decision`)
  }
  return violations
}

function nextActionViolations(submission: NextStepSubmission): string[] {
  const next = submission.nextAction
  if (next === null) return ['nextAction is required for this decision']
  return stepViolations(next, 'nextAction', DECISION_ACTION_TYPE[submission.decision])
}

/**
 * Check that the next step comes in its three sizes: the recommended one and two more, one of each size.
 * @param submission - the model's output, already schema-valid.
 * @returns violations in reading order.
 */
function alternativeActionsViolations(submission: NextStepSubmission): string[] {
  const next = submission.nextAction
  if (next === null) return []
  const others = submission.alternativeActions
  // A step that asks the learner a question is one question; it comes in no other size.
  if (submission.decision === 'clarify_goal') {
    return others.length === 0 ? [] : ['alternativeActions must be empty for clarify_goal: a question comes in one size only']
  }
  if (others.length !== STEP_SIZES.length - 1) {
    return [`alternativeActions needs exactly ${STEP_SIZES.length - 1} entries: the next step comes in three sizes`]
  }
  const violations = others.flatMap((other, index) => {
    const label = `alternativeActions[${index}]`
    // A larger bite of a step can be practice where the recommended size is a lesson: each size takes the
    // kind of work that suits it.
    const own = stepViolations(other, label, undefined)
    if (other.actionType === 'clarify') own.push(`${label}.actionType cannot be "clarify": a question comes in one size only`)
    if (!nonBlank(other.rationale)) own.push(`${label}.rationale must not be blank`)
    if (other.rationale.length > STEP_OFFER_RATIONALE_CHARS) {
      own.push(`${label}.rationale is longer than ${STEP_OFFER_RATIONALE_CHARS} characters`)
    }
    return own
  })
  if (new Set([next.size, ...others.map(other => other.size)]).size !== STEP_SIZES.length) {
    violations.push('nextAction and alternativeActions must have three different sizes: one small, one standard, one large')
    return violations
  }
  // The sizes are told apart by how much each takes on: when every size says a usable time, a larger one takes
  // no less. A time that is no usable time is said so where that size is checked.
  const timed = ([next, ...others] as const)
    .map(step => ({ rank: STEP_SIZES.indexOf(step.size), minutes: step.estimatedMinutes }))
    .filter((size): size is { rank: number; minutes: number } => size.minutes !== null && size.minutes > 0)
    .sort((left, right) => left.rank - right.rank)
  const shrinks = timed.slice(1).some((size, index) => {
    const smaller = timed[index]
    return smaller !== undefined && size.minutes < smaller.minutes
  })
  if (shrinks) {
    violations.push('estimatedMinutes must not be shorter for a larger size: a small step takes the least time, a large one the most')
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
  if (proposal.successCriteria.length > MAX_STEP_CRITERIA) {
    violations.push(`branchProposal.successCriteria needs at most ${MAX_STEP_CRITERIA} entries`)
  }
  proposal.successCriteria.forEach((criterion, index) => {
    if (!nonBlank(criterion)) violations.push(`branchProposal.successCriteria[${index}] must not be blank`)
    // A minimum is met only by a step's criterion that carries it, and a step's criterion has its own cap.
    if (criterion.length > STEP_CRITERION_CHARS) {
      violations.push(`branchProposal.successCriteria[${index}] is longer than ${STEP_CRITERION_CHARS} characters`)
    }
  })
  return violations
}

/**
 * Check that every size of the step a decision names inside a branch carries each minimum of the branch that no
 * passing evidence covers yet. Evidence of a step counts toward a minimum only through a criterion that stands for
 * it, and a step ends only once each of its criteria has evidence: a size that leaves an open minimum out could be
 * walked to its end with the branch no nearer its end. A question is no step to do: it proves nothing.
 * @param submission - the model's output, already schema-valid.
 * @param open - the minimum criteria of the branch that no passing evidence covers yet.
 * @returns violations in reading order.
 */
function branchStepViolations(submission: NextStepSubmission, open: readonly string[]): string[] {
  if (open.length === 0 || submission.decision === 'clarify_goal' || submission.nextAction === null) return []
  const leftOut = (step: Pick<LearningAction, 'successCriteria'>): readonly string[] =>
    open.filter(minimum => !step.successCriteria.some(criterion => standsFor(criterion, minimum)))
  const listed = (left: readonly string[]): string => left.map(criterion => `"${criterion}"`).join(', ')
  return [submission.nextAction, ...submission.alternativeActions].flatMap((step, index) => {
    const left = leftOut(step)
    return left.length === 0 ? [] : [
      `${index === 0 ? 'nextAction' : `alternativeActions[${index - 1}]`}.successCriteria must carry, word for word, each minimum success criterion `
      + `of the branch that no passing evidence covers yet; missing: ${listed(left)}`,
    ]
  })
}

/** The minimum criteria of a branch that no passing evidence covers yet. */
function openMinimums(branch: NonNullable<NextStepFacts['topBranch']>): string[] {
  return branch.minimumSuccessCriteria.filter((_, index) => !branch.coveredCriteria.includes(index))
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
      violations.push(
        ...branchProposalViolations(submission), ...nextActionViolations(submission), ...alternativeActionsViolations(submission),
        // The first step of the new branch is a step inside it, and none of its minimums is met yet.
        ...branchStepViolations(submission, submission.branchProposal?.successCriteria ?? []),
      )
      if (facts.nextBranchDepth > MAX_BRANCH_DEPTH) {
        violations.push(`branches nest at most ${MAX_BRANCH_DEPTH} deep; choose another decision`)
      }
      if (!facts.canBranch) violations.push('there is no earlier action to branch from; continue on the mainline')
      break
    case 'resume_mainline': {
      const top = facts.topBranch
      if (top === null) violations.push('there is no active branch to leave')
      else if (top.coveredCriteria.length < top.minimumSuccessCriteria.length) {
        // Name what is missing: the decision can only meet a minimum it can see, word for word.
        const listed = openMinimums(top).map(criterion => `"${criterion}"`).join(', ')
        violations.push(
          `the current branch has not met its minimum success criteria yet; no passing evidence covers ${listed}. `
          + 'A step inside the branch counts toward a minimum only when one of its successCriteria carries it word for word: '
          + 'name a step inside the branch whose successCriteria carry every one of them, or start a nested branch',
        )
      }
      break
    }
    case 'pause':
      break
    default: {
      violations.push(...nextActionViolations(submission), ...alternativeActionsViolations(submission))
      // A step named while a branch is open lies inside that branch.
      const top = facts.topBranch
      violations.push(...branchStepViolations(submission, top === null ? [] : openMinimums(top)))
      break
    }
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
    // Two options are the same answer when the learner reads the same words on both.
    ...(new Set(card.options.map(option => plainLine(option.text))).size === card.options.length ? [] : ['options must not repeat an answer']),
    ...(card.options.filter(option => option.correct).length === 1 ? [] : ['exactly one option must have correct true']),
  ],
  fill: card => [
    ...(nonBlank(card.question) ? [] : ['question must not be blank']),
    ...card.accepted.flatMap((accepted, index) => [
      ...(nonBlank(accepted) ? [] : [`accepted[${index}] must not be blank`]),
      ...(accepted.length <= CARD_ANSWER_CHARS ? [] : [`accepted[${index}] is longer than ${CARD_ANSWER_CHARS} characters`]),
    ]),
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
 * The conversation shows a learner's turn as it is written, so the code and what it printed are indented
 * rather than fenced: a fence would reach the page as three backticks. How the run ended is said the way
 * the page's status line says it; the exit status itself stays out of the learner's words.
 * @param run - the run the learner handed in.
 * @returns the text the agent reads as the learner's own message.
 */
export function codeRunTurn(run: LearningCodeRun): string {
  const seconds = `用时 ${(run.durationMs / 1000).toFixed(1)} 秒。`
  const outcome = run.timedOut
    ? '运行超时，已经停了。'
    : run.exitCode === null ? '代码没能运行。' : run.exitCode === 0 ? `运行完了，${seconds}` : `程序出错了，${seconds}`
  // Four spaces in front of every line set the code, and what it printed, apart from the learner's words.
  const quoted = (text: string): string[] => text.replace(/\n$/, '').split('\n').map(line => `    ${line}`)
  return [
    '我在卡片里写了代码，运行结果如下。',
    '', `我写的代码（${run.language}）：`, ...quoted(run.code),
    '', outcome, '',
    '标准输出：', ...(run.stdout === '' ? ['（没有输出）'] : quoted(run.stdout)),
    ...(run.stderr === '' ? [] : ['', '标准错误：', ...quoted(run.stderr)]),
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
 * Check a goal proposal's text against the lengths the page is laid out for. The tool schema already
 * fixed the types of its fields.
 * @param proposal - what the goal-dialogue agent submitted.
 * @returns violations in reading order; empty means the proposal waits for the learner.
 */
export function goalProposalViolations(proposal: GoalProposalSubmission): string[] {
  const violations: string[] = []
  const named = (field: 'title' | 'understanding', cap: number): void => {
    if (!nonBlank(proposal[field])) violations.push(`${field} must not be blank`)
    if (proposal[field].length > cap) violations.push(`${field} is longer than ${cap} characters`)
  }
  named('title', GOAL_TITLE_CHARS)
  // The description is read by the next-step decision, not laid out on a page: it may be as long as it takes.
  if (!nonBlank(proposal.description)) violations.push('description must not be blank')
  named('understanding', GOAL_UNDERSTANDING_CHARS)
  const facts: readonly (readonly [key: 'baseline' | 'expectations' | 'timeConstraint' | 'changeReason', value: string])[] = [
    ['baseline', proposal.baseline], ['expectations', proposal.expectations],
    ['timeConstraint', proposal.timeConstraint], ['changeReason', proposal.changeReason],
  ]
  for (const [field, value] of facts) {
    if (value.length > GOAL_FACT_CHARS) violations.push(`${field} is longer than ${GOAL_FACT_CHARS} characters`)
  }
  const points: readonly (readonly [field: 'scope' | 'limits', items: readonly string[], most: number])[] = [
    ['scope', proposal.scope, MAX_GOAL_SCOPE], ['limits', proposal.limits, MAX_GOAL_LIMITS],
  ]
  for (const [field, items, most] of points) {
    if (items.length > most) violations.push(`${field} needs at most ${most} entries`)
    items.forEach((point, index) => {
      if (!nonBlank(point)) violations.push(`${field}[${index}] must not be blank`)
      if (point.length > GOAL_POINT_CHARS) violations.push(`${field}[${index}] is longer than ${GOAL_POINT_CHARS} characters`)
    })
  }
  return violations
}

/**
 * The text of an answer as cards compare it: one case, with the spaces and pause marks it was written with
 * taken out and no ending punctuation. An ellipsis is the same in its one-character and three-dot
 * spellings, and a dot between two digits stays: it is part of a number.
 * @param text - the answer as it was written.
 * @returns the answer as a fill compares it with the answers it accepts.
 */
export function normalizeCardAnswer(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/\.{3,}/g, '…')
    .replace(/[\s,，、;；:：!！?？'"“”‘’。．]+/gu, '')
    .replace(/(?<!\d)\.|\.(?!\d)/g, '')
    .replace(/[…。]+$/u, '')
}

/**
 * Judge an answer to a choice card.
 * @param card - the card.
 * @param answer - the text of the option the learner picked.
 * @returns whether that option is the right one; null when the answer is no option of the card.
 */
export function choiceVerdict(card: LearningCard, answer: string): boolean | null {
  // The page shows an option as one line of plain words and sends that line: a mark the model wrote around
  // an option is no part of the answer, whichever side still holds it.
  const picked = plainLine(answer)
  const option = card.options.find(item => plainLine(item.text) === picked)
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
