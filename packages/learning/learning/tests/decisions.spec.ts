/**
 * The private next-step decision: what the learner sees when the model submits nothing, submits what
 * the rules refuse until it runs out of attempts, or cannot be reached; what the decision writes
 * about the conversations it reads; and how requests to decide queue up behind each other.
 */
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { Harness, Reply } from './harness.ts'
import { callsTool, held, learnerSays, rawRecords, says, startLearning, wire } from './harness.ts'
import { DECISION_NUDGE } from '../src/prompts.ts'
import { confirmGoal, coverCriteria, decideRequests, failureOf, proposeGoal, settleDecision, signal, step, toFirstStep, tutorCalls } from './scenarios.ts'

/** A reply that ends when its request is cancelled, as a provider that never answers does. */
const stalled: Reply = request => (async function* () {
  await new Promise<void>((resolve) => {
    if (request.signal?.aborted === true) resolve()
    else request.signal?.addEventListener('abort', () => { resolve() }, { once: true })
  })
  yield* says('这是迟到的回答。')
})()

/**
 * A route that fails every request until it is repaired. The model's scripted answers wait behind it.
 * @param error - what each request fails with.
 * @param queue - the scripted answers of the route's conversation world.
 * @returns the function that repairs the route.
 */
function outage(error: unknown, queue: Reply[]): { end(): void } {
  let down = true
  const failing: Reply = (request) => {
    if (down) {
      queue.unshift(failing)
      throw error
    }
    return (queue.shift() ?? (() => says('好。')))(request)
  }
  queue.unshift(failing)
  return { end: () => { down = false } }
}

/** What each conversation is recorded as: its world and the summary kept of it. */
async function summaries(h: Harness): Promise<(string | null)[][]> {
  const db: DatabaseSync = await rawRecords(h)
  const rows = db.prepare('SELECT mode, summary FROM learning_sessions ORDER BY rowid').all() as { mode: string; summary: string }[]
  db.close()
  return rows.map(row => [row.mode, row.summary])
}

/** A create-proposal the goal dialogue submits when the scripted model has nothing else queued. */
const PROPOSAL = {
  kind: 'create', title: '学会写自动化脚本', description: '用 Python 处理每天的记录。', understanding: '你想用 Python 自动整理每天的记录。',
}

/** Bring the service to a goal proposal that waits for the learner. */
async function toProposal(h: Harness): Promise<void> {
  h.model.replies.goal.push(() => callsTool('submit_goal_proposal', PROPOSAL), () => says('请确认。'))
  await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
  await h.until(() => h.service.read().goalProposal !== null)
  await h.idle()
}

describe('the next-step decision', () => {
  it('blocks the page when the model ends the decision without submitting, until a retry decides', async () => {
    const h = await startLearning()
    try {
      await toProposal(h)
      // The scripted model's answer for a decision names no next step.
      h.model.replies.decide.push(() => says('我先看一下目标。'))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'blocked', decision: { phase: 'failed', trigger: 'goal_confirmed' } })
      expect(h.service.read().decision).toMatchObject({ error: 'the model ended the decision without submitting a next step' })
      // It was asked once more in the same decision before that was said.
      expect(decideRequests(h)).toHaveLength(2)
      // The private conversation is recorded as having decided nothing.
      expect(await summaries(h)).toContainEqual(['decide', '模型没有提交下一步。'])
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
      await h.service.retryDecision(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { title: '读懂一张表' }, decision: { phase: 'idle' },
      })
      // The retry told the model why it was asked again.
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('上一次没能定出下一步，用户要求重试')
    } finally {
      await h.close()
    }
  })

  it('asks the model again when its turn ends without a next step, before the learner is told', async () => {
    const h = await startLearning()
    try {
      await toProposal(h)
      // The model's first answer is a thought and no call; asked again in the same decision, it submits.
      h.model.replies.decide.push(() => says('我先看一下目标。'), () => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { title: '读懂一张表' }, decision: { phase: 'idle' },
      })
      // The second request said what was missing; no failure reached the learner.
      expect(decideRequests(h)).toHaveLength(2)
      expect(JSON.stringify(decideRequests(h)[1]?.messages)).toContain(DECISION_NUDGE)
    } finally {
      await h.close()
    }
  })

  it('refuses a next step that does not come in three sizes, and takes it once the model sends the other two', async () => {
    const h = await startLearning()
    try {
      await toProposal(h)
      const complete = step('start_learning', '读懂一张表')
      h.model.replies.decide.push(
        () => callsTool('submit_next_step', wire({ ...complete, alternativeActions: [] })),
        () => callsTool('submit_next_step', wire({ ...complete, alternativeActions: complete.alternativeActions.slice(0, 1) })),
        () => callsTool('submit_next_step', wire(complete)),
      )
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      // Each refusal named what was missing, and the model was asked again; the third submission decided the step.
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { title: '读懂一张表', alternatives: [{ size: 'small' }, { size: 'large' }] },
      })
      expect(decideRequests(h)).toHaveLength(3)
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages))
        .toContain('alternativeActions needs exactly 2 entries: the next step comes in three sizes')
    } finally {
      await h.close()
    }
  })

  it('runs a retry at once when no decision was ever asked, as after a restore', async () => {
    const source = await startLearning()
    let backup: ReturnType<Harness['service']['exportData']>
    try {
      await proposeGoal(source)
      await confirmGoal(source)
      backup = source.service.exportData()
    } finally {
      await source.close()
    }
    const h = await startLearning()
    try {
      await h.service.restoreData(backup, signal())
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await h.service.retryDecision(signal())
      await settleDecision(h)
      const request = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(request).toContain('触发原因：retry')
      expect(request).toContain('用户要求重试。')
      expect(request).not.toContain('原来的事项')
    } finally {
      await h.close()
    }
  })

  it('reports a decision whose model route cannot be reached', async () => {
    const h = await startLearning()
    try {
      const route = outage(new Error('网关连不上'), h.model.replies.decide)
      await toProposal(h)
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'blocked', decision: { phase: 'failed', trigger: 'goal_confirmed' } })
      expect(failureOf(h)).toContain('网关连不上')
      // A retry, once the route answers again, decides normally.
      route.end()
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
      await h.service.retryDecision(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', decision: { phase: 'idle' } })
    } finally {
      await h.close()
    }
  })

  it('reports a failure the model route raises as something other than an Error', async () => {
    const h = await startLearning()
    try {
      outage('模型路由断开了', h.model.replies.decide)
      await toProposal(h)
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read().decision).toMatchObject({ phase: 'failed' })
      expect(failureOf(h)).not.toMatch(/undefined|\[object Object\]/)
    } finally {
      await h.close()
    }
  })

  it('cancels a decision that runs past its time limit', async () => {
    const h = await startLearning({ config: { decisionTimeoutMs: 1000 } })
    try {
      h.model.replies.decide.push(stalled)
      await toProposal(h)
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'blocked', decision: { phase: 'failed', trigger: 'goal_confirmed' } })
      expect(h.service.read().decision).toMatchObject({ error: 'the next step did not arrive within 1000 ms' })
      // Nothing the model might still say is taken.
      expect(h.service.read().recommendedAction).toBeNull()
    } finally {
      await h.close()
    }
  })

  it('leaves the failure of another conversation out of the decision', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      for (const index of [0, 1]) {
        await tutorCalls(h, sessionId, 'record_evidence', {
          concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [index],
        })
      }
      // The decision is still open, its model thinking, when the other conversation fails.
      const deciding = held(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      h.model.replies.decide.push(deciding.reply)
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      // The first decision was the goal's; the second is the one now open.
      await h.until(() => decideRequests(h).length === 2)
      // The finished step's own conversation fails on a follow-up meanwhile.
      const route = outage(new Error('带学的模型路由断了'), h.model.replies.teach)
      const agent = h.agent(sessionId)
      if (agent === undefined) throw new Error('the tutoring conversation is not live')
      agent.followup(learnerSays('这一步之后我该做什么？'))
      await agent.whenIdle()
      route.end()
      deciding.release()
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', decision: { phase: 'idle' } })
    } finally {
      await h.close()
    }
  })

  it('writes the summary the decision gives to the conversation of the finished step', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      for (const index of [0, 1]) {
        await tutorCalls(h, sessionId, 'record_evidence', {
          concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [index],
        })
      }
      const summary = '用户说清了 DataFrame 是什么；列和行的区别还没问。'
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire({ ...step('practice', '练一道题'), sessionSummary: summary })))
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      // The finished conversation keeps what the decision wrote of it; the decision's own record says what it decided.
      expect(await summaries(h)).toContainEqual(['teach', summary])
      expect(await summaries(h)).toContainEqual(['decide', 'practice：先做「练一道题」。'])
    } finally {
      await h.close()
    }
  })

  it('keeps the summary of a conversation the decision says nothing about', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      for (const index of [0, 1]) {
        await tutorCalls(h, sessionId, 'record_evidence', {
          concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [index],
        })
      }
      // The scripted decision sends no summary.
      await expect(h.service.requestComplete(signal())).resolves.toEqual({ kind: 'completed' })
      await settleDecision(h)
      expect(await summaries(h)).toContainEqual(['teach', ''])
    } finally {
      await h.close()
    }
  })

  it('holds a decision behind a step in progress, and merges it into the request that may cut in', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const sessionId = action.sessionId!
      const first = decideRequests(h).length
      // A retry asked for while a step is in progress waits for the step.
      await h.service.retryDecision(signal())
      await h.idle()
      expect(h.service.read().decision.phase).toBe('idle')
      expect(decideRequests(h)).toHaveLength(first)
      // A gap report may cut into the step; its decision carries the waiting request along.
      await tutorCalls(h, sessionId, 'flag_gap', {
        gap: '不知道 DataFrame 是什么', whyItBlocks: '读表之前要先懂它', minimumNeeded: '能说出它是什么',
      })
      const flag = h.service.read().gapFlags[0]
      if (flag === undefined) throw new Error('the gap report was not stored')
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '先讲一个例子'))))
      await h.service.acceptGap(flag.id, signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', decision: { phase: 'idle' } })
      expect(decideRequests(h)).toHaveLength(first + 1)
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('另有早先留下的事项（retry）：上一次没能定出下一步，用户要求重试。')
    } finally {
      await h.close()
    }
  })

  it('runs a request that arrives while a decision is running once that decision is done', async () => {
    const h = await startLearning()
    try {
      await toProposal(h)
      const first = held(() => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
      h.model.replies.decide.push(first.reply, () => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await h.service.confirmGoal(signal())
      await h.until(() => decideRequests(h).length === 1)
      // A retry asked for now does not interrupt the running decision; it follows it.
      await h.service.retryDecision(signal())
      expect(h.service.read().decision.phase).toBe('running')
      expect(decideRequests(h)).toHaveLength(1)
      first.release()
      await settleDecision(h)
      // The second decision replaces the first one's step with its own.
      expect(h.service.read()).toMatchObject({
        state: 'waiting_for_action', recommendedAction: { title: '练一道题' }, decision: { phase: 'idle' },
      })
      expect(decideRequests(h)).toHaveLength(2)
    } finally {
      await h.close()
    }
  })

  it('drops a queued decision when the goal is paused', async () => {
    const h = await startLearning()
    try {
      await toFirstStep(h)
      // Held behind the step in progress, as a retry is.
      await h.service.retryDecision(signal())
      await h.idle()
      const first = decideRequests(h).length
      await h.service.pauseGoal(signal())
      await h.service.retryDecision(signal())
      await h.idle()
      // Resuming with the step still in progress leaves nothing waiting to be decided.
      await h.service.resumeGoal(signal())
      await h.idle()
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', decision: { phase: 'idle' } })
      expect(decideRequests(h)).toHaveLength(first)
    } finally {
      await h.close()
    }
  })

  it('discards a decision that was in flight when the learner paused the goal', async () => {
    const h = await startLearning()
    try {
      await toProposal(h)
      const deciding = held(() => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
      h.model.replies.decide.push(deciding.reply)
      await h.service.confirmGoal(signal())
      await h.until(() => decideRequests(h).length === 1)
      await h.service.pauseGoal(signal())
      // The decision comes back with a step, for a goal that was paused meanwhile: nothing is applied.
      deciding.release()
      await h.settled()
      expect(h.service.read()).toMatchObject({ state: 'paused', recommendedAction: null, decision: { phase: 'idle' } })
      expect(decideRequests(h)).toHaveLength(1)
    } finally {
      await h.close()
    }
  })

  it('shows no failure for a decision that failed after the learner paused the goal', async () => {
    const h = await startLearning()
    try {
      await toProposal(h)
      const deciding = held(() => says('我先不提交下一步。'))
      h.model.replies.decide.push(deciding.reply)
      await h.service.confirmGoal(signal())
      await h.until(() => decideRequests(h).length === 1)
      await h.service.pauseGoal(signal())
      deciding.release()
      await h.settled()
      expect(h.service.read()).toMatchObject({ state: 'paused', decision: { phase: 'idle' } })
      expect(h.service.read().goal).toMatchObject({ status: 'paused' })
    } finally {
      await h.close()
    }
  })

  it('discards a decision that was in flight when the learner restored a backup', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const backup = h.service.exportData()
      const deciding = held(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      h.model.replies.decide.push(deciding.reply)
      await coverCriteria(h, action.sessionId!)
      await h.service.requestComplete(signal())
      await h.until(() => decideRequests(h).length === 2)
      // The backup holds the step as in progress; the decision's step would not fit it.
      await h.service.restoreData(backup, signal())
      deciding.release()
      await h.settled()
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', currentAction: { id: action.id }, recommendedAction: null, decision: { phase: 'idle' } })
    } finally {
      await h.close()
    }
  })
})
