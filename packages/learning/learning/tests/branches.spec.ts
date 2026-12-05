/** Side trips: a reported knowledge gap, the branch that fills it, nesting, returning to the mainline, and abandoning a branch. */
import { describe, expect, it } from 'vitest'
import type { Harness } from './harness.ts'
import { callsTool, held, rawRecords, says, startLearning, wire } from './harness.ts'
import { BRANCH, BRANCH_EVIDENCE, GAP, MAINLINE, decideRequests, failureOf, openBranch, requestsOf, settleDecision, signal, step, toFirstStep, tutorCalls } from './scenarios.ts'

/** [title, status, depth] of every step on the path. */
const pathOf = (h: Harness): (string | number | null)[][] => h.service.read().path.map(item => [item.title, item.status, item.depth])

describe('branches', () => {
  it('branches to fill a reported gap, then returns to the step it set aside', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'flag_gap', GAP)
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', gapFlags: [{ gap: GAP.gap, status: 'open', actionId: action.id }] })
      const flagId = h.service.read().gapFlags[0]!.id
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
      await h.service.acceptGap(flagId, signal())
      await settleDecision(h)
      const branched = h.service.read()
      expect(branched).toMatchObject({
        state: 'waiting_for_action', gapFlags: [{ status: 'accepted' }],
        branchStack: [{ depth: 1, knowledgeGap: GAP.gap, status: 'in_progress', sourceActionTitle: action.title }],
      })
      expect(pathOf(h)).toEqual([['读懂一张表', 'paused', 0], ['补课：DataFrame 是什么', 'recommended', 1]])
      // The decision read the learner's acceptance and the gap.
      const request = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(request).toContain('用户同意为此补课')
      expect(request).toContain('openGapFlags')
      expect(request).toContain(GAP.minimumNeeded)
      const branchSession = await h.service.startAction(signal())
      await h.idle()
      const branch = branched.branchStack[0]!
      expect(h.service.read()).toMatchObject({
        state: 'branch_in_progress', currentAction: { title: '补课：DataFrame 是什么', branchId: branch.id },
      })
      // The tutor of the branch step was told that it works inside a branch.
      const first = requestsOf(h, branchSession)[0]
      expect(JSON.stringify(first?.messages[0])).toContain('这是在补课支线里的一步')
      expect(JSON.stringify(first?.messages[0])).toContain(`退出条件：${branch.exitCondition}`)
      // Evidence that meets the branch's minimum lets the decision close the branch.
      await tutorCalls(h, branchSession, 'record_evidence', BRANCH_EVIDENCE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(MAINLINE)))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      const returned = h.service.read()
      expect(returned).toMatchObject({
        state: 'waiting_for_action', branchStack: [], currentAction: null,
        recommendedAction: { title: '读懂一张表', status: 'recommended', sessionId, verifyFailedCount: 0 },
      })
      expect(pathOf(h)).toEqual([['读懂一张表', 'recommended', 0], ['补课：DataFrame 是什么', 'completed', 1]])
      // Starting the returned step resumes its old conversation.
      await expect(h.service.startAction(signal())).resolves.toBe(sessionId)
      await h.idle()
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', currentAction: { id: action.id, status: 'in_progress' } })
      expect(JSON.stringify(requestsOf(h, sessionId).at(-1)?.messages)).toContain('继续这一步。')
    } finally {
      await h.close()
    }
  })

  it('nests a branch inside a branch and abandons the inner one at the learner’s request', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const outer = await openBranch(h, mainline.sessionId!)
      const outerSession = outer.sessionId!
      await openBranch(h, outerSession)
      const state = h.service.read()
      expect(state.branchStack.map(branch => [branch.depth, branch.status])).toEqual([[1, 'in_progress'], [2, 'in_progress']])
      expect(state.branchStack[1]).toMatchObject({ depth: 2, parentBranchId: state.branchStack[0]!.id, sourceActionTitle: outer.title })
      expect(pathOf(h)).toEqual([
        ['读懂一张表', 'paused', 0], ['补课：DataFrame 是什么', 'paused', 1], ['补课：DataFrame 是什么', 'in_progress', 2],
      ])
      // The inner step waits for a verification when the learner decides to leave the branch.
      h.model.replies.teach.push(() => says('先回答一个问题。'))
      await h.service.requestComplete(signal())
      await h.idle()
      expect(h.service.read().state).toBe('awaiting_verification')
      // A step outside the abandoned branch is left to the code that handles recommended steps.
      const db = await rawRecords(h)
      db.prepare('UPDATE actions SET status = ? WHERE id = ?').run('recommended', mainline.id)
      db.close()
      await h.service.returnToMainline(signal())
      const left = h.service.read()
      expect(left).toMatchObject({ state: 'waiting_for_action', verification: null, branchStack: [{ depth: 1 }] })
      expect(left.branchStack[0]?.status).toBe('in_progress')
      // The outer branch's step comes back as the next step, in its old conversation.
      expect(left.recommendedAction).toMatchObject({ id: outer.id, status: 'recommended', sessionId: outerSession })
      expect(h.service.exportData().branches.map(branch => [branch.depth, branch.status])).toEqual([[1, 'in_progress'], [2, 'abandoned']])
      expect(pathOf(h)).toEqual([
        ['读懂一张表', 'replaced', 0], ['补课：DataFrame 是什么', 'recommended', 1], ['补课：DataFrame 是什么', 'replaced', 2],
      ])
      // The abandoned step no longer takes a verification.
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'unavailable', error: 'There is no action in progress.' })
    } finally {
      await h.close()
    }
  })

  it('closes an accepted gap report that the decision answered without branching', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'flag_gap', GAP)
      const flagId = h.service.read().gapFlags[0]!.id
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '先讲一个例子'))))
      await h.service.acceptGap(flagId, signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ gapFlags: [{ status: 'dismissed' }], recommendedAction: { title: '先讲一个例子' } })
      // A report the learner declined is closed too, and can no longer be accepted.
      await tutorCalls(h, sessionId, 'flag_gap', { ...GAP, gap: '不知道列和行是什么' })
      const declined = h.service.read().gapFlags.find(flag => flag.gap === '不知道列和行是什么')!
      await h.service.dismissGap(declined.id, signal())
      expect(h.service.read().gapFlags.find(flag => flag.id === declined.id)?.status).toBe('dismissed')
      await expect(h.service.acceptGap(declined.id, signal())).rejects.toMatchObject({ code: 'learning/no-gap' })
      await expect(h.service.acceptGap('missing' as never, signal())).rejects.toMatchObject({ code: 'learning/no-gap' })
      // When a later report's decision is settled, the reports the learner declined stay as they are.
      await tutorCalls(h, sessionId, 'flag_gap', { ...GAP, gap: '不知道索引是什么' })
      const third = h.service.read().gapFlags[0]!
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '再练一道题'))))
      await h.service.acceptGap(third.id, signal())
      await settleDecision(h)
      expect(h.service.read().gapFlags.map(flag => [flag.gap, flag.status])).toEqual([
        ['不知道索引是什么', 'dismissed'], ['不知道列和行是什么', 'dismissed'], [GAP.gap, 'dismissed'],
      ])
    } finally {
      await h.close()
    }
  })

  it('lets the decision correct itself when it tries to branch with nothing to branch from', async () => {
    const h = await startLearning()
    try {
      await proposeAndConfirm(h)
      expect(h.service.read().recommendedAction?.title).toBe('读懂一张表')
      const requests = decideRequests(h)
      expect(requests).toHaveLength(2)
      expect(JSON.stringify(requests[1]?.messages.at(-1))).toContain('there is no earlier action to branch from')
    } finally {
      await h.close()
    }
  })

  it('refuses a fourth nested branch until the decision gives up, and resumes from a retry', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const first = await openBranch(h, mainline.sessionId!)
      const second = await openBranch(h, first.sessionId!)
      const third = await openBranch(h, second.sessionId!)
      expect(h.service.read().branchStack.map(branch => branch.depth)).toEqual([1, 2, 3])
      // Inside the third branch one more branch is refused; three refusals end the decision.
      await tutorCalls(h, third.sessionId!, 'flag_gap', GAP)
      const flagId = h.service.read().gapFlags[0]!.id
      for (let attempt = 0; attempt < 3; attempt += 1) h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
      await h.service.acceptGap(flagId, signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        state: 'blocked', decision: { phase: 'failed', trigger: 'gap_flag' },
      })
      expect(failureOf(h)).toContain('the next step was rejected 3 times')
      expect(failureOf(h)).toContain('branches nest at most 3 deep')
      // A retry keeps the gap trigger, so it runs although the branch step is still in progress; the
      // decision this time answers the report without branching.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '再讲一个例子'))))
      await h.service.retryDecision(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        state: 'branch_in_progress', decision: { phase: 'idle' }, recommendedAction: { title: '再讲一个例子' },
        branchStack: [{ depth: 1 }, { depth: 2 }, { depth: 3 }],
      })
      // Every report the earlier branches left accepted is closed with it.
      expect(h.service.read().gapFlags.map(flag => flag.status)).toEqual(['dismissed', 'dismissed', 'dismissed', 'dismissed'])
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('触发原因：gap_flag')
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('原来的事项')
    } finally {
      await h.close()
    }
  })

  it('branches from a step that was set aside earlier when no step is in progress', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const outer = await openBranch(h, mainline.sessionId!)
      // The branch step finishes and the decision leaves the next one recommended, so no step is in progress.
      await tutorCalls(h, outer.sessionId!, 'record_evidence', BRANCH_EVIDENCE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道支线里的题'))))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      expect(h.service.read().currentAction).toBeNull()
      // A report from the conversation of the set-aside mainline step leads back to it as the branch's source.
      h.service.flagGap(mainline.sessionId!, GAP)
      const flagId = h.service.read().gapFlags[0]!.id
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
      await h.service.acceptGap(flagId, signal())
      await settleDecision(h)
      const state = h.service.read()
      expect(state.branchStack.map(branch => branch.depth)).toEqual([1, 2])
      // The step that was about to be done inside the first branch is where this one leads back to.
      const waiting = h.service.exportData().actions.find(item => item.title === '练一道支线里的题')!
      expect(h.service.exportData().branches.at(-1)).toMatchObject({
        depth: 2, sourceActionId: waiting.id, sourceActionTitle: waiting.title, returnActionId: waiting.id, status: 'in_progress',
      })
      expect(pathOf(h)).toEqual([
        ['读懂一张表', 'paused', 0], ['补课：DataFrame 是什么', 'completed', 1], ['练一道支线里的题', 'replaced', 1],
        ['补课：DataFrame 是什么', 'recommended', 2],
      ])
      // With no conversation to continue, declining a proposed goal change sends nothing.
      h.service.proposeGoalChange(outer.sessionId!, {
        title: '学会写脚本', description: '只学脚本。', reason: '用户说范围太大。', reuseAnalysis: '',
      })
      await h.service.declineGoal('先不改。', signal())
      expect(h.service.read().goalProposal).toBeNull()
      expect(requestsOf(h, outer.sessionId!)).toHaveLength(3)
    } finally {
      await h.close()
    }
  })

  it('decides again when a decision closes a branch that left nothing to continue', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const outer = await openBranch(h, mainline.sessionId!)
      // The outer branch's step finishes, and the decision recommends the next step inside the branch.
      await tutorCalls(h, outer.sessionId!, 'record_evidence', BRANCH_EVIDENCE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道支线里的题'))))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      // Before that step starts, a gap reported in the mainline's conversation opens a second branch from it.
      h.service.flagGap(mainline.sessionId!, GAP)
      const flag = h.service.read().gapFlags[0]!
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
      await h.service.acceptGap(flag.id, signal())
      await settleDecision(h)
      const inner = await h.service.startAction(signal())
      await h.idle()
      // The second branch meets its minimum; the decision closes it and returns towards the mainline.
      await tutorCalls(h, inner, 'record_evidence', BRANCH_EVIDENCE)
      h.model.replies.decide.push(
        () => callsTool('submit_next_step', wire(MAINLINE)),
        () => callsTool('submit_next_step', wire(step('practice', '回到主线之后'))),
      )
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      // The step the second branch was opened from had been replaced when it opened, so there was nothing to
      // continue: the next step is decided again, inside the branch still open.
      const state = h.service.read()
      expect(state).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { title: '回到主线之后' }, branchStack: [{ depth: 1, status: 'in_progress' }],
      })
      expect(state.recommendedAction?.branchId).toBe(state.branchStack[0]?.id)
      expect(pathOf(h)).toEqual([
        ['读懂一张表', 'paused', 0], ['补课：DataFrame 是什么', 'completed', 1], ['练一道支线里的题', 'replaced', 1],
        ['补课：DataFrame 是什么', 'completed', 2], ['回到主线之后', 'recommended', 1],
      ])
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('触发原因：branch_ended')
    } finally {
      await h.close()
    }
  })

  it('sets aside the step still in progress when its branch closes', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const branch = await openBranch(h, mainline.sessionId!)
      const session = branch.sessionId!
      // The branch's minimum is met while its step is still in progress; a second gap report brings the decision in.
      await tutorCalls(h, session, 'record_evidence', BRANCH_EVIDENCE)
      await tutorCalls(h, session, 'flag_gap', { ...GAP, gap: '不知道列和行是什么' })
      const flag = h.service.read().gapFlags[0]!
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(MAINLINE)))
      await h.service.acceptGap(flag.id, signal())
      await settleDecision(h)
      // The branch is closed, its unfinished step gives way, and the mainline step is back as the next one.
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', currentAction: null, recommendedAction: { id: mainline.id, status: 'recommended' },
      })
      expect(pathOf(h)).toEqual([['读懂一张表', 'recommended', 0], ['补课：DataFrame 是什么', 'replaced', 1]])
      expect(h.service.read().gapFlags.map(item => item.status)).toEqual(['dismissed', 'dismissed'])
      // Starting it resumes the mainline's own conversation.
      await expect(h.service.startAction(signal())).resolves.toBe(mainline.sessionId)
    } finally {
      await h.close()
    }
  })

  it('puts the mainline step back when the learner leaves a branch whose step never started', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const sessionId = mainline.sessionId!
      await tutorCalls(h, sessionId, 'flag_gap', GAP)
      const flag = h.service.read().gapFlags[0]!
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
      await h.service.acceptGap(flag.id, signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', recommendedAction: { title: '补课：DataFrame 是什么' } })
      // The learner leaves before the branch's step opens.
      await h.service.returnToMainline(signal())
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { id: mainline.id, status: 'recommended' }, branchStack: [],
      })
      expect(h.service.exportData().branches.map(branch => branch.status)).toEqual(['abandoned'])
      expect(pathOf(h)).toEqual([['读懂一张表', 'recommended', 0], ['补课：DataFrame 是什么', 'replaced', 1]])
    } finally {
      await h.close()
    }
  })

  it('discards a decision that was in flight when the learner left the branch', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const branch = await openBranch(h, mainline.sessionId!)
      await tutorCalls(h, branch.sessionId!, 'record_evidence', BRANCH_EVIDENCE)
      const deciding = held(() => callsTool('submit_next_step', wire(MAINLINE)))
      h.model.replies.decide.push(deciding.reply)
      await h.service.requestComplete(signal())
      await h.until(() => decideRequests(h).length === 2)
      // The learner does not wait for the decision: they leave the branch themselves.
      await h.service.returnToMainline(signal())
      deciding.release()
      await settleDecision(h)
      // The step the learner went back to is kept; the decision's result described a branch already closed.
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { id: mainline.id, status: 'recommended' }, decision: { phase: 'idle' },
      })
      expect(h.service.exportData().branches.map(item => [item.depth, item.status])).toEqual([[1, 'abandoned']])
      expect(pathOf(h)).toEqual([['读懂一张表', 'recommended', 0], ['补课：DataFrame 是什么', 'completed', 1]])
    } finally {
      await h.close()
    }
  })
})

/** Say what to learn, confirm, and let the decision correct a branch it cannot make. */
async function proposeAndConfirm(h: Harness): Promise<void> {
  h.model.replies.goal.push(() => callsTool('submit_goal_proposal', {
    kind: 'create', title: '学会写自动化脚本', description: '用 Python 处理每天的记录。', understanding: '你想用 Python 自动整理每天的记录。',
    baseline: '', expectations: '', timeConstraint: '', changeReason: '',
  }), () => says('请确认。'))
  await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
  await h.until(() => h.service.read().goalProposal !== null)
  await h.idle()
  h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)), () => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
  await h.service.confirmGoal(signal())
  await settleDecision(h)
  // A goal agreed without a baseline keeps an empty profile.
  expect(h.service.read().profile).toEqual({ baseline: '', expectations: '', timeConstraint: '' })
}
