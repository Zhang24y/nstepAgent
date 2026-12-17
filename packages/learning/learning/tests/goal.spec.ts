/**
 * The goal over time: pausing and resuming, completing and archiving, the pause a decision proposes,
 * and revisions from the goal dialogue or proposed by the tutoring.
 */
import { describe, expect, it } from 'vitest'
import { GOAL_CHANGE_DECLINED_NOTE } from '../src/prompts.ts'
import type { NextStepSubmission } from '../src/types.ts'
import { callsTool, held, learnerSays, says, startLearning, wire } from './harness.ts'
import {
  GAP, decideRequests, finishStep, GOAL, proposeGoal, requestsOf, settleDecision, signal, step, toFirstStep, tutorCalls,
} from './scenarios.ts'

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

  it('completes the goal when a waiting next step has no conversation yet', async () => {
    // A recommended step has no conversation until the learner starts it; completing the goal replaces it all the
    // same, and notifies only the conversations that exist.
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      // The step completes and the decision that follows recommends the next one, which has no conversation until
      // the learner starts it.
      await finishStep(h, action.sessionId!, step('practice', '练一道题'))
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', recommendedAction: { title: '练一道题', sessionId: null } })
      await h.service.completeGoal(signal())
      expect(h.service.read()).toMatchObject({ state: 'goal_completed', goal: { status: 'completed' }, recommendedAction: null })
      expect(h.service.exportData().actions.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'completed'], ['练一道题', 'replaced']])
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
      // A completed goal is still the current one: it is history once the next goal starts.
      expect(h.service.pastGoals()).toEqual([])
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
      // The Goal page reads the finished goal on its own: the goal, the path it took, its changes, and when it was completed.
      const completed = h.service.exportData().goalEvents.find(event => event.kind === 'complete')
      const history = h.service.pastGoals()
      expect(history).toHaveLength(1)
      expect(history[0]?.goal).toMatchObject({ id: action.goalId, title: '学会写自动化脚本', status: 'archived', version: 1 })
      expect(history[0]?.path).toEqual([
        { actionId: action.id, branchId: null, depth: 0, title: '读懂一张表', actionType: 'learn', status: 'replaced', sequence: 1, sessionId: action.sessionId },
      ])
      expect(history[0]?.knowledge).toEqual([])
      expect(history[0]?.goalEvents.map(event => [event.kind, event.status])).toEqual([['archive', 'confirmed'], ['complete', 'confirmed'], ['create', 'confirmed']])
      expect(history[0]?.completedAt).toBe(completed?.confirmedAt)
    } finally {
      await h.close()
    }
  })

  it('closes a gap and a pause that still waited for the learner when the goal is completed', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      // A gap the tutoring reported waits for the learner, and so does the pause the decision proposed.
      await tutorCalls(h, action.sessionId!, 'flag_gap', GAP)
      await finishStep(h, action.sessionId!, PAUSE)
      expect(h.service.read()).toMatchObject({ pauseProposal: true, gapFlags: [{ status: 'open' }] })
      await h.service.completeGoal(signal())
      // Agreeing to either on the pages of a completed goal would have nothing to act on: neither is asked.
      expect(h.service.read()).toMatchObject({ state: 'goal_completed', pauseProposal: false, gapFlags: [{ status: 'dismissed' }] })
      expect(h.service.read().goalEvents.find(event => event.kind === 'pause')).toMatchObject({ kind: 'pause', status: 'rejected' })
      await expect(h.service.acceptGap(h.service.read().gapFlags[0]!.id, signal())).rejects.toMatchObject({ code: 'learning/no-goal' })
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

  it('revises the goal from the goal dialogue: the step in progress gives way; a paused goal resumes', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const dialogue = await proposeGoal(h, { ...GOAL, kind: 'revise', changeReason: '只学处理表格。' })
      // The dialogue was told what the goal is and what was done already.
      const request = JSON.stringify(h.model.requests.find(item => item.sessionId === dialogue)?.messages)
      expect(request).toContain('【修订目标】')
      // What it was told is the goal before the change: a new subject takes its base from what the learner says of it.
      expect(request).toContain('上面这些是修订前的目标')
      expect(request).toContain(`「${action.title}」（in_progress）`)
      // Once the proposal is stored, the dialogue is told to point the learner at it and to say no more of it.
      expect(JSON.stringify(requestsOf(h, dialogue).at(-1)?.messages)).toContain('【已提交】你对目标的理解已经摆在对话末尾')
      // The step in progress was decided for the goal as it was: it is set aside as the revision is confirmed,
      // and the decision for the revised goal runs at once instead of waiting for that step to end.
      const first = decideRequests(h).length
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        goal: { version: 2, status: 'active' }, state: 'waiting_for_action', currentAction: null, recommendedAction: { title: '练一道题' },
      })
      expect(h.service.read().path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'replaced'], ['练一道题', 'recommended']])
      expect(h.service.read().goalEvents.map(event => [event.kind, event.status])).toEqual([['revise', 'confirmed'], ['create', 'confirmed']])
      const decided = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(decided).toContain('触发原因：goal_revised')
      expect(decided).toContain('修订前正在进行的「读懂一张表」没有完成，就此收掉。')
      expect(decideRequests(h)).toHaveLength(first + 1)
      // The conversation that was tutoring the set-aside step hears that the step is over, so a live agent stops asking;
      // the note rides the injected instructions and reaches the agent ahead of its next turn.
      h.model.replies.teach.push(() => says('这一步已经收起来了，下一步看页面。'))
      const tutoring = h.agent(action.sessionId!)
      if (tutoring === undefined) throw new Error('the tutoring conversation is not live')
      tutoring.followup(learnerSays('继续。'))
      await h.idle()
      expect(JSON.stringify(requestsOf(h, action.sessionId!).at(-1)?.messages)).toContain('【这一步已结束】')
      // A revision of a paused goal resumes it; with no step in progress, only the waiting step gives way.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('read', '读一节'))))
      await h.service.pauseGoal(signal())
      await proposeGoal(h, { ...GOAL, kind: 'revise', changeReason: '范围再小一点。' })
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read().goal).toMatchObject({ status: 'active', version: 3 })
      expect(h.service.read().recommendedAction?.title).toBe('读一节')
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).not.toContain('修订前正在进行的')
    } finally {
      await h.close()
    }
  })

  it('decides the next step at once when a revision is confirmed while the old step waits for a verification', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      // One standard is covered by evidence; the learner asks to complete the step and the other is being verified.
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [0],
      })
      h.model.replies.teach.push(() => says('先回答一个问题：这一步的练习怎么做？'))
      await h.service.requestComplete(signal())
      await h.idle()
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { actionId: action.id, pendingCriteria: [1] } })
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await proposeGoal(h, { ...GOAL, kind: 'revise', changeReason: '只学处理表格。' })
      await h.service.confirmGoal(signal())
      // The decision is not held behind the step: it has run to the end once everything settles.
      await h.settled()
      const state = h.service.read()
      expect(state).toMatchObject({
        goal: { version: 2, status: 'active' }, state: 'waiting_for_action', currentAction: null, verification: null,
        recommendedAction: { title: '练一道题' }, decision: { phase: 'idle' },
      })
      expect(state.path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'replaced'], ['练一道题', 'recommended']])
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('触发原因：goal_revised')
      // The verification ended with the step: the tutoring conversation is offered no tool to submit a verdict to.
      h.model.replies.teach.push(() => says('好。'))
      const agent = h.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('这一步之后我该做什么？'))
      await h.idle()
      const offered = (requestsOf(h, sessionId).at(-1)?.tools ?? []).map(tool => tool.name)
      expect(offered).toContain('record_evidence')
      expect(offered).not.toContain('submit_verification')
    } finally {
      await h.close()
    }
  })

  it('discards a gap decision that was deciding when the learner confirmed a revision, then decides for the revised goal', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'flag_gap', GAP)
      const flagId = h.service.read().gapFlags[0]!.id
      const deciding = held(() => callsTool('submit_next_step', wire(step('start_learning', '先讲一个例子'))))
      h.model.replies.decide.push(deciding.reply, () => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.acceptGap(flagId, signal())
      expect(h.service.read().decision).toEqual({ phase: 'running', trigger: 'gap_flag' })
      // The tutoring proposes a change meanwhile, and the learner confirms it without waiting for the decision.
      h.service.proposeGoalChange(sessionId, { title: '学会处理表格', description: '只学读表和画图。', reason: '用户说范围太大。', reuseAnalysis: '' })
      await h.service.confirmGoal(signal())
      deciding.release()
      await h.settled()
      // The gap decision came back with a step for a goal that was revised meanwhile: nothing of it was applied.
      const state = h.service.read()
      expect(state).toMatchObject({
        goal: { version: 2 }, state: 'waiting_for_action', currentAction: null, recommendedAction: { title: '练一道题' },
        decision: { phase: 'idle' },
      })
      expect(state.path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'replaced'], ['练一道题', 'recommended']])
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('触发原因：goal_revised')
    } finally {
      await h.close()
    }
  })

  it('tells the tutoring conversation ahead of its next turn when its proposed change is declined without a note', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'propose_goal_change', {
        title: '学会处理表格', description: '只学读表和画图。', reason: '用户说范围太大。', reuseAnalysis: '',
      })
      const heard = requestsOf(h, sessionId).length
      await h.service.declineGoal('   ', signal())
      await h.idle()
      // Nothing is sent into the conversation: the note waits for the learner's next words.
      expect(h.service.read()).toMatchObject({ goalProposal: null, goal: { version: 1 }, state: 'action_in_progress' })
      expect(requestsOf(h, sessionId)).toHaveLength(heard)
      h.model.replies.teach.push(() => says('好，照原来的目标来。'))
      const agent = h.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('继续。'))
      await h.idle()
      expect(JSON.stringify(requestsOf(h, sessionId).at(-1)?.messages)).toContain(GOAL_CHANGE_DECLINED_NOTE)
    } finally {
      await h.close()
    }
  })

  it('reports a wordless decline of the tutoring’s proposal to that tutoring even with a goal dialogue left open', async () => {
    // A dialogue the learner opened and left open is not where this proposal came from: the tutoring made it, and
    // the tutoring is who hears of the decline.
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      // The learner opens the goal dialogue mid-step and leaves it open.
      h.model.replies.goal.push(() => says('先别改，我们再想想。'))
      await h.service.sayToGoal('我想调整一下目标。', signal())
      await h.idle()
      expect(h.service.read().goalDialogue).not.toBeNull()
      await tutorCalls(h, sessionId, 'propose_goal_change', {
        title: '学会处理表格', description: '只学读表和画图。', reason: '范围太大。', reuseAnalysis: '',
      })
      const heard = requestsOf(h, sessionId).length
      await h.service.declineGoal('   ', signal())
      await h.idle()
      expect(h.service.read()).toMatchObject({ goalProposal: null, goal: { version: 1 } })
      expect(requestsOf(h, sessionId)).toHaveLength(heard)
      h.model.replies.teach.push(() => says('好，照原来的目标来。'))
      const agent = h.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('继续。'))
      await h.idle()
      expect(JSON.stringify(requestsOf(h, sessionId).at(-1)?.messages)).toContain(GOAL_CHANGE_DECLINED_NOTE)
    } finally {
      await h.close()
    }
  })

  it('tells no conversation of a declined change that no tutoring proposed: a pause, or a revision of the goal dialogue', async () => {
    // A pause is proposed by the decision while the step is in progress.
    const paused = await startLearning()
    try {
      const action = await toFirstStep(paused)
      const sessionId = action.sessionId!
      await tutorCalls(paused, sessionId, 'flag_gap', GAP)
      const flagId = paused.service.read().gapFlags[0]!.id
      paused.model.replies.decide.push(() => callsTool('submit_next_step', wire(PAUSE)))
      await paused.service.acceptGap(flagId, signal())
      await settleDecision(paused)
      expect(paused.service.read()).toMatchObject({ pauseProposal: true, currentAction: { id: action.id } })
      const heard = requestsOf(paused, sessionId).length
      await paused.service.declineGoal('   ', signal())
      await paused.idle()
      expect(requestsOf(paused, sessionId)).toHaveLength(heard)
      paused.model.replies.teach.push(() => says('好。'))
      const agent = paused.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('继续。'))
      await paused.idle()
      expect(JSON.stringify(requestsOf(paused, sessionId).at(-1)?.messages)).not.toContain('【目标】')
    } finally {
      await paused.close()
    }
    // A revision the goal dialogue proposed is declined while that dialogue is open: the dialogue is where it belongs.
    const revised = await startLearning()
    try {
      const action = await toFirstStep(revised)
      const sessionId = action.sessionId!
      const heard = requestsOf(revised, sessionId).length
      const dialogue = await proposeGoal(revised, { ...GOAL, kind: 'revise', changeReason: '只学处理表格。' })
      await revised.service.declineGoal('   ', signal())
      await revised.idle()
      // The dialogue stays open for the learner's next words; the tutoring heard nothing.
      expect(revised.service.read()).toMatchObject({ goalProposal: null, goalDialogue: { sessionId: dialogue, kind: 'revise' } })
      expect(requestsOf(revised, sessionId)).toHaveLength(heard)
    } finally {
      await revised.close()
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
      // There is no goal dialogue to title now; the step in progress gives way, and the next step is decided at once.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(PRACTICE)))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        goal: { title: '学会处理表格', version: 2, status: 'active' }, state: 'waiting_for_action', currentAction: null,
        recommendedAction: { title: '练一道题' },
      })
      expect(h.service.exportData().actions.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'replaced'], ['练一道题', 'recommended']])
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
