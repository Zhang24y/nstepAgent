import { describe, expect, it } from 'vitest'
import { DECISION_PROMPT, GOAL_PROMPT, renderDecisionInput, teachContext, teachPrompt } from '../src/prompts.ts'
import type { DecisionContext, LearningAction, LearningKnowledgeItem } from '../src/types.ts'

const action = (patch: Partial<LearningAction> = {}): LearningAction => ({
  id: 'action-1' as LearningAction['id'], goalId: 'goal-1' as LearningAction['goalId'], branchId: null, sequence: 1,
  actionType: 'learn', title: '弄懂基本循环', description: '读一节，然后复述', rationale: '', successCriteria: ['能说出三步'],
  relatedKnowledge: ['基本循环'], toolTier: 'none', status: 'in_progress', sessionId: null,
  createdAt: '2026-12-04T00:00:00.000Z', startedAt: null, completedAt: null, ...patch,
}) as LearningAction

const knowledge = (mastery: LearningKnowledgeItem['mastery']): LearningKnowledgeItem => ({
  id: 'knowledge-1' as LearningKnowledgeItem['id'], goalId: 'goal-1' as LearningKnowledgeItem['goalId'], concept: '基本循环',
  description: '', mastery, confidence: null, lastAssessedAt: null, updatedAt: '',
}) as LearningKnowledgeItem

const context = (patch: Partial<DecisionContext> = {}): DecisionContext => ({
  trigger: 'action_completed',
  triggerDetail: '',
  goal: { title: '学会编程', description: '从零开始', understanding: '能写小程序', status: 'active' },
  profile: { baseline: '没学过', expectations: '', timeConstraint: '' },
  knowledge: [],
  recentEvidence: [],
  actionHistory: [],
  branchStack: [],
  openGapFlags: [],
  dialogueTail: '',
  ...patch,
})

describe('what the prompts say to the model', () => {
  it('names a mastery state and an action kind in words the model reads, not in stored enumerations', () => {
    const text = teachContext({
      goalTitle: '学会编程', goalDescription: '从零开始', baseline: '没学过',
      action: action({ actionType: 'practice', estimatedMinutes: 20 }),
      knowledge: [knowledge('needs_review')],
      branch: null,
    })
    expect(text).toContain('这一步：弄懂基本循环（练一练，预计 20 分钟）')
    expect(text).toContain('基本循环：该复习了')
    expect(text).not.toMatch(/needs_review|practice/)
  })

  it('says how long a step takes only when the decision that made it could say', () => {
    const text = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', action: action({ estimatedMinutes: null }), knowledge: [], branch: null,
    })
    expect(text).toContain('这一步：弄懂基本循环（学一学）')
    expect(text).not.toContain('预计')
  })

  it('numbers the completion standards from zero, as the evidence tool indexes them', () => {
    const text = teachContext({
      goalTitle: '学会编程', goalDescription: '', baseline: '', action: action(), knowledge: [], branch: null,
    })
    expect(text).toContain('完成标准：\n0. 能说出三步')
  })

  it('carries a detail only when it says more than the trigger', () => {
    const repeated = renderDecisionInput(context({ trigger: 'goal_confirmed', triggerDetail: '用户刚确认了目标，这是第一步。' }))
    expect(repeated).not.toContain('本次附带的说明')
    const own = renderDecisionInput(context({ trigger: 'adjust', triggerDetail: '这部分我已经会了' }))
    expect(own).toContain('触发原因：adjust')
    expect(own).toContain('本次附带的说明：这部分我已经会了')
  })

  it('tells the decision why it runs after a branch ended or was left', () => {
    const ended = renderDecisionInput(context({ trigger: 'branch_ended' }))
    expect(ended).toContain('触发原因：branch_ended —— 补课支线达到了最低要求，已经结束，主线没有留着待续的行动。')
    expect(renderDecisionInput(context({ trigger: 'branch_abandoned' }))).toContain('用户主动放弃了当前的补课支线。')
  })

  it('ends with the dialogue it is deciding from', () => {
    const text = renderDecisionInput(context({ dialogueTail: 'user: 第二条还说不清' }))
    expect(text).toContain('学习状态（JSON）：')
    expect(text.trimEnd().endsWith('user: 第二条还说不清')).toBe(true)
  })

  it('keeps a step inside the conversation, where the learner only clicks cards and types', () => {
    const tutor = teachPrompt(action(), '学习上下文')
    // The rule outranks the step's own description, which may send the learner to a terminal or an installer.
    expect(tutor).toContain('这一条优先于下面「学习上下文」里这一步的说明')
    // Code is written and run on a code card; the agent hears of it when the learner hands it in.
    expect(tutor).toContain('需要用户写代码时，出 code 卡片')
    expect(tutor).toContain('不要让他把代码贴到对话框里，也不要替他运行')
    // A reply is a whole message of its own: nothing follows it.
    expect(tutor).toContain('后面不会再跟别的内容')
    expect(tutor).toContain('不要给「写好了」这类回应')
    expect(DECISION_PROMPT).toContain('用户在页面上只能点卡片和打字，不能在产品外面开终端、装软件、建文件')
    expect(DECISION_PROMPT).toContain('练习需要的文件和依赖由带学的智能体准备')
    expect(DECISION_PROMPT).toContain('用户写代码的练习不需要档位，代码由用户在卡片里自己运行')
    // A tier that cannot prepare what a step needs hands the learner back to the page, not to a terminal.
    expect(tutor).toContain('不要让用户离开页面去做，也不要教他在终端里一步步操作')
    // A step ends when its standards have evidence; the next step is not started in the same conversation.
    expect(tutor).toContain('不要在这段对话里接着讲下一步的内容，也不要替下一步准备环境')
  })

  it('has the goal dialogue ask at most twice, each question on a card', () => {
    expect(GOAL_PROMPT).toContain('最多问两轮')
    expect(GOAL_PROMPT).toContain('每一轮都用 show_card 问：kind 写 replies')
  })
})
