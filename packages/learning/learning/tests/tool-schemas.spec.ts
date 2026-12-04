import { describe, expect, it } from 'vitest'
import { validateArgs } from '@deepseek-ai/dsh-tools'
import { NEXT_STEP_PARAMETERS, parseNextStep } from '../src/tool-schemas.ts'

const action = {
  actionType: 'learn', title: '理解变量', description: '读一节，然后复述',
  successCriteria: ['能用自己的话说出变量是什么'], relatedKnowledge: ['变量'],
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
