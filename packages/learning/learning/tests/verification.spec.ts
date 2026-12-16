/** Verifying a step: what happens when the learner asks to complete a step whose criteria have no passing evidence. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { STANDARDS_MET_NOTE, VERIFICATION_PASSED_NOTE } from '../src/prompts.ts'
import type { CardId, CompleteResult, LearningCard } from '../src/types.ts'
import type { Harness, Reply } from './harness.ts'
import { callsTool, learnerSays, rawRecords, says, startLearning, wire } from './harness.ts'
import { BRANCH, BRANCH_EVIDENCE, CRITERIA, GAP, MAINLINE, settleDecision, step, toFirstStep, tutorCalls } from './scenarios.ts'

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

  it('files a verdict under the knowledge item its concept names before a colon', async () => {
    const h = await startLearning()
    try {
      // The step names its knowledge, so the item exists before the conversation does.
      const action = await toFirstStep(h, { decision: step('start_learning', '读懂一张表', { relatedKnowledge: ['DataFrame'] }) })
      const sessionId = action.sessionId!
      await askToComplete(h)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      // Each verdict writes the item's name in its own words, with an explanation behind a colon.
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame：内存里的二维表格', passed: true }, { index: 1, concept: 'DataFrame: 一张表', passed: true }])
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', lastCompleted: { actionId: action.id } })
      expect(h.service.exportData().evidence.map(record => record.concept)).toEqual(['DataFrame', 'DataFrame'])
      expect(h.service.read().knowledge.map(item => item.concept)).toEqual(['DataFrame'])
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
      // A verdict moves the knowledge it is filed under, as evidence recorded outside a verification does.
      expect(h.service.read().knowledge).toEqual([expect.objectContaining({ concept: 'DataFrame', mastery: 'developing' })])
      // The tool told the agent that the verification is over: nothing in it waits for a question.
      expect(JSON.stringify(h.model.requests.filter(item => item.sessionId === sessionId).at(-1)?.messages)).toContain('\\"pendingCriteria\\":[]')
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
      // The conversation that was verifying is still open: told that the step ended, it asks no further question.
      h.agent(sessionId)?.followup(learnerSays('再来一题？'))
      await h.idle()
      expect(JSON.stringify(h.model.requests.filter(item => item.sessionId === sessionId).at(-1)?.messages)).toContain('【这一步已结束】')
      // The decision that followed was told why, and read the end of the conversation.
      const request = h.model.requests.filter(item => (item.tools ?? []).some(tool => tool.name === 'submit_next_step')).at(-1)
      const text = JSON.stringify(request?.messages)
      expect(text).toContain('用户在行动「读懂一张表」上连续 2 次没有通过验证')
      expect(text).toContain('assistant: 验证结束。')
    } finally {
      await h.close()
    }
  })

  it('goes on verifying the standards the agent has not judged yet', async () => {
    const h = await startLearning()
    /** The agent judges the standards of one question; the verification is still on. */
    const judge = async (sessionId: SessionId, verdicts: unknown[], answer: string): Promise<void> => {
      h.model.replies.teach.push(() => callsTool('submit_verification', { userAnswer: answer, verdicts }), () => says('下一题。'))
      const agent = h.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays(answer))
      await h.idle()
    }
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await askToComplete(h)
      // One question is asked and judged; the other standard still waits for its question, and nothing has failed.
      await judge(sessionId, [{ index: 0, concept: 'DataFrame', passed: true, feedback: '对' }], '内存里的一张表。')
      expect(h.service.read()).toMatchObject({
        state: 'awaiting_verification', verification: { pendingCriteria: [1] }, currentAction: { verifyFailedCount: 0 },
      })
      // The last standard is judged and failed: the verification is over, and the step goes back to tutoring.
      await judge(sessionId, [{ index: 1, concept: 'DataFrame', passed: false, feedback: '再想想' }], '不知道。')
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', verification: null, currentAction: { verifyFailedCount: 1 } })
      // The next verification asks for the standard that failed alone; passed, it completes the step.
      await expect(askToComplete(h)).resolves.toEqual({ kind: 'verify', pendingCriteria: [1], sessionId })
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(h, sessionId, [{ index: 1, concept: 'DataFrame', passed: true }])
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', verification: null, lastCompleted: { actionId: action.id } })
    } finally {
      await h.close()
    }
  })

  it('ends the verification when evidence recorded during it covers the last standard', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await askToComplete(h)
      // Evidence the tutoring agent records while the verification is open takes its standard out of it.
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '内存里的一张表', outcome: 'pass', criteria: [0],
      })
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [1] } })
      // The last standard covered, the verification is over and the step is done.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '有行有列', outcome: 'pass', criteria: [1],
      })
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', verification: null, lastCompleted: { actionId: action.id } })
      // The agent was told in its own turn, so that it does not go on asking.
      const last = h.model.requests.filter(item => item.sessionId === sessionId).at(-1)
      expect(JSON.stringify(last?.messages)).toContain(VERIFICATION_PASSED_NOTE)
    } finally {
      await h.close()
    }
  })

  it('sets a step aside for a branch with the verification that is open on it', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await askToComplete(h)
      // A gap is reported while the verification waits for its answer, and the learner goes to fill it first.
      await tutorCalls(h, sessionId, 'flag_gap', GAP)
      const flagId = h.service.read().gapFlags[0]!.id
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
      await h.service.acceptGap(flagId, signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', verification: null, currentAction: null })
      // Back on the mainline the step resumes its tutoring, and asking to complete it verifies afresh.
      const branchSession = await h.service.startAction(signal())
      await h.idle()
      await tutorCalls(h, branchSession, 'record_evidence', BRANCH_EVIDENCE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(MAINLINE)))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      await expect(h.service.startAction(signal())).resolves.toBe(sessionId)
      await h.idle()
      const before = h.model.requests.filter(item => item.sessionId === sessionId).length
      h.model.replies.teach.push(() => says('先回答一个问题：DataFrame 是什么？'))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'verify', pendingCriteria: [0, 1], sessionId })
      await h.idle()
      expect(h.model.requests.filter(item => item.sessionId === sessionId).length).toBe(before + 1)
    } finally {
      await h.close()
    }
  })

  it('refuses a verdict submitted before the learner answered: the product’s own request is no answer', async () => {
    const h = await startLearning()
    try {
      await toFirstStep(h)
      const sessionId = h.service.read().currentAction!.sessionId!
      // The agent judges at once, before the learner says anything.
      h.model.replies.teach.push(() => callsTool('submit_verification', { userAnswer: '它是一张表。', verdicts: PASS_BOTH }), () => says('验证结束。'))
      await h.service.requestComplete(signal())
      await h.idle()
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification' })
      expect(h.service.exportData().evidence).toEqual([])
      const refusal = h.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(refusal?.messages.at(-1))).toContain('the learner has not answered yet')
    } finally {
      await h.close()
    }
  })

  it('drops a verdict on a criterion that passing evidence already covers', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '我自己的回答', outcome: 'pass', criteria: [0],
      })
      await expect(askToComplete(h)).resolves.toEqual({ kind: 'verify', pendingCriteria: [1], sessionId })
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame', passed: true }])
      // The verdict was dropped and changed nothing: the first criterion keeps the one record it had, the
      // verification still waits for the second, and the agent was told so instead of refused.
      expect(h.service.exportData().evidence.filter(record => record.criterionIndexes.includes(0))).toHaveLength(1)
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [1] } })
      const reply = h.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(reply?.messages.at(-1))).toContain('pendingCriteria\\":[1]')
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(h, sessionId, [{ index: 1, concept: 'DataFrame', passed: true }])
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', lastCompleted: { actionId: action.id } })
    } finally {
      await h.close()
    }
  })

  it('judges a failed standard again on the learner’s next attempt, and refuses a verdict on a standard the step does not have', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h, { criteria: [...CRITERIA, '能讲出为什么'] })
      const sessionId = action.sessionId!
      await askToComplete(h)
      // The first criterion is judged and failed; the other two still wait for their questions.
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame', passed: false }], () => says('再问下一题。'))
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [1, 2] } })
      await answer(h, sessionId, [{ index: 7, concept: 'DataFrame', passed: true }])
      const refusal = h.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(refusal?.messages.at(-1))).toContain('criterion 7 is not waiting for verification; verify only 1, 2')
      // The tutoring agent teaches the failed standard again while the others wait, and its verdicts on the
      // learner's next attempts are taken: failed again, the standard waits for no question; passed, it is covered.
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame', passed: false }])
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [1, 2] } })
      await answer(h, sessionId, [{ index: 0, concept: 'DataFrame', passed: true }])
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', verification: { pendingCriteria: [1, 2] } })
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(h, sessionId, [{ index: 1, concept: 'DataFrame', passed: true }, { index: 2, concept: 'DataFrame', passed: true }])
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', verification: null, lastCompleted: { actionId: action.id } })
    } finally {
      await h.close()
    }
  })

  it('asks its questions without replies on the card: the learner answers in their own words', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await askToComplete(h)
      const card = (kind: LearningCard['kind'], chips: string[]): LearningCard => ({
        kind, title: '', body: '', question: '这一步的要点是什么？', options: [], accepted: [], explanation: '', chips, language: 'python', starter: '',
      })
      h.service.showCard(sessionId, card('fill', ['答案是 42']), brandString<CardId>('call-fill'))
      h.service.showCard(sessionId, card('choice', ['继续']), brandString<CardId>('call-choice'))
      // A code card's reply asks for help with the code; it is no answer.
      h.service.showCard(sessionId, card('code', ['运行报错了']), brandString<CardId>('call-code'))
      const db = await rawRecords(h)
      const stored = db.prepare('SELECT card_json FROM learning_cards ORDER BY rowid').all()
        .map(row => JSON.parse(typeof row.card_json === 'string' ? row.card_json : '{}') as Pick<LearningCard, 'kind' | 'chips'>)
      db.close()
      expect(stored.map(item => [item.kind, item.chips])).toEqual([['fill', []], ['choice', []], ['code', ['运行报错了']]])
    } finally {
      await h.close()
    }
  })

  it('tells the tutoring agent to close the step once evidence outside a verification covers every standard', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [0, 1],
      })
      const last = h.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(last?.messages)).toContain(STANDARDS_MET_NOTE)
      // The note ends the teaching, not the step: the learner finishes the step from the page.
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', verification: null })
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

  it('refuses the verdict of a verification whose step record is gone', async () => {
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

  it('answers a verdict that comes after its verification ended, and changes nothing', async () => {
    // Completing the goal while a verification waits ends every verification: the step is replaced, and a verdict
    // submitted after that files nothing. The agent is answered instead of refused, so the learner waits out no retry.
    const completed = await startLearning()
    try {
      const action = await toFirstStep(completed)
      const sessionId = action.sessionId!
      await askToComplete(completed)
      await completed.service.completeGoal(signal())
      await answer(completed, sessionId, PASS_BOTH)
      expect(completed.service.read()).toMatchObject({ state: 'goal_completed', goal: { status: 'completed' } })
      expect(completed.service.exportData().evidence).toEqual([])
      // Completing the goal took the verification tool away and told the tutoring conversation that its step is set
      // aside: the late verdict reaches an unregistered tool, so the agent cannot keep asking about a closed step.
      const reply = completed.model.requests.filter(request => request.sessionId === sessionId).at(-1)
      expect(JSON.stringify(reply?.messages.at(-1))).toContain('unknown tool \\"submit_verification\\"')
    } finally {
      await completed.close()
    }
    // A verdict on a step that completed reads as completed, with nothing left to cover; nothing is filed again.
    const passed = await startLearning()
    try {
      const action = await toFirstStep(passed)
      const sessionId = action.sessionId!
      await askToComplete(passed)
      passed.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(passed, sessionId, PASS_BOTH)
      expect(passed.service.read()).toMatchObject({ state: 'waiting_for_action', lastCompleted: { actionId: action.id } })
      expect(passed.service['settleVerification'](action.id, [
        { index: 0, concept: 'DataFrame', passed: true, feedback: '对' }, { index: 1, concept: 'DataFrame', passed: true, feedback: '对' },
      ], '再答一次。')).toEqual({ completed: true, pendingCriteria: [] })
      expect(passed.service.exportData().evidence).toHaveLength(2)
    } finally {
      await passed.close()
    }
  })

  it('files the verdicts of a verification a restore took out of memory, for a step that still goes on', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      // The first standard is covered while the verification waits for the second.
      await askToComplete(h)
      await tutorCalls(h, sessionId, 'record_evidence', {
        concept: 'DataFrame', evidenceType: 'recall', content: '内存里的一张表', outcome: 'pass', criteria: [0],
      })
      const backup = h.service.exportData()
      await h.service.restoreData(backup, signal())
      expect(h.service.read()).toMatchObject({ state: 'awaiting_verification', currentAction: { id: action.id } })
      // The conversation still offers the verification tool, and the agent judges the learner's answer with it.
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await answer(h, sessionId, PASS_BOTH)
      // The verdict on the covered standard was dropped; the other one is filed, covers the last standard, and completes the step.
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', lastCompleted: { actionId: action.id }, decision: { phase: 'idle' } })
      expect(h.service.exportData().evidence.map(record => [record.criterionIndexes, record.content])).toEqual([
        [[0], '内存里的一张表'], [[1], 'DataFrame 是内存里的一张表。'],
      ])
    } finally {
      await h.close()
    }
  })

  it('refuses a late verdict on a standard the step does not have, and fails one without counting it', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      await askToComplete(h)
      await h.service.restoreData(h.service.exportData(), signal())
      h.model.replies.teach.push(
        () => callsTool('submit_verification', { userAnswer: '不知道。', verdicts: [{ index: 5, concept: 'DataFrame', passed: true }] }),
        () => callsTool('submit_verification', { userAnswer: '不知道。', verdicts: [{ index: 0, concept: 'DataFrame', passed: false }] }),
        () => says('再讲一遍。'),
      )
      const agent = h.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('不知道。'))
      await h.idle()
      const requests = h.model.requests.filter(request => request.sessionId === sessionId)
      expect(JSON.stringify(requests.at(-2)?.messages.at(-1))).toContain("criterion 5 is outside the action's 2 success criteria")
      // The failed standard is filed as evidence; no verification is open to count the failure, and the step waits as it did.
      expect(JSON.stringify(requests.at(-1)?.messages.at(-1))).toContain('\\"completed\\":false,\\"pendingCriteria\\":[0,1]')
      expect(h.service.read()).toMatchObject({
        state: 'awaiting_verification', currentAction: { id: action.id, status: 'awaiting_verification', verifyFailedCount: 0 },
      })
      expect(h.service.exportData().evidence.map(record => [record.criterionIndexes, record.outcome])).toEqual([[[0], 'fail']])
    } finally {
      await h.close()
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
