/** The learning service over real conversations: the path a learner takes from a blank installation through steps. */
import type { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import type { GoalProposalSubmission } from '../src/types.ts'
import type { Harness } from './harness.ts'
import { callsTool, learnerSays, says, startLearning, wire } from './harness.ts'
import { CRITERIA, GOAL, confirmGoal, proposeGoal, requestsOf, settleDecision, signal, step, toFirstStep, tutorCalls } from './scenarios.ts'

/** The tools the model was offered in a conversation, as its first request shows them. */
function toolsOffered(h: Harness, sessionId: SessionId): string[] {
  const request = h.model.requests.find(item => item.sessionId === sessionId)
  return (request?.tools ?? []).map(tool => tool.name)
}

/** The title logged on a learning conversation. */
function titleOf(h: Harness, sessionId: SessionId): string | undefined {
  return h.agent(sessionId)?.session.snapshotEvents().findLast(event => event.type === 'session/title')?.data.title
}

describe('the learning service', () => {
  it('opens a blank installation on the Today page, ready to learn when the route lists its model', async () => {
    const h = await startLearning()
    try {
      expect(h.service.read()).toMatchObject({
        state: 'onboarding', modelConfigured: true, goal: null, goalDialogue: null, recommendedAction: null, currentAction: null,
        decision: { phase: 'idle' }, path: [], knowledge: [], recentActions: [], evidence: [], gapFlags: [], goalEvents: [],
        lastCompleted: null, goalProposal: null, pauseProposal: false, verification: null, branchStack: [],
      })
    } finally {
      await h.close()
    }
  })

  it('sends the requests the page itself makes as words of the product: the model reads a turn, and the page tells them from the learner', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const session = action.sessionId
      if (session === null) throw new Error('the step has no conversation')
      h.agent(session)?.followup(learnerSays('我懂了。'))
      await h.idle()
      await h.service.requestComplete(signal())
      await h.idle()
      const heard: [string, string][] = []
      for (const event of h.agent(session)?.session.snapshotEvents() ?? []) {
        if (event.type !== 'user/message') continue
        const text = event.data.content.map(part => part.type === 'text' ? part.text : '').join('')
        if (['开始这一步。', '我懂了。', '我觉得这一步做到了。'].includes(text)) heard.push([text, event.data.source.kind])
      }
      // The request that starts a step and the one that asks to complete it come from the page; what the learner typed does not.
      expect(heard).toEqual([['开始这一步。', 'nstep-learning'], ['我懂了。', 'user'], ['我觉得这一步做到了。', 'nstep-learning']])
    } finally {
      await h.close()
    }
  })

  it('says the model is not configured while the route in use lists no model under the selection', async () => {
    const unlisted = await startLearning({ catalog: ['another-model'] })
    try {
      expect(unlisted.service.read()).toMatchObject({ state: 'onboarding', modelConfigured: false })
    } finally {
      await unlisted.close()
    }
    for (const selection of [{ model: '' }, { provider: '  ' }]) {
      const blank = await startLearning({ selection })
      try {
        expect(blank.service.read().modelConfigured).toBe(false)
      } finally {
        await blank.close()
      }
    }
  })

  it('carries a learner from a blank installation to a step in progress', async () => {
    const h = await startLearning({ titles: true })
    try {
      h.model.replies.goal.push(
        () => says('你现在的基础是什么？'),
        () => callsTool('submit_goal_proposal', GOAL),
        () => says('我提交了对目标的理解，请确认。'),
      )
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表', { relatedKnowledge: ['DataFrame'] }))))
      const dialogue = await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
      await h.idle()
      expect(h.service.read()).toMatchObject({ state: 'exploring_goal', goalDialogue: { sessionId: dialogue, kind: 'create' } })
      expect(h.service.read().goal).toBeNull()
      // The learner answers the question in the same conversation.
      const again = await h.service.sayToGoal('每周五个小时。', signal())
      await h.until(() => h.service.read().goalProposal !== null)
      await h.idle()
      expect(again).toBe(dialogue)
      expect(h.service.read()).toMatchObject({ state: 'exploring_goal', goal: { status: 'exploring', version: 0 }, goalProposal: { kind: 'create', title: GOAL.title, scope: GOAL.scope, limits: GOAL.limits } })
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      const waiting = h.service.read()
      expect(waiting).toMatchObject({
        state: 'waiting_for_action', goal: { status: 'active', version: 1 }, goalDialogue: null, goalProposal: null,
        profile: { baseline: GOAL.baseline, expectations: GOAL.expectations, timeConstraint: GOAL.timeConstraint },
        recommendedAction: { title: '读懂一张表', status: 'recommended', toolTier: 'none', sessionId: null },
        path: [{ title: '读懂一张表', status: 'recommended', depth: 0 }],
        knowledge: [{ concept: 'DataFrame', mastery: 'unknown' }],
        goalEvents: [{ kind: 'create', status: 'confirmed' }],
      })
      expect(waiting.decision).toEqual({ phase: 'idle' })
      const conversation = await h.service.startAction(signal())
      await h.idle()
      const started = h.service.read()
      expect(started).toMatchObject({
        state: 'action_in_progress',
        currentAction: { title: '读懂一张表', status: 'in_progress', sessionId: conversation },
        recommendedAction: null,
      })
      // Every conversation the product opens takes the title the service pins on it.
      expect(titleOf(h, conversation)).toBe('读懂一张表')
      expect(titleOf(h, dialogue)).toBe(GOAL.title)
    } finally {
      await h.close()
    }
  })

  it('completes a step at once when passing evidence covers every criterion, then decides the next one', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      for (const [index, criterion] of CRITERIA.entries()) {
        await tutorCalls(h, sessionId, 'record_evidence', {
          concept: 'DataFrame', evidenceType: 'recall', content: `我对${criterion}的回答`, outcome: 'pass', criteria: [index],
        })
      }
      const covered = h.service.read()
      expect(covered.evidence).toHaveLength(2)
      expect(covered.knowledge).toMatchObject([{ concept: 'DataFrame', mastery: 'developing' }])
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '读进一个真实文件', { toolTier: 'code' }))))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      const after = h.service.read()
      expect(after).toMatchObject({
        state: 'waiting_for_action',
        currentAction: null,
        recommendedAction: { title: '读进一个真实文件', status: 'recommended', toolTier: 'code' },
        lastCompleted: { actionId: action.id, title: action.title },
        decision: { phase: 'idle' },
      })
      // Completing the step granted what its passing evidence demonstrated.
      expect(after.knowledge).toMatchObject([{ concept: 'DataFrame', mastery: 'demonstrated' }])
      expect(after.path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'completed'], ['读进一个真实文件', 'recommended']])
      expect(after.recentActions.map(item => item.title)).toEqual(['读懂一张表'])
      expect(after.goalEvents.map(event => [event.kind, event.status])).toEqual([['create', 'confirmed']])
    } finally {
      await h.close()
    }
  })

  it('refuses what there is nothing to act on', async () => {
    const h = await startLearning()
    try {
      const noGoal = { code: 'learning/no-goal' }
      await expect(h.service.sayToGoal('   ', signal())).rejects.toMatchObject({ code: 'learning/blank-input' })
      await expect(h.service.confirmGoal(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.startAction(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.adjustAction('太难了', signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.requestComplete(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.returnToMainline(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.pauseGoal(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.resumeGoal(signal())).rejects.toMatchObject({ code: 'learning/not-paused' })
      await expect(h.service.completeGoal(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.retryDecision(signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.acceptGap('missing' as never, signal())).rejects.toMatchObject(noGoal)
      await expect(h.service.dismissGap('missing' as never, signal())).rejects.toMatchObject({ code: 'learning/no-gap' })
      // A goal whose understanding was declined has nothing proposed to confirm and no action to take.
      await proposeGoal(h)
      h.model.replies.goal.push(() => says('好。'))
      await h.service.declineGoal('再具体一点', signal())
      await h.idle()
      await expect(h.service.confirmGoal(signal())).rejects.toMatchObject({ code: 'learning/no-proposal' })
      await expect(h.service.declineGoal('再具体一点', signal())).rejects.toMatchObject({ code: 'learning/no-proposal' })
      await expect(h.service.startAction(signal())).rejects.toMatchObject({ code: 'learning/no-action' })
      await expect(h.service.adjustAction('太难了', signal())).rejects.toMatchObject({ code: 'learning/no-action' })
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'unavailable', error: 'There is no action in progress.' })
      await expect(h.service.returnToMainline(signal())).rejects.toMatchObject({ code: 'learning/no-branch' })
    } finally {
      await h.close()
    }
  })

  it('keeps the goal dialogue going when the learner declines the understanding', async () => {
    const h = await startLearning()
    try {
      const dialogue = await proposeGoal(h, { ...GOAL, title: '学会写脚本' })
      const before = requestsOf(h, dialogue).length
      // Without a note nothing is sent into the conversation; the proposal is simply declined.
      await h.service.declineGoal('   ', signal())
      await h.idle()
      expect(requestsOf(h, dialogue)).toHaveLength(before)
      expect(h.service.read()).toMatchObject({ goalProposal: null, goal: { status: 'exploring', version: 0 } })
      expect(h.service.read().goalEvents?.map(event => event.status)).toEqual(['rejected'])
      // With the learner's words the dialogue continues and the agent submits a corrected understanding.
      h.model.replies.goal.push(() => callsTool('submit_goal_proposal', GOAL), () => says('我改好了，请再确认。'))
      await h.service.sayToGoal('学会写处理记录的脚本。', signal())
      await h.until(() => h.service.read().goalProposal !== null)
      await h.idle()
      h.model.replies.goal.push(() => says('好，只处理记录。'))
      await h.service.declineGoal('只处理记录。', signal())
      await h.idle()
      expect(h.service.read().goalProposal).toBeNull()
      expect(JSON.stringify(requestsOf(h, dialogue).at(-1)?.messages.at(-1))).toContain('只处理记录。')
    } finally {
      await h.close()
    }
  })

  it('makes the goal dialogue revise an existing goal, refusing a proposal that creates a new one', async () => {
    const h = await startLearning({ titles: true })
    try {
      const action = await toFirstStep(h)
      await tutorCalls(h, action.sessionId!, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '我说对了要点', outcome: 'pass', criteria: [0],
      })
      h.model.replies.goal.push(
        () => callsTool('submit_goal_proposal', GOAL),
        () => callsTool('submit_goal_proposal', { ...GOAL, kind: 'revise', title: '学会写处理记录的脚本', changeReason: '范围缩小到记录处理' }),
        () => says('我按你说的调整了目标，请确认。'),
      )
      const dialogue = await h.service.sayToGoal('只想处理记录。', signal())
      await h.until(() => h.service.read().goalProposal?.kind === 'revise')
      await h.idle()
      expect(dialogue).not.toBe(action.sessionId)
      expect(titleOf(h, dialogue)).toBe('调整目标')
      expect(h.service.read()).toMatchObject({
        state: 'revising_goal',
        goalDialogue: { sessionId: dialogue, kind: 'revise' },
        goalProposal: { kind: 'revise', title: '学会写处理记录的脚本', changeReason: '范围缩小到记录处理' },
      })
      // The revision note told the agent what exists; the first submission was refused as an error the model could correct.
      const requests = requestsOf(h, dialogue)
      expect(requests).toHaveLength(3)
      const first = JSON.stringify(requests[0]?.messages)
      expect(first).toContain('【修订目标】')
      expect(first).toContain(`「${action.title}」（in_progress）`)
      expect(first).toContain('DataFrame（developing）')
      expect(JSON.stringify(requests[1]?.messages.at(-1))).toContain('a goal already exists')
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '列出记录的列'))))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      // The step in progress was decided for the goal as it was: it gives way, and the decision for the revised
      // goal runs at once instead of waiting for the step to end.
      const revised = h.service.read()
      expect(revised).toMatchObject({
        state: 'waiting_for_action', goal: { status: 'active', version: 2, title: '学会写处理记录的脚本' },
        goalProposal: null, goalDialogue: null, decision: { phase: 'idle' }, recommendedAction: { title: '列出记录的列' },
      })
      expect(revised.path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'replaced'], ['列出记录的列', 'recommended']])
      // The decision read that the step gave way unfinished, and the end of the step's conversation.
      const decideRequests = h.model.requests.filter(item => (item.tools ?? []).some(tool => tool.name === 'submit_next_step'))
      expect(decideRequests).toHaveLength(2)
      const decided = JSON.stringify(decideRequests.at(-1)?.messages)
      expect(decided).toContain('触发原因：goal_revised')
      expect(decided).toContain('修订前正在进行的「读懂一张表」没有完成，就此收掉。')
      expect(decided).toContain('user: 我来说说我的理解。')
    } finally {
      await h.close()
    }
  })

  it('lets the learner trade the recommended step for another one', async () => {
    const h = await startLearning()
    try {
      await proposeGoal(h)
      await confirmGoal(h)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('read', '读一章入门书'))))
      await h.service.adjustAction('太难了', signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        recommendedAction: { title: '读一章入门书' }, decision: { phase: 'idle' },
        path: [{ title: '读懂一张表', status: 'replaced' }, { title: '读一章入门书', status: 'recommended' }],
      })
      // The reason the learner typed is what the decision reads; a blank one is said to be blank.
      const reasons = h.model.requests.filter(item => (item.tools ?? []).some(tool => tool.name === 'submit_next_step'))
      expect(JSON.stringify(reasons.at(-1)?.messages)).toContain('用户拒绝了「读懂一张表」。原因：太难了')
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('read', '读两章入门书'))))
      await h.service.adjustAction('   ', signal())
      await settleDecision(h)
      expect(h.service.read().recommendedAction?.title).toBe('读两章入门书')
    } finally {
      await h.close()
    }
  })

  it('lets the learner start the waiting step at one of its other sizes', async () => {
    const h = await startLearning({ titles: true })
    try {
      await proposeGoal(h)
      await confirmGoal(h, step('start_learning', '读懂一张表', { relatedKnowledge: ['DataFrame', '表格'] }))
      const waiting = h.service.read().recommendedAction
      if (waiting === null) throw new Error('no step waits for the learner')
      // The step waits in three sizes: the one the decision recommended, and two more beside it.
      expect(waiting).toMatchObject({
        id: waiting.id, sequence: 1, title: '读懂一张表', summary: '先读懂一张表。', size: 'standard', difficulty: 'moderate', estimatedMinutes: 30,
        alternatives: [
          { title: '读懂一张表（小步）', size: 'small', estimatedMinutes: 15, rationale: '想先走一小步的时候选它。' },
          { title: '读懂一张表（整段）', size: 'large', estimatedMinutes: 60, rationale: '想一次走远一点的时候选它。' },
        ],
      })
      // The decision's knowledge updates and the recommended size's concepts are the goal's knowledge while the step waits.
      expect(h.service.read().knowledge.map(item => item.concept)).toEqual(['DataFrame', '表格'])
      h.model.replies.teach.push(() => says('我们先看一行。'))
      const session = await h.service.chooseStep('small', signal())
      await h.idle()
      // The step keeps its id and its number, takes the size's content, and comes without other sizes.
      expect(h.service.read()).toMatchObject({
        state: 'action_in_progress', recommendedAction: null,
        currentAction: {
          id: waiting.id, sequence: 1, title: '读懂一张表（小步）', summary: '换一种步子：读懂一张表。', estimatedMinutes: 15, size: 'small',
          status: 'in_progress', sessionId: session, alternatives: [],
        },
        path: [{ actionId: waiting.id, sequence: 1, title: '读懂一张表（小步）', status: 'in_progress' }],
      })
      expect(titleOf(h, session)).toBe('读懂一张表（小步）')
      // The tutoring conversation is told the size it tutors.
      expect(JSON.stringify(requestsOf(h, session)[0]?.messages)).toContain('步子：小步——只推进一个最小的点，带着做，做完就停。')
      // Once started, the step comes in no other size.
      await expect(h.service.chooseStep('large', signal())).rejects.toMatchObject({ code: 'learning/no-offer' })
    } finally {
      await h.close()
    }
  })

  it('keeps a started step to the size it was started at', async () => {
    const h = await startLearning()
    try {
      await proposeGoal(h)
      await confirmGoal(h, step('start_learning', '读懂一张表'))
      // While it waits, the step comes in three sizes.
      expect(h.service.read().recommendedAction?.alternatives).toHaveLength(2)
      h.model.replies.teach.push(() => says('我们先看一行。'))
      await h.service.startAction(signal())
      await h.idle()
      // Started, it comes in the size it was started at: put back after a branch, it resumes this conversation.
      expect(h.service.read().currentAction).toMatchObject({ size: 'standard', alternatives: [] })
      await expect(h.service.chooseStep('small', signal())).rejects.toMatchObject({ code: 'learning/no-offer' })
    } finally {
      await h.close()
    }
  })

  it('leaves a step waiting in all its sizes when its conversation cannot open', async () => {
    const h = await startLearning({ titles: true })
    try {
      await proposeGoal(h)
      await confirmGoal(h, step('start_learning', '读懂一张表'))
      const waiting = h.service.read().recommendedAction
      if (waiting === null) throw new Error('no step waits for the learner')
      h.presets.broken.add('nstep-learn')
      await expect(h.service.chooseStep('small', signal())).rejects.toThrow('failed to load')
      // Nothing started: the step is itself again, in all three sizes, and the page was told.
      expect(h.service.read().recommendedAction).toMatchObject({
        id: waiting.id, title: '读懂一张表', size: 'standard', alternatives: [{ size: 'small' }, { size: 'large' }],
      })
      expect(h.service.read().state).toBe('waiting_for_action')
      h.model.replies.teach.push(() => says('我们先看一行。'))
      await h.service.chooseStep('small', signal())
      await h.idle()
      expect(h.service.read().currentAction).toMatchObject({ id: waiting.id, size: 'small', alternatives: [], status: 'in_progress' })
    } finally {
      await h.close()
    }
  })

  it('starts no step of a paused goal', async () => {
    const h = await startLearning()
    try {
      await proposeGoal(h)
      await confirmGoal(h, step('start_learning', '读懂一张表'))
      await h.service.pauseGoal(signal())
      expect(h.service.read().state).toBe('paused')
      await expect(h.service.startAction(signal())).rejects.toMatchObject({ code: 'learning/paused' })
      await expect(h.service.chooseStep('small', signal())).rejects.toMatchObject({ code: 'learning/paused' })
      expect(h.service.read().recommendedAction).not.toBeNull()
    } finally {
      await h.close()
    }
  })

  it('refuses a size that no waiting step comes in', async () => {
    const h = await startLearning()
    try {
      await expect(h.service.chooseStep('small', signal())).rejects.toMatchObject({ code: 'learning/no-goal' })
      // A goal whose understanding waits for the learner has no step yet.
      await proposeGoal(h)
      await expect(h.service.chooseStep('small', signal())).rejects.toMatchObject({ code: 'learning/no-offer' })
      await confirmGoal(h)
      // The recommended size is the step itself: it is started, not chosen.
      await expect(h.service.chooseStep('standard', signal())).rejects.toMatchObject({ code: 'learning/no-offer' })
      expect(h.service.read().recommendedAction).not.toBeNull()
    } finally {
      await h.close()
    }
  })

  it('shows the scope and the limits of the goal understanding that waits, and refuses one written too long for the page', async () => {
    const h = await startLearning()
    try {
      const dialogue = await proposeGoal(h)
      expect(h.service.read().goalProposal).toMatchObject({ title: GOAL.title, scope: GOAL.scope, limits: GOAL.limits })
      // Each field is refused by name, so the dialogue can shorten it and submit again.
      const refusals: readonly (readonly [Partial<GoalProposalSubmission>, string])[] = [
        [{ title: '标'.repeat(51) }, 'title is longer than 50 characters'],
        [{ understanding: '解'.repeat(301) }, 'understanding is longer than 300 characters'],
        [{ baseline: '基'.repeat(121) }, 'baseline is longer than 120 characters'],
        [{ expectations: '望'.repeat(121) }, 'expectations is longer than 120 characters'],
        [{ timeConstraint: '时'.repeat(121) }, 'timeConstraint is longer than 120 characters'],
        [{ scope: Array.from({ length: 9 }, () => '一块') }, 'scope needs at most 8 entries'],
        [{ scope: ['读写表格', ' '] }, 'scope[1] must not be blank'],
        [{ limits: ['不'.repeat(51)] }, 'limits[0] is longer than 50 characters'],
      ]
      for (const [patch, violation] of refusals) {
        expect(() => { h.service.submitGoalProposal(dialogue, { ...GOAL, ...patch }) })
          .toThrow(expect.objectContaining({ name: 'ToolArgsError', violations: [violation] }))
      }
      // Nothing of a refused proposal replaced the one that waits.
      expect(h.service.read().goalProposal).toMatchObject({ title: GOAL.title, scope: GOAL.scope, limits: GOAL.limits })
    } finally {
      await h.close()
    }
  })

  it('declines a proposed goal change with a note that continues the tutoring conversation', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'propose_goal_change', {
        title: '学会写处理记录的脚本', description: '只处理记录。', reason: '用户说范围太大。', reuseAnalysis: '读表那一步还能用。',
      })
      expect(h.service.read()).toMatchObject({
        state: 'revising_goal', goalProposal: { kind: 'revise', title: '学会写处理记录的脚本' },
        goalEvents: [{ kind: 'revise', status: 'proposed', changeReason: '用户说范围太大。（已有成果：读表那一步还能用。）' }, { kind: 'create', status: 'confirmed' }],
      })
      h.model.replies.teach.push(() => says('好，不改目标了。'))
      await h.service.declineGoal('先不改目标。', signal())
      await h.idle()
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', goalProposal: null, goal: { version: 1 } })
      expect(JSON.stringify(requestsOf(h, sessionId).at(-1)?.messages.at(-1))).toContain('先不改目标。')
    } finally {
      await h.close()
    }
  })

  it('gives a step that runs code its snippet tool, and reopens a step in progress in its own conversation', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h, { toolTier: 'code' })
      const sessionId = action.sessionId!
      expect(toolsOffered(h, sessionId)).toEqual(['flag_gap', 'propose_goal_change', 'record_evidence', 'run_snippet', 'show_card'])
      // A step in progress is reopened in the conversation that already carries it, without a new turn.
      await expect(h.service.startAction(signal())).resolves.toBe(sessionId)
      const before = h.model.requests.length
      await h.service.startAction(signal())
      await h.idle()
      expect(h.model.requests).toHaveLength(before)
    } finally {
      await h.close()
    }
    const plain = await startLearning()
    try {
      const action = await toFirstStep(plain)
      expect(toolsOffered(plain, action.sessionId!)).toEqual(['flag_gap', 'propose_goal_change', 'record_evidence', 'show_card'])
    } finally {
      await plain.close()
    }
    // A step with a full exercise gets the shell and file tools of its preset as well.
    const full = await startLearning()
    try {
      const action = await toFirstStep(full, { toolTier: 'full' })
      expect(toolsOffered(full, action.sessionId!)).toEqual(['echo', 'flag_gap', 'propose_goal_change', 'record_evidence', 'show_card'])
    } finally {
      await full.close()
    }
  })
})
