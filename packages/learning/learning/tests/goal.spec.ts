/**
 * The goal over time: pausing and resuming, completing and archiving, the pause a decision proposes,
 * and revisions from the goal dialogue or proposed by the tutoring.
 */
import { describe, expect, it } from 'vitest'
import type { NextStepSubmission } from '../src/types.ts'
import { callsTool, says, startLearning, wire } from './harness.ts'
import { decideRequests, finishStep, GOAL, proposeGoal, settleDecision, signal, step, toFirstStep, tutorCalls } from './scenarios.ts'

/** The decision that asks the learner to pause the goal. */
const PAUSE: NextStepSubmission = {
  decision: 'pause', rationale: '用户这一周很忙，建议先停一停。', confidence: 0.6, nextAction: null, alternativeActions: [], branchProposal: null,
  sessionSummary: '', knowledgeUpdates: [],
}

/** A practice step, as every script here goes on with. */
const PRACTICE = step('practice', '练一道题')

describe('the goal over time', () => {
  it('pauses the goal and resumes it, deciding the next step when nothing is waiting', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await h.service.pauseGoal(signal())
      expect(h.service.read()).toMatchObject({
        state: 'paused', goal: { status: 'paused' }, currentAction: { id: action.id, status: 'in_progress' },
      })
      expect(h.service.read().goalEvents[0]).toMatchObject({ kind: 'pause', status: 'confirmed' })
      // Resuming takes the learner back to the step; nothing new is decided.
      await h.service.resumeGoal(signal())
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', goal: { status: 'active' } })
      expect(h.service.read().goalEvents.map(event => [event.kind, event.status])).toEqual([['resume', 'confirmed'], ['pause', 'confirmed'], ['create', 'confirmed']])
      expect(decideRequests(h)).toHaveLength(1)
      // The step finishes and the decision that follows submits nothing, so nothing waits for the learner.
      await finishStep(h, action.sessionId!)
      expect(h.service.read()).toMatchObject({ state: 'blocked', currentAction: null, recommendedAction: null })
      // Pausing puts the failed decision out of the way; resuming then asks for a next step.
      await h.service.pauseGoal(signal())
      expect(h.service.read()).toMatchObject({ state: 'paused', decision: { phase: 'idle' } })
      const before = decideRequests(h).length
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.resumeGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', recommendedAction: { title: '练一道题' } })
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('用户恢复了暂停的目标')
      expect(decideRequests(h)).toHaveLength(before + 1)
    } finally {
      await h.close()
    }
  })

  it('marks the goal completed, and archives it when the next goal starts', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await h.service.completeGoal(signal())
      expect(h.service.read()).toMatchObject({
        state: 'goal_completed', goal: { status: 'completed' }, currentAction: null, recommendedAction: null, decision: { phase: 'idle' },
      })
      // The records stay for the Goal page, with the unfinished step marked replaced.
      expect(h.service.exportData().actions.map(item => [item.id, item.title, item.status])).toEqual([[action.id, '读懂一张表', 'replaced']])
      expect(h.service.read().goalEvents.map(event => [event.kind, event.status])).toEqual([['complete', 'confirmed'], ['create', 'confirmed']])
      await expect(h.service.completeGoal(signal())).rejects.toMatchObject({ code: 'learning/no-goal' })
      await expect(h.service.startAction(signal())).rejects.toMatchObject({ code: 'learning/no-goal' })
      // Saying what to learn next archives the completed goal and opens a new dialogue.
      h.model.replies.goal.push(() => callsTool('submit_goal_proposal', { ...GOAL, title: '学会画图' }), () => says('请确认。'))
      await h.service.sayToGoal('我想学会画图。', signal())
      await h.until(() => h.service.read().goalProposal !== null)
      await h.idle()
      // The finished goal is history; the newest comes first.
      expect(h.service.exportData().goals.map(goal => [goal.title, goal.status])).toEqual([['学会画图', 'exploring'], ['学会写自动化脚本', 'archived']])
      expect(h.service.read().goalDialogue?.kind).toBe('create')
    } finally {
      await h.close()
    }
  })

  it('takes a pause the decision proposes once the learner agrees', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await finishStep(h, action.sessionId!, PAUSE)
      // The proposal waits for the learner; the goal stays active until they agree.
      expect(h.service.read()).toMatchObject({ pauseProposal: true, goal: { status: 'active' } })
      expect(h.service.read().goalEvents[0]).toMatchObject({ kind: 'pause', status: 'proposed' })
      await h.service.confirmGoal(signal())
      expect(h.service.read()).toMatchObject({ state: 'paused', pauseProposal: false, goal: { status: 'paused' } })
      expect(h.service.read().goalEvents.map(event => [event.kind, event.status])).toEqual([['pause', 'confirmed'], ['create', 'confirmed']])
      // Nothing waits after the resume, so the next step is decided again.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.resumeGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', goal: { status: 'active' } })
    } finally {
      await h.close()
    }
  })

  it('decides again when the learner declines a pause the decision proposed', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await finishStep(h, action.sessionId!, PAUSE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.declineGoal('先不停，我想继续学。', signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        pauseProposal: false, goal: { status: 'active' }, recommendedAction: { title: '练一道题' }, decision: { phase: 'idle' },
      })
      // The next decision was told that the pause was declined, and why.
      const request = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(request).toContain('用户不同意，说的是「先不停，我想继续学。」')
      expect(request).toContain(PAUSE.rationale)
      // Without a note the next decision is told only that the learner disagreed.
      const session = await h.service.startAction(signal())
      await h.idle()
      await finishStep(h, session, PAUSE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('read', '读一节'))))
      await h.service.declineGoal('   ', signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ pauseProposal: false, recommendedAction: { title: '读一节' } })
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('用户不同意，没有说明原因')
    } finally {
      await h.close()
    }
  })

  it('revises the goal from the goal dialogue, and resumes a paused one', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const dialogue = await proposeGoal(h, { ...GOAL, kind: 'revise', changeReason: '只学处理表格。' })
      // The dialogue was told what the goal is and what was done already.
      const request = JSON.stringify(h.model.requests.find(item => item.sessionId === dialogue)?.messages)
      expect(request).toContain('【修订目标】')
      expect(request).toContain('「读懂一张表」（in_progress）')
      // A revision confirmed while a step is in progress leaves the decision until the step ends.
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ goal: { version: 2, status: 'active' }, state: 'action_in_progress', currentAction: { id: action.id } })
      expect(h.service.read().goalEvents.map(event => [event.kind, event.status])).toEqual([['revise', 'confirmed'], ['create', 'confirmed']])
      // A revision of a paused goal resumes it.
      await h.service.pauseGoal(signal())
      await proposeGoal(h, { ...GOAL, kind: 'revise', changeReason: '范围再小一点。' })
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read().goal).toMatchObject({ status: 'active', version: 3 })
    } finally {
      await h.close()
    }
  })

  it('tells the goal dialogue what is missing when the learner revises before any step exists', async () => {
    const h = await startLearning()
    try {
      await proposeGoal(h)
      // The decision of the first step submits nothing, so the goal has no action yet.
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.exportData().actions).toEqual([])
      const dialogue = await proposeGoal(h, { ...GOAL, kind: 'revise', changeReason: '换个方向。' })
      const request = JSON.stringify(h.model.requests.find(item => item.sessionId === dialogue)?.messages)
      expect(request).toContain('已经做过的行动：还没有')
      expect(request).toContain('知识点：还没有记录')
    } finally {
      await h.close()
    }
  })

  it('confirms a goal change the tutoring proposed, keeping the learner’s profile', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await tutorCalls(h, action.sessionId!, 'propose_goal_change', {
        title: '学会处理表格', description: '只学读表和画图。', reason: '用户说范围太大。', reuseAnalysis: '会读 CSV',
      })
      expect(h.service.read().goalProposal).toMatchObject({
        kind: 'revise', title: '学会处理表格', changeReason: '用户说范围太大。（已有成果：会读 CSV）',
      })
      // There is no goal dialogue to title now; the step in progress stays.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        goal: { title: '学会处理表格', version: 2, status: 'active' }, state: 'action_in_progress',
      })
      expect(h.service.read().profile).toEqual({
        baseline: GOAL.baseline, expectations: GOAL.expectations, timeConstraint: GOAL.timeConstraint,
      })
    } finally {
      await h.close()
    }
  })

  it('confirms a change whose proposal a restored backup lost, leaving the profile as it is', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const backup = h.service.exportData()
      const settled = backup.goalEvents.findIndex(event => event.kind === 'create')
      backup.goalEvents[settled] = { ...backup.goalEvents[settled]!, status: 'proposed', proposal: null, confirmedAt: null }
      await h.service.restoreData(backup, signal())
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        goal: { status: 'active', version: 1 }, state: 'action_in_progress', currentAction: { id: action.id },
      })
      expect(h.service.read().profile).toEqual({
        baseline: GOAL.baseline, expectations: GOAL.expectations, timeConstraint: GOAL.timeConstraint,
      })
      expect(h.service.read().goalEvents.map(event => [event.kind, event.status])).toEqual([['create', 'confirmed']])
    } finally {
      await h.close()
    }
  })
})
