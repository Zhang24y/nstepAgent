/** Verifying a step: what happens when the learner asks to complete a step whose criteria have no passing evidence. */
import type { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import type { CompleteResult } from '../src/types.ts'
import type { Harness, Reply } from './harness.ts'
import { callsTool, learnerSays, rawRecords, says, startLearning, wire } from './harness.ts'
import { CRITERIA, settleDecision, step, toFirstStep, tutorCalls } from './scenarios.ts'

const signal = (): AbortSignal => new AbortController().signal

/** Ask to complete the step; the tutoring agent asks its first question. */
async function askToComplete(h: Harness): Promise<CompleteResult> {
  h.model.replies.teach.push(() => says('先回答一个问题：DataFrame 是什么？'))
  const result = await h.service.requestComplete(signal())
  await h.idle()
  return result
}

/** The learner answers, and the tutoring agent submits its verdicts. */
async function answer(
  h: Harness, sessionId: SessionId, verdicts: unknown[], closing: Reply = () => says('验证结束。'), answer = 'DataFrame 是内存里的一张表。',
): Promise<void> {
  h.model.replies.teach.push(() => callsTool('submit_verification', { userAnswer: answer, verdicts }), closing)
  const agent = h.agent(sessionId)
  if (agent === undefined) throw new Error('the tutoring conversation is not live')
  agent.followup(learnerSays(answer))
  // The verdict completes the step as the tutoring turn runs, and the decision follows right behind it.
  await h.idle()
  await settleDecision(h)
}

const PASS_BOTH = [{ index: 0, concept: 'DataFrame', passed: true, feedback: '对' }, { index: 1, concept: 'DataFrame', passed: true }]

describe('verification', () => {
  it('verifies the criteria without evidence when the learner asks to complete a step', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await expect(askToComplete(h)).resolves.toEqual({ kind: 'verify', pendingCriteria: [0, 1], sessionId })
      expect(h.service.read()).toMatchObject({
        state: 'awaiting_verification', verification: { actionId: action.id, pendingCriteria: [0, 1] },
      })
      // The verification instruction and the product's own request reached the conversation.
      const last = h.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(last?.messages)).toContain('【验证】')
      expect(JSON.stringify(last?.messages)).toContain(`- 第 0 条：${CRITERIA[0]}`)
      // Asking again while the verification waits returns that verification.
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'verify', pendingCriteria: [0, 1], sessionId })
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(h, sessionId, PASS_BOTH)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', verification: null, lastCompleted: { actionId: action.id } })
      // What the learner answered is the evidence, of the kind a conversation without tools produces.
      const evidence = h.service.exportData().evidence
      expect(evidence.map(record => [record.evidenceType, record.outcome, record.criterionIndexes, record.content])).toEqual([
        ['recall', 'pass', [0], 'DataFrame 是内存里的一张表。'],
        ['recall', 'pass', [1], 'DataFrame 是内存里的一张表。'],
      ])
    } finally {
      await h.close()
    }
  })

  it('returns the step to tutoring after one failed verification and replaces it after the second', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await askToComplete(h)
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame', passed: true }, { index: 1, concept: 'DataFrame', passed: false, feedback: '再想想' }])
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', verification: null, currentAction: { verifyFailedCount: 1 } })
      // The second verification asks only for the criterion still without passing evidence.
      await expect(askToComplete(h)).resolves.toEqual({ kind: 'verify', pendingCriteria: [1], sessionId })
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '换一种练法'))))
      await answer(h, sessionId, [{ index: 1, concept: 'DataFrame', passed: false }])
      const after = h.service.read()
      expect(after).toMatchObject({
        state: 'waiting_for_action', currentAction: null, verification: null, lastCompleted: null,
        recommendedAction: { title: '换一种练法' },
      })
      expect(after.path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'replaced'], ['换一种练法', 'recommended']])
      // The decision that followed was told why, and read the end of the conversation.
      const request = h.model.requests.filter(item => (item.tools ?? []).some(tool => tool.name === 'submit_next_step')).at(-1)
      const text = JSON.stringify(request?.messages)
      expect(text).toContain('用户在行动「读懂一张表」上连续 2 次没有通过验证')
      expect(text).toContain('assistant: 验证结束。')
    } finally {
      await h.close()
    }
  })

  it('refuses a verdict on a criterion that is not waiting for verification', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '我自己的回答', outcome: 'pass', criteria: [0],
      })
      await expect(askToComplete(h)).resolves.toEqual({ kind: 'verify', pendingCriteria: [1], sessionId })
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame', passed: true }])
      // The refusal changed nothing: the verification still waits for the second criterion.
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [1] } })
      const refusal = h.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(refusal?.messages.at(-1))).toContain('criterion 0 is not waiting for verification')
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(h, sessionId, [{ index: 1, concept: 'DataFrame', passed: true }])
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', lastCompleted: { actionId: action.id } })
    } finally {
      await h.close()
    }
  })

  it('records the verification of a step that runs code as code evidence', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h, { toolTier: 'code' })
      await askToComplete(h)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '再写一段'))))
      await answer(h, action.sessionId!, PASS_BOTH, () => says('验证结束。'), 'print(len(df))')
      expect(h.service.exportData().evidence.map(record => record.evidenceType)).toEqual(['code', 'code'])
    } finally {
      await h.close()
    }
  })

  it('refuses the verdict of a verification that no longer runs', async () => {
    // Completing the goal while a verification waits ends every verification.
    const completed = await startLearning()
    try {
      const action = await toFirstStep(completed)
      const sessionId = action.sessionId!
      await askToComplete(completed)
      await completed.service.completeGoal(signal())
      await answer(completed, sessionId, PASS_BOTH)
      expect(completed.service.read()).toMatchObject({ state: 'goal_completed', goal: { status: 'completed' } })
      expect(completed.service.exportData().evidence).toEqual([])
    } finally {
      await completed.close()
    }
    // A verification whose step record is gone cannot be settled either.
    const lost = await startLearning()
    try {
      const action = await toFirstStep(lost)
      await askToComplete(lost)
      const db = await rawRecords(lost)
      db.prepare('DELETE FROM actions WHERE id = ?').run(action.id)
      db.close()
      await answer(lost, action.sessionId!, PASS_BOTH)
      const refusal = lost.model.requests.filter(request => request.sessionId === action.sessionId).at(-1)
      expect(JSON.stringify(refusal?.messages.at(-1))).toContain('no verification is open')
      expect(lost.service.exportData().evidence).toEqual([])
    } finally {
      await lost.close()
    }
  })

  it('refuses to complete a restored step that waits for a verification no longer in memory', async () => {
    const h = await startLearning()
    try {
      await toFirstStep(h)
      const backup = h.service.exportData()
      backup.actions[0]!.status = 'awaiting_verification'
      await h.service.restoreData(backup, signal())
      // The page shows which criteria wait, read from the evidence.
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [0, 1] } })
      await expect(h.service.requestComplete(signal())).resolves.toEqual({
        kind: 'unavailable', error: 'This action is not waiting to be completed.',
      })
    } finally {
      await h.close()
    }
  })
})
