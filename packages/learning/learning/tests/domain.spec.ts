import { describe, expect, it } from 'vitest'
import {
  branchCoverage,
  buildDecisionContext,
  coveredCriteria,
  deriveState,
  dueForReview,
  goalProposalViolations,
  masteryAfterEvidence,
  mergeReportedMastery,
  pendingCriteria,
  validateNextStep,
} from '../src/domain.ts'
import { MAX_BRANCH_DEPTH } from '../src/constants.ts'
import type {
  AlternativeActionProposal,
  BranchProposal,
  GoalProposalSubmission,
  LearningAction,
  LearningBranch,
  LearningEvidence,
  LearningGoal,
  NextActionProposal,
  NextStepSubmission,
} from '../src/types.ts'

const action = (criteria: string[]): Pick<LearningAction, 'id' | 'successCriteria'> => ({
  id: 'action-1' as LearningAction['id'],
  successCriteria: criteria,
})

const evidence = (outcome: 'pass' | 'fail', ...criterionIndexes: number[]): LearningEvidence => ({
  id: `evidence-${outcome}-${criterionIndexes.join('-')}` as LearningEvidence['id'],
  actionId: 'action-1' as LearningAction['id'],
  knowledgeId: null,
  concept: '变量',
  evidenceType: 'recall',
  content: '用户原话',
  outcome,
  criterionIndexes,
  createdAt: '2026-12-04T00:00:00.000Z',
})

/** The step the decision recommends, in the size it recommends. */
const RECOMMENDED: NextActionProposal = {
  actionType: 'learn',
  title: '理解变量',
  summary: '先弄懂变量是什么',
  tasks: ['读一遍材料'],
  description: '读一节，然后复述',
  estimatedMinutes: 20,
  successCriteria: ['能用自己的话说出变量是什么'],
  relatedKnowledge: ['变量'],
  toolTier: 'none',
  size: 'standard',
  difficulty: 'moderate',
}

/** The same step at the two sizes the decision does not recommend. */
const others = (next: NextActionProposal): AlternativeActionProposal[] => [
  { ...next, title: '理解变量（小步）', estimatedMinutes: 10, size: 'small', rationale: '想先走一小步时选它。' },
  { ...next, title: '理解变量（整段）', estimatedMinutes: 60, size: 'large', difficulty: 'stretch', rationale: '想一次走远一点时选它。' },
]

const submission = (patch: Partial<NextStepSubmission>): NextStepSubmission => ({
  decision: 'start_learning',
  rationale: '先弄懂变量',
  confidence: 0.8,
  sessionSummary: '',
  knowledgeUpdates: [],
  nextAction: RECOMMENDED,
  alternativeActions: others(RECOMMENDED),
  branchProposal: null,
  ...patch,
})

const facts = { nextBranchDepth: 1, topBranch: null, canBranch: true }

/** The violation for a size of a step inside a branch that leaves minimums still open out. */
const carries = (label: string, ...left: string[]): string =>
  `${label}.successCriteria must carry, word for word, each minimum success criterion of the branch that no passing evidence covers yet; missing: ${
    left.map(criterion => `"${criterion}"`).join(', ')
  }`

describe('evidence coverage', () => {
  it('covers only criteria that passing evidence names, ignoring out-of-range indexes', () => {
    expect(coveredCriteria(action(['a', 'b', 'c']), [evidence('pass', 2, 1), evidence('pass', 9), evidence('fail', 0)])).toEqual([1, 2])
  })

  it('lists the uncovered criteria in order', () => {
    expect(pendingCriteria(action(['a', 'b', 'c', 'd']), [evidence('pass', 2), evidence('pass', 0)])).toEqual([1, 3])
  })

  it('matches a step’s criterion to a branch minimum by the words it uses, not by its index', () => {
    const branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'> = { id: 'branch-1' as LearningBranch['id'], minimumSuccessCriteria: ['x', 'y'] }
    const inside = [
      { id: 'a' as LearningAction['id'], branchId: branch.id, successCriteria: ['not y', 'y'] },
      { id: 'b' as LearningAction['id'], branchId: null, successCriteria: ['x', 'y'] },
      { id: 'c' as LearningAction['id'], branchId: 'branch-2' as LearningBranch['id'], successCriteria: ['x'] },
    ]
    const of = (id: string): LearningEvidence[] => (id === 'a' ? [evidence('pass', 1), { ...evidence('fail', 0), actionId: 'c' as LearningAction['id'] }] : [])
    // Step a's own criterion 1 is worded as the branch's minimum 'y': it covers that minimum by wording, not by index.
    expect(branchCoverage(branch, inside, of)).toEqual([1])
    // The same evidence with a step wording that matches no minimum covers nothing.
    const noMatch = [{ id: 'a' as LearningAction['id'], branchId: branch.id, successCriteria: ['neither', 'nor'] }]
    expect(branchCoverage(branch, noMatch, of)).toEqual([])
  })
})

describe('mastery', () => {
  it('never grants demonstrated from evidence alone', () => {
    expect(masteryAfterEvidence('unknown', 'pass')).toBe('developing')
    expect(masteryAfterEvidence('introduced', 'fail')).toBe('introduced')
    expect(masteryAfterEvidence('developing', 'fail')).toBe('developing')
    expect(masteryAfterEvidence('demonstrated', 'fail')).toBe('demonstrated')
  })

  it('lets a report raise, flag for review, or clear review, but not grant demonstrated', () => {
    expect(mergeReportedMastery('unknown', 'developing')).toBe('developing')
    expect(mergeReportedMastery('developing', 'introduced')).toBe('developing')
    expect(mergeReportedMastery('developing', 'demonstrated')).toBe('developing')
    expect(mergeReportedMastery('demonstrated', 'needs_review')).toBe('needs_review')
    expect(mergeReportedMastery('demonstrated', 'developing')).toBe('demonstrated')
    expect(mergeReportedMastery('needs_review', 'developing')).toBe('developing')
  })

  it('is due for review once a demonstrated item has gone unassessed for the interval', () => {
    const now = '2026-12-04T00:00:00.000Z'
    expect(dueForReview({ mastery: 'demonstrated', lastAssessedAt: '2026-11-27T00:00:00.000Z' }, now, 7)).toBe(true)
    expect(dueForReview({ mastery: 'demonstrated', lastAssessedAt: '2026-11-28T00:00:00.000Z' }, now, 7)).toBe(false)
    expect(dueForReview({ mastery: 'developing', lastAssessedAt: '2026-01-01T00:00:00.000Z' }, now, 7)).toBe(false)
    expect(dueForReview({ mastery: 'demonstrated', lastAssessedAt: null }, now, 7)).toBe(false)
  })
})

describe('derived state', () => {
  const goal = (status: LearningGoal['status']): LearningGoal => ({
    id: 'goal-1' as LearningGoal['id'], title: '目标', description: '', aiUnderstanding: '', status, version: 1,
    createdAt: '', updatedAt: '',
  })
  const base = { goal: goal('active'), revising: false, recommended: null, current: null, decision: { phase: 'idle' } as const }

  it('walks from no goal to a recommended action', () => {
    expect(deriveState({ ...base, goal: null })).toBe('onboarding')
    expect(deriveState({ ...base, goal: null, revising: true })).toBe('exploring_goal')
    expect(deriveState({ ...base, decision: { phase: 'running', trigger: 'retry' } })).toBe('awaiting_decision')
    expect(deriveState(base)).toBe('awaiting_decision')
    expect(deriveState({ ...base, recommended: action([]) as LearningAction })).toBe('waiting_for_action')
  })

  it('tells a branch action from a mainline action', () => {
    const mainline = { ...action([]), branchId: null, status: 'in_progress' } as LearningAction
    const inBranch = { ...action([]), branchId: 'branch-1' as LearningBranch['id'], status: 'in_progress' } as LearningAction
    const verifying = { ...mainline, status: 'awaiting_verification' } as LearningAction
    expect(deriveState({ ...base, current: mainline })).toBe('action_in_progress')
    expect(deriveState({ ...base, current: inBranch })).toBe('branch_in_progress')
    expect(deriveState({ ...base, current: verifying })).toBe('awaiting_verification')
  })

  it('puts a failed decision, a pending revision, and the goal lifecycle first', () => {
    expect(deriveState({ ...base, decision: { phase: 'failed', trigger: 'retry', error: 'x' } })).toBe('blocked')
    expect(deriveState({ ...base, revising: true })).toBe('revising_goal')
    expect(deriveState({ ...base, goal: goal('paused') })).toBe('paused')
    expect(deriveState({ ...base, goal: goal('completed') })).toBe('goal_completed')
    expect(deriveState({ ...base, goal: goal('exploring') })).toBe('exploring_goal')
  })
})

describe('the next-step decision input', () => {
  it('carries the trigger, the branch stack with coverage, and open gap flags', () => {
    const branch: LearningBranch = {
      id: 'branch-1' as LearningBranch['id'], goalId: 'goal-1' as LearningGoal['id'], parentBranchId: null, depth: 1,
      sourceActionId: 'a' as LearningAction['id'], sourceActionTitle: '', knowledgeGap: '函数', whyRequired: '', minimumScope: '',
      minimumSuccessCriteria: ['能定义函数', '能调用函数'], exitCondition: '', returnPoint: '', returnActionId: null,
      status: 'in_progress', createdAt: '', closedAt: null,
    }
    const inside: LearningAction = { ...action(['能定义函数']), id: 'a2' as LearningAction['id'], branchId: branch.id } as LearningAction
    const context = buildDecisionContext({
      trigger: 'action_completed',
      triggerDetail: '做完了',
      goal: { id: 'goal-1' as LearningGoal['id'], title: '学会编程', description: '从零开始', aiUnderstanding: '能写小程序', status: 'active', version: 1, createdAt: '', updatedAt: '' },
      profile: { baseline: '没学过', expectations: '', timeConstraint: '' },
      preferences: null,
      knowledge: [],
      evidence: [{ ...evidence('pass', 0), actionId: inside.id }],
      actions: [inside],
      branches: [branch],
      gapFlags: [{ gap: '循环', whyItBlocks: '不懂循环就看不懂例子', minimumNeeded: '会写 for' }],
      dialogueTail: 'user: 懂了',
    })
    expect(context.trigger).toBe('action_completed')
    expect(context.branchStack).toEqual([expect.objectContaining({ depth: 1, coveredCriteria: [0] })])
    expect(context.openGapFlags).toEqual([{ gap: '循环', whyItBlocks: '不懂循环就看不懂例子', minimumNeeded: '会写 for' }])
    expect(context.dialogueTail).toBe('user: 懂了')
    expect(context.profile.baseline).toBe('没学过')
  })
})

describe('validation of a submitted decision', () => {
  it('accepts a complete next action', () => {
    expect(validateNextStep(submission({}), facts)).toEqual([])
  })

  it('rejects a blank rationale and an impossible confidence', () => {
    expect(validateNextStep(submission({ rationale: '  ' }), facts)).toEqual(['rationale must not be blank'])
    expect(validateNextStep(submission({ confidence: 1.5 }), facts)).toEqual(['confidence must be between 0 and 1, or null'])
  })

  it('refuses demonstrated from a report', () => {
    const violations = validateNextStep(submission({ knowledgeUpdates: [{ concept: '变量', description: '', mastery: 'demonstrated' }] }), facts)
    expect(violations).toEqual(['knowledgeUpdates cannot report "变量" as demonstrated: demonstrated is granted only by evidence'])
  })

  it('requires a usable next action for the action decisions', () => {
    expect(validateNextStep(submission({ nextAction: null }), facts)).toEqual(['nextAction is required for this decision'])
    expect(validateNextStep(submission({ nextAction: { ...RECOMMENDED, successCriteria: [] } }), facts))
      .toEqual(['nextAction.successCriteria needs at least one verifiable criterion'])
    expect(validateNextStep(submission({
      decision: 'read', nextAction: { ...RECOMMENDED, actionType: 'learn' }, alternativeActions: others({ ...RECOMMENDED, actionType: 'read' }),
    }), facts)).toEqual(['nextAction.actionType must be "read" for this decision'])
    expect(validateNextStep(submission({ nextAction: { ...RECOMMENDED, estimatedMinutes: 0 } }), facts))
      .toEqual(['nextAction.estimatedMinutes must be a positive whole number of minutes or null'])
  })

  it('requires the next step to come in three sizes: the recommended one and two more, one of each size', () => {
    expect(validateNextStep(submission({ alternativeActions: [] }), facts))
      .toEqual(['alternativeActions needs exactly 2 entries: the next step comes in three sizes'])
    expect(validateNextStep(submission({ alternativeActions: others(RECOMMENDED).slice(0, 1) }), facts))
      .toEqual(['alternativeActions needs exactly 2 entries: the next step comes in three sizes'])
    // Two other sizes that repeat the recommended size leave one size out.
    const repeated = others(RECOMMENDED).map(other => ({ ...other, size: 'standard' as const }))
    expect(validateNextStep(submission({ alternativeActions: repeated }), facts))
      .toEqual(['nextAction and alternativeActions must have three different sizes: one small, one standard, one large'])
    // A larger size takes no less time than a smaller one; a size that says no time is not compared.
    const [smallSize, largeSize] = others(RECOMMENDED)
    expect(validateNextStep(submission({
      nextAction: { ...RECOMMENDED, estimatedMinutes: 30 },
      alternativeActions: [{ ...smallSize!, estimatedMinutes: 45 }, largeSize!],
    }), facts)).toEqual(['estimatedMinutes must not be shorter for a larger size: a small step takes the least time, a large one the most'])
    expect(validateNextStep(submission({
      nextAction: { ...RECOMMENDED, estimatedMinutes: null },
      alternativeActions: [{ ...smallSize!, estimatedMinutes: 45 }, largeSize!],
    }), facts)).toEqual([])
    // A recommended size other than standard takes the other two beside it.
    const small: NextActionProposal = { ...RECOMMENDED, size: 'small' }
    expect(validateNextStep(submission({
      nextAction: small,
      alternativeActions: [{ ...RECOMMENDED, size: 'standard', rationale: '状态好的时候选它。' }, ...others(RECOMMENDED).slice(1)],
    }), facts)).toEqual([])
  })

  it('checks each other size as a whole step, and asks why it suits the learner', () => {
    const [first, second] = others(RECOMMENDED)
    expect(validateNextStep(submission({
      alternativeActions: [
        { ...first!, title: ' ', summary: '', description: '', tasks: ['', ...Array.from({ length: 5 }, () => '做一件事')], successCriteria: ['', 'x'.repeat(61)] },
        { ...second!, actionType: 'practice', estimatedMinutes: -5, rationale: ' ' },
      ],
    }), facts)).toEqual([
      'alternativeActions[0].title must not be blank',
      'alternativeActions[0].summary must not be blank',
      'alternativeActions[0].description must not be blank',
      'alternativeActions[0].tasks needs at most 4 entries',
      'alternativeActions[0].tasks[0] must not be blank',
      'alternativeActions[0].successCriteria[0] must not be blank',
      'alternativeActions[0].successCriteria[1] is longer than 60 characters',
      'alternativeActions[1].estimatedMinutes must be a positive whole number of minutes or null',
      'alternativeActions[1].rationale must not be blank',
    ])
    // Each size takes the kind of work that suits it: a larger bite can be practice where the lesson is the recommended size.
    expect(validateNextStep(submission({
      alternativeActions: [{ ...first!, rationale: '时间零碎的时候选它。' }, { ...second!, actionType: 'practice', rationale: '想自己多做的时候选它。' }],
    }), facts)).toEqual([])
    // A question is never a size of a step.
    expect(validateNextStep(submission({
      alternativeActions: [{ ...first!, rationale: '时间零碎的时候选它。' }, { ...second!, actionType: 'clarify', rationale: '想自己多做的时候选它。' }],
    }), facts)).toEqual(['alternativeActions[1].actionType cannot be "clarify": a question comes in one size only'])
    expect(validateNextStep(submission({
      alternativeActions: [{ ...first!, rationale: 'x'.repeat(121) }, { ...second!, tasks: ['y'.repeat(41)] }],
    }), facts)).toEqual([
      'alternativeActions[0].rationale is longer than 120 characters',
      'alternativeActions[1].tasks[0] is longer than 40 characters',
    ])
  })

  it('asks a question of only one size', () => {
    // A step that asks the learner a question carries the question in its title, which may be a sentence.
    const question: NextActionProposal = {
      ...RECOMMENDED, actionType: 'clarify', title: '你每周能拿出几个整段的时间，分别是什么时候？', tasks: [], size: 'standard',
    }
    expect(validateNextStep(submission({ decision: 'clarify_goal', nextAction: question, alternativeActions: [] }), facts)).toEqual([])
    // Its title is still refused once it is longer than a question needs to be.
    expect(validateNextStep(submission({ decision: 'clarify_goal', nextAction: { ...question, title: '问'.repeat(101) }, alternativeActions: [] }), facts))
      .toEqual(['nextAction.title is longer than 100 characters'])
    // A question sent with other sizes beside it is refused by name: the page would offer them, and taking one would replace the question.
    expect(validateNextStep(submission({ decision: 'clarify_goal', nextAction: question }), facts))
      .toEqual(['alternativeActions must be empty for clarify_goal: a question comes in one size only'])
  })

  it('keeps what the page shows of a step short enough to read at a glance', () => {
    expect(validateNextStep(submission({
      nextAction: {
        ...RECOMMENDED, title: 'x'.repeat(41), summary: 'y'.repeat(61), tasks: ['z'.repeat(41)], successCriteria: ['w'.repeat(61)],
      },
    }), facts)).toEqual([
      'nextAction.title is longer than 40 characters',
      'nextAction.summary is longer than 60 characters',
      'nextAction.tasks[0] is longer than 40 characters',
      'nextAction.successCriteria[0] is longer than 60 characters',
    ])
    expect(validateNextStep(submission({ nextAction: { ...RECOMMENDED, summary: ' ' } }), facts))
      .toEqual(['nextAction.summary must not be blank'])
    // A step has the learner do something; a question is no step to do, and four standards are the most a step is held to.
    expect(validateNextStep(submission({ nextAction: { ...RECOMMENDED, tasks: [] } }), facts))
      .toEqual(['nextAction.tasks needs at least one thing the learner does'])
    expect(validateNextStep(submission({ nextAction: { ...RECOMMENDED, successCriteria: ['能做到 A', '能做到 B', '能做到 C', '能做到 D', '能做到 E'] } }), facts))
      .toEqual(['nextAction.successCriteria needs at most 4 entries'])
  })

  it('requires a complete branch proposal, a first action that carries its minimum, and room to nest', () => {
    const branch = { knowledgeGap: '循环', whyRequired: '例子都用到', minimumScope: '会写 for', successCriteria: ['能写出 for 循环'], exitCondition: '独立写出一个', returnPoint: '回到「函数」这一步' }
    const first: NextActionProposal = { ...RECOMMENDED, actionType: 'practice', successCriteria: ['能写出 for 循环', '能读出循环的每一轮'] }
    // The three sizes of the first step all carry the branch's minimum.
    const opening = (patch: Partial<NextStepSubmission>): NextStepSubmission =>
      submission({ decision: 'start_branch', branchProposal: branch, nextAction: first, alternativeActions: others(first), ...patch })
    expect(validateNextStep(opening({}), facts)).toEqual([])
    expect(validateNextStep(opening({ branchProposal: null }), facts)).toEqual(['branchProposal is required for start_branch'])
    expect(validateNextStep(opening({ branchProposal: { ...branch, exitCondition: ' ' } }), facts))
      .toEqual(['branchProposal.exitCondition must not be blank'])
    expect(validateNextStep(opening({}), { ...facts, nextBranchDepth: MAX_BRANCH_DEPTH + 1 }))
      .toEqual([`branches nest at most ${MAX_BRANCH_DEPTH} deep; choose another decision`])
    expect(validateNextStep(opening({}), { ...facts, canBranch: false }))
      .toEqual(['there is no earlier action to branch from; continue on the mainline'])
    // The first step is a step inside the branch, and none of its minimums is met yet: every size of it carries one.
    // A size that says the minimum in other words carries none.
    const reworded: NextActionProposal = { ...first, successCriteria: ['能独立写出 for 循环'] }
    expect(validateNextStep(opening({ nextAction: reworded }), facts)).toEqual([carries('nextAction', '能写出 for 循环')])
    const [small, large] = others(first)
    if (small === undefined || large === undefined) throw new Error('a step comes in three sizes')
    const oneSizeShort = [small, { ...large, successCriteria: ['能读出循环的每一轮'] }]
    expect(validateNextStep(opening({ alternativeActions: oneSizeShort }), facts))
      .toEqual([carries('alternativeActions[1]', '能写出 for 循环')])
    // A minimum is met by a step's criterion that carries it, so it is held to what one criterion can hold.
    expect(validateNextStep(opening({ branchProposal: { ...branch, successCriteria: ['a', 'b', 'c', 'd', 'e'] } }), facts)).toEqual([
      'branchProposal.successCriteria needs at most 4 entries', carries('nextAction', 'a', 'b', 'c', 'd', 'e'),
      carries('alternativeActions[0]', 'a', 'b', 'c', 'd', 'e'), carries('alternativeActions[1]', 'a', 'b', 'c', 'd', 'e'),
    ])
    const long = 'x'.repeat(61)
    expect(validateNextStep(opening({ branchProposal: { ...branch, successCriteria: [long] } }), facts)).toEqual([
      'branchProposal.successCriteria[0] is longer than 60 characters', carries('nextAction', long),
      carries('alternativeActions[0]', long), carries('alternativeActions[1]', long),
    ])
    expect(validateNextStep(opening({ branchProposal: { ...branch, successCriteria: [' '] } }), facts)).toEqual([
      'branchProposal.successCriteria[0] must not be blank', carries('nextAction', ' '),
      carries('alternativeActions[0]', ' '), carries('alternativeActions[1]', ' '),
    ])
  })

  it('has a step named inside a branch carry every minimum of it that is still open', () => {
    const open = { minimumSuccessCriteria: ['能写出 for 循环', '能说出每一轮在做什么'], coveredCriteria: [1] }
    const carrying = { ...RECOMMENDED, successCriteria: ['能写出 for 循环'] }
    expect(validateNextStep(submission({ nextAction: carrying, alternativeActions: others(carrying) }), { ...facts, topBranch: open }))
      .toEqual([])
    expect(validateNextStep(submission({ nextAction: RECOMMENDED }), { ...facts, topBranch: open })).toEqual([
      carries('nextAction', '能写出 for 循环'), carries('alternativeActions[0]', '能写出 for 循环'), carries('alternativeActions[1]', '能写出 for 循环'),
    ])
    // Once every minimum has evidence, a step inside the branch may practice anything.
    expect(validateNextStep(submission({ nextAction: RECOMMENDED }), { ...facts, topBranch: { ...open, coveredCriteria: [0, 1] } }))
      .toEqual([])
    // A question is no step to do: it carries nothing.
    const question: NextActionProposal = { ...RECOMMENDED, actionType: 'clarify', title: '你想先学哪一种循环？' }
    expect(validateNextStep(submission({ decision: 'clarify_goal', nextAction: question, alternativeActions: [] }), { ...facts, topBranch: open }))
      .toEqual([])
  })

  it('lets the mainline resume only once the innermost branch met its minimum', () => {
    const done = { minimumSuccessCriteria: ['a', 'b'], coveredCriteria: [0, 1] }
    const partial = { minimumSuccessCriteria: ['a', 'b'], coveredCriteria: [0] }
    expect(validateNextStep(submission({ decision: 'resume_mainline', nextAction: null }), { ...facts, topBranch: done })).toEqual([])
    expect(validateNextStep(submission({ decision: 'resume_mainline' }), facts)).toEqual(['there is no active branch to leave'])
    // The refusal names the minimum that no evidence covers: the decision can carry it word for word into a step.
    expect(validateNextStep(submission({ decision: 'resume_mainline', nextAction: null }), { ...facts, topBranch: partial }))
      .toEqual([[
        'the current branch has not met its minimum success criteria yet; no passing evidence covers "b". ',
        'A step inside the branch counts toward a minimum only when one of its successCriteria carries it word for word: ',
        'name a step inside the branch whose successCriteria carry every one of them, or start a nested branch',
      ].join('')])
  })

  it('asks nothing of a pause', () => {
    expect(validateNextStep(submission({ decision: 'pause', nextAction: null }), facts)).toEqual([])
  })
})

describe('evidence counted towards a branch', () => {
  it('counts only the passing evidence of the branch’s own actions, and only criteria the branch names', () => {
    const branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'> = { id: 'branch-1' as LearningBranch['id'], minimumSuccessCriteria: ['能定义函数', '能调用函数'] }
    // The inside step's criteria are worded as the branch's two minimums in reverse order: its index 1 names the branch's
    // minimum 0, so that evidence covers branch index 0 — by wording, not by the shared index.
    const inside = { id: 'inside' as LearningAction['id'], branchId: branch.id, successCriteria: ['能调用函数', '能定义函数'] }
    const outside = { id: 'outside' as LearningAction['id'], branchId: null, successCriteria: ['x'] }
    const record = (actionId: LearningAction['id'], outcome: 'pass' | 'fail', criterionIndexes: number[]): LearningEvidence =>
      ({ ...evidence(outcome), actionId, criterionIndexes })
    const evidenceOf = (actionId: LearningAction['id']): LearningEvidence[] => actionId === outside.id
      ? [record(outside.id, 'pass', [0])]
      : [record(inside.id, 'pass', [1, 7, -1]), record(inside.id, 'fail', [0])]
    expect(branchCoverage(branch, [outside, inside], evidenceOf)).toEqual([0])
    // Criteria are listed in order, whatever order the evidence named them in.
    const both = [record(inside.id, 'pass', [1]), record(inside.id, 'pass', [0])]
    expect(branchCoverage(branch, [inside], () => both)).toEqual([0, 1])
    // Whitespace around a criterion's words does not change which minimum it names: it is trimmed and its runs
    // collapsed before the comparison.
    const spaced = { id: 'inside' as LearningAction['id'], branchId: branch.id, successCriteria: ['  能定义函数 ', ' 能调用函数  '] }
    expect(branchCoverage(branch, [spaced], () => both)).toEqual([0, 1])
  })

  it('counts a criterion that carries a minimum, and nothing that only resembles one', () => {
    // The wording of a real session: the step inside the branch reworded two of the branch's minimums.
    const branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'> = {
      id: 'branch-1' as LearningBranch['id'],
      minimumSuccessCriteria: [
        '不看资料，用一个生活类比说出记忆管家是一直开着的小程序',
        '不看资料，说出是 agent 主动去找记忆管家存取记忆',
        '不看资料，说出 macOS 负责开机自启和挂了就重启',
        '能说出 FTS 检索的用途',
      ],
    }
    const inside = {
      id: 'inside' as LearningAction['id'], branchId: branch.id,
      successCriteria: [
        '不看资料，说出记忆管家是一直开着的小程序',
        '不看资料，说出是 agent 主动找记忆管家存取记忆',
        '不看资料，说出 macOS 负责开机自启和挂了就重启，并能举一个例子',
        '能说出 embedding 检索的用途',
      ],
    }
    const proved = (): LearningEvidence[] => [{ ...evidence('pass'), actionId: inside.id, criterionIndexes: [0, 1, 2, 3] }]
    // Only the third criterion carries its minimum, with more asked on top; the other three say it in other words.
    expect(branchCoverage(branch, [inside], proved)).toEqual([2])
    // Alike wording that says something else stands for nothing, whatever it shares with the minimum.
    const minimum = '不看资料，说出记忆管家是一直开着的小程序'
    const alike = [
      '说出记忆管家是一直开着的小程序',
      '看资料，说出记忆管家是一直开着的小程序',
      '不看资料，说出记忆管家不是一直开着的小程序',
      '能说出记忆管家是一直开着的小程序，并能举一个例子',
    ]
    for (const criterion of alike) {
      const ofOne = { ...branch, minimumSuccessCriteria: [minimum] }
      expect(branchCoverage(ofOne, [{ ...inside, successCriteria: [criterion] }], proved), criterion).toEqual([])
    }
    // A neighbouring minimum, another number, or another way of quoting is another thing.
    const other = (minimums: string[], criterion: string): void => {
      const ofOther = { ...branch, minimumSuccessCriteria: minimums }
      expect(branchCoverage(ofOther, [{ ...inside, successCriteria: [criterion] }], proved)).toEqual([])
    }
    other(['能说出索引的代价', '能说出索引的局限'], '能说出索引的作用')
    other(['能说出事务的两要素'], '能说出事务的三要素')
    other(['能说出「索引」的作用'], '能说出索引的作用')
    // A blank minimum says nothing a criterion could carry.
    other([' '], '能说出索引的作用')
  })
})

describe('a decision with blanks in it', () => {
  const template = RECOMMENDED
  const next = (patch: Partial<NextActionProposal>): NextStepSubmission => submission({ nextAction: { ...template, ...patch } })
  const proposal = (patch: Partial<BranchProposal>): NextStepSubmission => submission({
    decision: 'start_branch',
    branchProposal: {
      knowledgeGap: '函数', whyRequired: '例子都用到', minimumScope: '会定义', successCriteria: ['能定义函数'], exitCondition: '独立写出一个', returnPoint: '回到第 1 步', ...patch,
    },
  })
  const all = (violations: string[]) => expect.arrayContaining(violations) as unknown[]

  it('refuses a next action whose title, description, or criteria are blank', () => {
    expect(validateNextStep(next({ title: ' ', description: '', successCriteria: ['能做到', ' '] }), facts)).toEqual(all([
      'nextAction.title must not be blank', 'nextAction.description must not be blank', 'nextAction.successCriteria[1] must not be blank',
    ]))
  })

  it('refuses a branch proposal with a blank part or no criterion', () => {
    expect(validateNextStep(proposal({ knowledgeGap: '', whyRequired: ' ', minimumScope: '', returnPoint: '', successCriteria: [] }), facts)).toEqual(all([
      'branchProposal.knowledgeGap must not be blank', 'branchProposal.whyRequired must not be blank', 'branchProposal.minimumScope must not be blank',
      'branchProposal.returnPoint must not be blank', 'branchProposal.successCriteria needs at least one criterion',
    ]))
  })

  it('refuses a knowledge update that names no concept', () => {
    expect(validateNextStep(submission({ knowledgeUpdates: [{ concept: ' ', description: '', mastery: 'introduced' }] }), facts)).toEqual([
      'knowledgeUpdates concept must not be blank',
    ])
  })
})

describe('a history with an action whose branch is not listed', () => {
  it('reads the action as lying on the mainline', () => {
    const orphan = {
      ...action(['能做到']), id: 'orphan' as LearningAction['id'], branchId: 'branch-gone' as LearningBranch['id'],
      sequence: 1, title: '理解变量', actionType: 'learn', status: 'completed',
    } as LearningAction
    const context = buildDecisionContext({
      trigger: 'action_completed', triggerDetail: '',
      goal: { id: 'goal-1' as LearningGoal['id'], title: '学会编程', description: '', aiUnderstanding: '', status: 'active', version: 1, createdAt: '', updatedAt: '' },
      preferences: null,
      profile: { baseline: '', expectations: '', timeConstraint: '' },
      knowledge: [], evidence: [], actions: [orphan], branches: [], gapFlags: [], dialogueTail: '',
    })
    expect(context.actionHistory).toEqual([{ sequence: 1, title: '理解变量', actionType: 'learn', status: 'completed', depth: 0 }])
  })
})

describe('a goal proposal', () => {
  const proposal = (patch: Partial<GoalProposalSubmission>): GoalProposalSubmission => ({
    kind: 'create', title: '学会写自动化脚本', description: '用 Python 处理每天的记录。', understanding: '你想用 Python 自动整理每天的记录。',
    baseline: '会一点 Python', expectations: '能自己写出脚本', timeConstraint: '每周五小时', changeReason: '',
    scope: ['读写表格', '整理成想要的格式'], limits: ['不做网页'], ...patch,
  })

  it('is accepted as the page lays it out', () => {
    expect(goalProposalViolations(proposal({}))).toEqual([])
  })

  it('names a blank field, and one longer than its place on the page', () => {
    expect(goalProposalViolations(proposal({ title: ' ', description: '', understanding: 'x'.repeat(301) }))).toEqual([
      'title must not be blank', 'description must not be blank', 'understanding is longer than 300 characters',
    ])
    expect(goalProposalViolations(proposal({ understanding: ' ' }))).toEqual(['understanding must not be blank'])
    expect(goalProposalViolations(proposal({
      baseline: 'b'.repeat(121), expectations: '', timeConstraint: 't'.repeat(121), changeReason: 'r'.repeat(121),
    }))).toEqual([
      'baseline is longer than 120 characters', 'timeConstraint is longer than 120 characters', 'changeReason is longer than 120 characters',
    ])
    // The description is read by the next-step decision, not laid out on a page: it may be as long as it takes.
    expect(goalProposalViolations(proposal({ description: 'd'.repeat(2000) }))).toEqual([])
  })

  it('keeps the scope and the limits to a few short points', () => {
    expect(goalProposalViolations(proposal({ scope: ['a', ' ', 'x'.repeat(51)], limits: Array.from({ length: 7 }, () => '不做') }))).toEqual([
      'scope[1] must not be blank', 'scope[2] is longer than 50 characters', 'limits needs at most 6 entries',
    ])
    expect(goalProposalViolations(proposal({ scope: Array.from({ length: 9 }, () => '一块'), limits: [] }))).toEqual(['scope needs at most 8 entries'])
  })
})
