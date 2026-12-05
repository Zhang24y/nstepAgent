import { describe, expect, it } from 'vitest'
import {
  branchCoverage,
  buildDecisionContext,
  coveredCriteria,
  deriveState,
  dueForReview,
  masteryAfterEvidence,
  mergeReportedMastery,
  pendingCriteria,
  validateNextStep,
} from '../src/domain.ts'
import { MAX_BRANCH_DEPTH } from '../src/constants.ts'
import type {
  BranchProposal,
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

const submission = (patch: Partial<NextStepSubmission>): NextStepSubmission => ({
  decision: 'start_learning',
  rationale: '先弄懂变量',
  confidence: 0.8,
  sessionSummary: '',
  knowledgeUpdates: [],
  nextAction: {
    actionType: 'learn',
    title: '理解变量',
    description: '读一节，然后复述',
    estimatedMinutes: 20,
    successCriteria: ['能用自己的话说出变量是什么'],
    relatedKnowledge: ['变量'],
    toolTier: 'none',
  },
  branchProposal: null,
  ...patch,
})

const facts = { nextBranchDepth: 1, topBranch: null, canBranch: true }

describe('evidence coverage', () => {
  it('covers only criteria that passing evidence names, ignoring out-of-range indexes', () => {
    expect(coveredCriteria(action(['a', 'b', 'c']), [evidence('pass', 2, 1), evidence('pass', 9), evidence('fail', 0)])).toEqual([1, 2])
  })

  it('lists the uncovered criteria in order', () => {
    expect(pendingCriteria(action(['a', 'b', 'c', 'd']), [evidence('pass', 2), evidence('pass', 0)])).toEqual([1, 3])
  })

  it('counts the evidence of every action inside the branch, by index into the branch criteria', () => {
    const branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'> = { id: 'branch-1' as LearningBranch['id'], minimumSuccessCriteria: ['x', 'y'] }
    const inside = [
      { id: 'a' as LearningAction['id'], branchId: branch.id },
      { id: 'b' as LearningAction['id'], branchId: null },
      { id: 'c' as LearningAction['id'], branchId: 'branch-2' as LearningBranch['id'] },
    ]
    const of = (id: string): LearningEvidence[] => (id === 'a' ? [evidence('pass', 1), { ...evidence('fail', 0), actionId: 'c' as LearningAction['id'] }] : [])
    expect(branchCoverage(branch, inside, of)).toEqual([1])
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
    expect(validateNextStep(submission({ nextAction: { ...submission({}).nextAction!, successCriteria: [] } }), facts))
      .toEqual(['nextAction.successCriteria needs at least one verifiable criterion'])
    expect(validateNextStep(submission({ decision: 'read', nextAction: { ...submission({}).nextAction!, actionType: 'learn' } }), facts))
      .toEqual(['nextAction.actionType must be "read" for decision read'])
    expect(validateNextStep(submission({ nextAction: { ...submission({}).nextAction!, estimatedMinutes: 0 } }), facts))
      .toEqual(['nextAction.estimatedMinutes must be a positive whole number of minutes or null'])
  })

  it('requires a complete branch proposal, a first action, and room to nest', () => {
    const branch = { knowledgeGap: '循环', whyRequired: '例子都用到', minimumScope: '会写 for', successCriteria: ['能写出 for 循环'], exitCondition: '独立写出一个', returnPoint: '回到「函数」这一步' }
    const first = { ...submission({}).nextAction!, actionType: 'practice' as const }
    expect(validateNextStep(submission({ decision: 'start_branch', branchProposal: branch, nextAction: first }), facts)).toEqual([])
    expect(validateNextStep(submission({ decision: 'start_branch', branchProposal: null, nextAction: first }), facts))
      .toEqual(['branchProposal is required for start_branch'])
    expect(validateNextStep(submission({ decision: 'start_branch', branchProposal: { ...branch, exitCondition: ' ' }, nextAction: first }), facts))
      .toEqual(['branchProposal.exitCondition must not be blank'])
    expect(validateNextStep(submission({ decision: 'start_branch', branchProposal: branch, nextAction: first }), { ...facts, nextBranchDepth: MAX_BRANCH_DEPTH + 1 }))
      .toEqual([`branches nest at most ${MAX_BRANCH_DEPTH} deep; choose another decision`])
    expect(validateNextStep(submission({ decision: 'start_branch', branchProposal: branch, nextAction: first }), { ...facts, canBranch: false }))
      .toEqual(['there is no earlier action to branch from; continue on the mainline'])
  })

  it('lets the mainline resume only once the innermost branch met its minimum', () => {
    const done = { minimumSuccessCriteria: ['a', 'b'], coveredCriteria: [0, 1] }
    const partial = { minimumSuccessCriteria: ['a', 'b'], coveredCriteria: [0] }
    expect(validateNextStep(submission({ decision: 'resume_mainline', nextAction: null }), { ...facts, topBranch: done })).toEqual([])
    expect(validateNextStep(submission({ decision: 'resume_mainline' }), facts)).toEqual(['there is no active branch to leave'])
    expect(validateNextStep(submission({ decision: 'resume_mainline', nextAction: null }), { ...facts, topBranch: partial }))
      .toEqual(['the current branch has not met its minimum success criteria yet; continue inside it or start a nested branch'])
  })

  it('asks nothing of a pause', () => {
    expect(validateNextStep(submission({ decision: 'pause', nextAction: null }), facts)).toEqual([])
  })
})

describe('evidence counted towards a branch', () => {
  it('counts only the passing evidence of the branch’s own actions, and only criteria the branch names', () => {
    const branch: Pick<LearningBranch, 'id' | 'minimumSuccessCriteria'> = { id: 'branch-1' as LearningBranch['id'], minimumSuccessCriteria: ['能定义函数', '能调用函数'] }
    const inside = { id: 'inside' as LearningAction['id'], branchId: branch.id }
    const outside = { id: 'outside' as LearningAction['id'], branchId: null }
    const record = (actionId: LearningAction['id'], outcome: 'pass' | 'fail', criterionIndexes: number[]): LearningEvidence =>
      ({ ...evidence(outcome), actionId, criterionIndexes })
    const evidenceOf = (actionId: LearningAction['id']): LearningEvidence[] => actionId === outside.id
      ? [record(outside.id, 'pass', [0])]
      : [record(inside.id, 'pass', [1, 7, -1]), record(inside.id, 'fail', [0])]
    expect(branchCoverage(branch, [outside, inside], evidenceOf)).toEqual([1])
    // Criteria are listed in order, whatever order the evidence named them in.
    const both = [record(inside.id, 'pass', [1]), record(inside.id, 'pass', [0])]
    expect(branchCoverage(branch, [inside], () => both)).toEqual([0, 1])
  })
})

describe('a decision with blanks in it', () => {
  const template = submission({}).nextAction!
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
      'nextAction.title must not be blank', 'nextAction.description must not be blank', 'nextAction.successCriteria entries must not be blank',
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
      profile: { baseline: '', expectations: '', timeConstraint: '' },
      knowledge: [], evidence: [], actions: [orphan], branches: [], gapFlags: [], dialogueTail: '',
    })
    expect(context.actionHistory).toEqual([{ sequence: 1, title: '理解变量', actionType: 'learn', status: 'completed', depth: 0 }])
  })
})
