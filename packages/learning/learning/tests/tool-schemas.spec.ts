import { describe, expect, it } from 'vitest'
import { validateArgs } from '@deepseek-ai/dsh-tools'
import {
  NEXT_STEP_PARAMETERS, parseEvidence, parseGoalChange, parseGoalProposal, parseGapFlag, parseNextStep, parseVerification,
} from '../src/tool-schemas.ts'

const action = {
  actionType: 'learn', title: '理解变量', summary: '先弄懂变量是什么', tasks: ['说出变量是什么', '自己用一个变量'], description: '读一节，然后复述',
  successCriteria: ['能用自己的话说出变量是什么'], relatedKnowledge: ['变量'], size: 'standard', difficulty: 'moderate',
}

/** The same step at another size. */
const other = { ...action, title: '理解变量（小步）', size: 'small', rationale: '想先走一小步时选它。' }

/** A parser's refusal, with the violations it names. */
const refused = (violations: string[]) => expect.objectContaining({ name: 'ToolArgsError', violations }) as { name: string; violations: string[] }

/** What the goal-dialogue agent submits for a new goal. */
const GOAL = {
  kind: 'create', title: '学会写自动化脚本', description: '用 Python 处理每天的记录。', understanding: '你想用 Python 自动整理每天的记录。',
}

describe('submit_next_step arguments', () => {
  it('accepts a pause that omits the next action and the branch and cannot rate its confidence', () => {
    const args = { decision: 'pause', rationale: '先停一停', confidence: null, sessionSummary: '', knowledgeUpdates: [] }
    expect(validateArgs(NEXT_STEP_PARAMETERS, args)).toEqual([])
    expect(parseNextStep(args)).toMatchObject({ decision: 'pause', confidence: null, nextAction: null, branchProposal: null })
  })

  it('accepts a next action without a branch field', () => {
    const args = { decision: 'start_learning', rationale: '先弄懂变量', knowledgeUpdates: [], nextAction: { ...action, toolTier: 'none' } }
    expect(validateArgs(NEXT_STEP_PARAMETERS, args)).toEqual([])
    expect(parseNextStep(args).nextAction).toMatchObject({ title: '理解变量', estimatedMinutes: null })
    // An other size is read as a whole step, with why it suits the learner.
    expect(parseNextStep({ ...args, alternativeActions: [other] }).alternativeActions)
      .toEqual([{ ...other, estimatedMinutes: null, toolTier: 'none' }])
  })

  it('names a step field the model left out or wrote wrong, wherever the step stands', () => {
    const without = ({ summary: _summary, ...rest }: typeof action): Omit<typeof action, 'summary'> => rest
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'start_learning', rationale: 'x', nextAction: without(action) }))
      .toEqual(['missing required property "nextAction.summary"'])
    expect(() => parseNextStep({ decision: 'start_learning', rationale: 'x', nextAction: { ...action, size: 'huge' } }))
      .toThrow(refused(['nextAction.size must be one of small, standard, large']))
    expect(() => parseNextStep({ decision: 'start_learning', rationale: 'x', nextAction: { ...action, difficulty: 3 } }))
      .toThrow(refused(['nextAction.difficulty must be a string']))
    expect(() => parseNextStep({ decision: 'start_learning', rationale: 'x', nextAction: action, alternativeActions: [{ ...other, tasks: '一件事' }] }))
      .toThrow(refused(['alternativeActions[0].tasks must be an array of strings']))
    expect(() => parseNextStep({ decision: 'start_learning', rationale: 'x', nextAction: action, alternativeActions: [{ ...other, rationale: null }] }))
      .toThrow(refused(['alternativeActions[0].rationale must be a string']))
    expect(() => parseNextStep({ decision: 'start_learning', rationale: 'x', nextAction: action, alternativeActions: 'none' }))
      .toThrow(refused(['alternativeActions must be an array of objects']))
  })

  it('names the field that is wrong, so the model can correct it in one retry', () => {
    const misplaced = { decision: 'start_learning', rationale: 'x', nextAction: { ...action, rationale: '放错了位置' } }
    expect(validateArgs(NEXT_STEP_PARAMETERS, misplaced)).toEqual(['"nextAction.rationale" is not a declared property (additionalProperties: false)'])
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'pause', rationale: 'x', confidence: null, nextAction: null })).toEqual(['"nextAction" must be an object'])
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'pause', rationale: 'x', confidence: 'high' })).toEqual(['"confidence" must match exactly one oneOf branch (matched 0)'])
  })

  it('requires the rationale and a numeric confidence when the model gives one', () => {
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'pause', confidence: 0.5 })).toEqual(['missing required property "rationale"'])
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'pause', rationale: 'x', confidence: 0.5 })).toEqual([])
  })
})

describe('the tool parsers', () => {
  const evidence = { concept: '变量', evidenceType: 'recall', content: '用户原话', outcome: 'pass', criteria: [0] }
  const next = (patch: Record<string, unknown>) => ({
    decision: 'pause', rationale: '先停一停', nextAction: { ...action, description: '读一节', ...patch },
  })
  const proposal = { knowledgeGap: '函数', whyRequired: '例子都用到', minimumScope: '会定义', exitCondition: '独立写出一个', returnPoint: '回到第 1 步' }

  it('read the goal proposal, naming a field the model got wrong', () => {
    expect(parseGoalProposal({ kind: 'revise', title: '学会脚本', description: 'd', understanding: 'u', changeReason: null })).toEqual({
      kind: 'revise', title: '学会脚本', description: 'd', understanding: 'u', baseline: '', expectations: '', timeConstraint: '', changeReason: '',
      scope: [], limits: [],
    })
    // The points of the scope and of the limits are shown as they arrive, so their surrounding whitespace is not kept.
    expect(parseGoalProposal({ ...GOAL, scope: [' 读写表格 '] })).toMatchObject({ scope: ['读写表格'] })
    expect(() => parseGoalProposal({ ...GOAL, limits: 3 })).toThrow(refused(['limits must be an array of strings']))
    expect(() => parseGoalProposal({ ...GOAL, scope: [7] })).toThrow(refused(['scope[0] must be a string']))
    expect(() => parseGoalProposal({ kind: 'create', title: 7, description: 'd', understanding: 'u' })).toThrow(refused(['title must be a string']))
    expect(() => parseGoalProposal({ kind: 'create', title: 't', description: 'd', understanding: 'u', baseline: 3 })).toThrow(refused(['baseline must be a string']))
    expect(() => parseGoalProposal({ kind: 'adjust', title: 't', description: 'd', understanding: 'u' })).toThrow(refused(['kind must be one of create, revise']))
    expect(() => parseGoalProposal(['create'])).toThrow(refused(['arguments must be an object']))
    expect(() => parseGoalProposal('create')).toThrow(refused(['arguments must be an object']))
    expect(() => parseGapFlag({ gap: 'g', whyItBlocks: 'w', minimumNeeded: 1 })).toThrow(refused(['minimumNeeded must be a string']))
    expect(parseGoalChange({ title: 't', description: 'd', reason: 'r' })).toEqual({ title: 't', description: 'd', reason: 'r', reuseAnalysis: '' })
  })

  it('read lists of criteria and related knowledge, or say what is wrong with them', () => {
    expect(parseEvidence({ ...evidence, criteria: undefined })).toMatchObject({ criteria: [] })
    expect(() => parseEvidence({ ...evidence, criteria: 'all' })).toThrow(refused(['criteria must be an array of integers']))
    expect(() => parseEvidence({ ...evidence, criteria: [0, '一'] })).toThrow(refused(['criteria[1] must be an integer']))
    expect(() => parseEvidence({ ...evidence, evidenceType: 'guess' })).toThrow(refused(['evidenceType must be one of recall, explanation, exercise, code, summary']))
    expect(() => parseEvidence({ ...evidence, outcome: 'maybe' })).toThrow(refused(['outcome must be one of pass, fail']))
    expect(parseNextStep(next({ relatedKnowledge: null, successCriteria: undefined }))).toMatchObject({
      nextAction: { successCriteria: [], relatedKnowledge: [], tasks: action.tasks },
    })
    expect(() => parseNextStep(next({ relatedKnowledge: '变量' }))).toThrow(refused(['nextAction.relatedKnowledge must be an array of strings']))
    expect(() => parseNextStep(next({ relatedKnowledge: [1] }))).toThrow(refused(['nextAction.relatedKnowledge[0] must be a string']))
    expect(() => parseNextStep(next({ estimatedMinutes: 1.5 }))).toThrow(refused(['nextAction.estimatedMinutes must be an integer']))
    expect(() => parseNextStep({ decision: 'wait', rationale: 'x' })).toThrow(refused(['decision must be one of start_learning, practice, read, build, review, clarify_goal, start_branch, resume_mainline, pause']))
  })

  it('read knowledge updates and a branch proposal, or say what is wrong with them', () => {
    expect(parseNextStep({ decision: 'pause', rationale: 'x', knowledgeUpdates: [{ concept: '变量', mastery: 'introduced' }] })).toMatchObject({
      knowledgeUpdates: [{ concept: '变量', description: '', mastery: 'introduced' }],
    })
    expect(() => parseNextStep({ decision: 'pause', rationale: 'x', knowledgeUpdates: 'none' })).toThrow(refused(['knowledgeUpdates must be an array of objects']))
    expect(() => parseNextStep({ decision: 'pause', rationale: 'x', knowledgeUpdates: ['x'] })).toThrow(refused(['knowledgeUpdates[0] must be an object']))
    expect(() => parseNextStep({ decision: 'pause', rationale: 'x', knowledgeUpdates: [{ concept: 'c', mastery: 'perfect' }] })).toThrow(
      refused(['knowledgeUpdates[0].mastery must be one of unknown, introduced, developing, demonstrated, needs_review']),
    )
    // The schema the model fills in offers no demonstrated to pick: it is granted by evidence alone.
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'pause', rationale: 'x', knowledgeUpdates: [{ concept: 'c', mastery: 'demonstrated' }] }))
      .toEqual(['"knowledgeUpdates[0].mastery" must be one of ["unknown","introduced","developing","needs_review"]'])
    expect(parseNextStep({ decision: 'start_branch', rationale: 'x', branchProposal: proposal })).toMatchObject({ branchProposal: { successCriteria: [], ...proposal } })
    // Evidence of a step counts toward a branch minimum only through a criterion that carries it: the field says so.
    expect(NEXT_STEP_PARAMETERS.branchProposal.properties.successCriteria.description).toContain(
      '支线里每定一步，三种步子的 successCriteria 都逐字照抄这些要求，可以再各加一条自己的',
    )
    // The field a step's criteria are written into says the same where it is read.
    expect(NEXT_STEP_PARAMETERS.nextAction.properties.successCriteria.description).toContain('在补课支线里，这里逐字照抄支线的最低要求')
    // A real session's decision opened a branch without its minimum criteria: the field is one the model must give.
    expect(validateArgs(NEXT_STEP_PARAMETERS, { decision: 'start_branch', rationale: 'x', branchProposal: proposal }).join('\n'))
      .toContain('"branchProposal.successCriteria"')
    expect(() => parseNextStep({ decision: 'start_branch', rationale: 'x', branchProposal: { ...proposal, successCriteria: 3 } })).toThrow(
      refused(['branchProposal.successCriteria must be an array of strings']),
    )
    expect(() => parseNextStep({ decision: 'start_branch', rationale: 'x', branchProposal: { ...proposal, exitCondition: [] } })).toThrow(
      refused(['branchProposal.exitCondition must be a string']),
    )
  })

  it('read verdicts one by one', () => {
    expect(() => parseVerification({ userAnswer: 'a', verdicts: 'none' })).toThrow(refused(['verdicts must be an array of objects']))
    expect(() => parseVerification({ userAnswer: 'a', verdicts: [7] })).toThrow(refused(['verdicts[0] must be an object']))
    expect(() => parseVerification({ userAnswer: 'a', verdicts: [{ index: 'zero', concept: 'c', passed: true }] })).toThrow(refused(['verdicts[0].index must be an integer']))
    expect(() => parseVerification({ userAnswer: 'a', verdicts: [{ index: 0, concept: 'c', passed: 'yes' }] })).toThrow(refused(['verdicts[0].passed must be a boolean']))
  })
})
