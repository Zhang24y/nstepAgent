/**
 * What the service finds after the process restarts: a verification that never finished, a decision
 * that never ran, a conversation that continues from its transcript, knowledge left unassessed, and
 * a conversation much longer than the decision needs to read.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionId as SessionIdType } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import type { Harness, HarnessOptions, Reply } from './harness.ts'
import { MODEL, PROVIDER, callsTool, learnerSays, rawRecords, says, startLearning, wire } from './harness.ts'
import {
  confirmGoal, decideRequests, finishStep, openBranch, proposeGoal, requestsOf, settleDecision, signal, step, toFirstStep, tutorCalls,
} from './scenarios.ts'

/** The decision's answer, queued before the second run mounts, for the decision its recovery asks for. */
const DECIDE: Reply[] = [() => callsTool('submit_next_step', wire(step('practice', '练一道题')))]

/**
 * Run the service on one directory, stop it, and run it again on the same directory.
 * @param before - what the first run does.
 * @param after - what the second run does; it must not close the harness.
 * @param options - what the second run mounts with.
 */
type Phase = (h: Harness) => Promise<void>
async function acrossRestart(before: Phase, after: Phase, options: HarnessOptions = {}): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-learning-restart-'))
  try {
    const first = await startLearning({ root })
    try {
      await before(first)
    } finally {
      await first.close(true)
    }
    const second = await startLearning({ ...options, root })
    try {
      await after(second)
    } finally {
      await second.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('across a restart', () => {
  it('returns a step that was being verified to tutoring', async () => {
    await acrossRestart(
      async (h) => {
        await toFirstStep(h)
        h.model.replies.teach.push(() => says('先回答一个问题：DataFrame 是什么？'))
        await h.service.requestComplete(signal())
        await h.idle()
        expect(h.service.read().state).toBe('awaiting_verification')
      },
      async (h) => {
        // The verification lived in memory only: the step takes evidence again, in its old conversation.
        const action = h.service.read().currentAction
        if (action?.sessionId === null || action === null) throw new Error('the step was not kept')
        const session = await h.service.startAction(signal())
        expect(session).toBe(action.sessionId)
        await h.idle()
        // The conversation picks up from its transcript: the question the verification asked is still in it.
        h.agent(session)?.followup(learnerSays('我准备好了。'))
        await h.idle()
        const request = requestsOf(h, session).at(-1)
        expect(JSON.stringify(request?.messages[0])).toContain('nstep:persona')
        expect(JSON.stringify(request?.messages)).toContain('先回答一个问题')
        await finishStep(h, session, step('practice', '练一道题'))
        expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', recommendedAction: { title: '练一道题' } })
      },
    )
  })

  it('finishes a decision that never ran, and closes the decision conversation it left open', async () => {
    await acrossRestart(
      async (h) => {
        const action = await toFirstStep(h)
        await finishStep(h, action.sessionId!)
        expect(h.service.read().state).toBe('blocked')
        // A process that stopped mid-decision leaves its private conversation marked open.
        const db = await rawRecords(h)
        db.prepare("UPDATE learning_sessions SET status = 'open' WHERE mode = 'decide'").run()
        db.close()
      },
      async (h) => {
        // The failed status lived in memory; the recovery asks for the next step again.
        await settleDecision(h)
        expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', recommendedAction: { title: '练一道题' }, decision: { phase: 'idle' } })
        expect(h.service.read().path.map(item => [item.title, item.status])).toEqual([['读懂一张表', 'completed'], ['练一道题', 'recommended']])
        expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('服务重启过')
        const db = await rawRecords(h)
        const rows = db.prepare("SELECT status FROM learning_sessions WHERE mode = 'decide' ORDER BY rowid").all() as { status: string }[]
        db.close()
        expect(rows[0]?.status).toBe('closed')
      },
      { script: { decide: DECIDE } },
    )
  })

  it('decides nothing on restart while a goal change waits for the learner', async () => {
    await acrossRestart(
      async (h) => {
        const action = await toFirstStep(h)
        await finishStep(h, action.sessionId!)
        await tutorCalls(h, action.sessionId!, 'propose_goal_change', {
          title: '学会处理表格', description: '只学读表。', reason: '用户说范围太大。', reuseAnalysis: '',
        })
        expect(h.service.read().goalProposal).not.toBeNull()
      },
      async (h) => {
        expect(h.service.read()).toMatchObject({ goalProposal: { title: '学会处理表格' }, decision: { phase: 'idle' } })
        expect(decideRequests(h)).toEqual([])
      },
      { script: { decide: DECIDE } },
    )
  })

  it('continues a set-aside step in its old conversation once its branch is left', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        await openBranch(h, mainline.sessionId!)
      },
      async (h) => {
        expect(h.service.read()).toMatchObject({ state: 'branch_in_progress', branchStack: [{ depth: 1 }] })
        await h.service.returnToMainline(signal())
        const back = h.service.read()
        expect(back).toMatchObject({ state: 'waiting_for_action', branchStack: [], recommendedAction: { status: 'recommended' } })
        // With the mainline step back as the next step, nothing is decided.
        expect(decideRequests(h)).toEqual([])
        const session = await h.service.startAction(signal())
        expect(session).toBe(kept.session)
        await h.idle()
        expect(h.service.read()).toMatchObject({ state: 'action_in_progress', currentAction: { status: 'in_progress' } })
        expect(JSON.stringify(requestsOf(h, session).at(-1)?.messages)).toContain('继续这一步。')
      },
    )
  })

  it('reads a finished conversation again as a revisit, and leaves a conversation of another feature alone', async () => {
    await acrossRestart(
      async (h) => {
        const action = await toFirstStep(h)
        await finishStep(h, action.sessionId!)
      },
      async (h) => {
        const finished = h.service.exportData().actions[0]
        if (finished?.sessionId === null || finished === undefined) throw new Error('the finished step has no conversation')
        // The learner comes back to a step that ended: its conversation opens cold, as one to read and ask about.
        const revisited = await h.ctx.agents.resume({
          resumeSessionId: finished.sessionId, agentOptions: { provider: PROVIDER, model: MODEL },
        })
        revisited.agent.followup(learnerSays('当时那一步讲的是什么？'))
        await revisited.agent.whenIdle()
        const request = h.model.requests.at(-1)
        // The changed persona reaches the model as an update to the system prompt the conversation recorded.
        expect(JSON.stringify(request?.messages)).toContain('【回看】')
        expect(h.model.requests.at(-1)?.sessionId).toBe(finished.sessionId)
        await revisited.dispose()
        // An agent some other feature creates gets no learning persona.
        const plain = await h.ctx.agents.create({
          sessionId: SessionId('session-plain'), meta: { cwd: h.root }, agentOptions: { provider: PROVIDER, model: MODEL },
        })
        plain.agent.followup(learnerSays('你好。'))
        await plain.agent.whenIdle()
        expect(JSON.stringify(h.model.requests.at(-1)?.messages[0])).not.toContain('nstep:persona')
        await plain.dispose()
        expect(h.service.read().state).toBe('blocked')
      },
    )
  })

  it('opens a conversation whose goal and profile are gone, saying nothing of either', async () => {
    await acrossRestart(
      async (h) => {
        await toFirstStep(h)
      },
      async (h) => {
        const session = h.service.exportData().actions[0]?.sessionId
        if (session === null || session === undefined) throw new Error('the step has no conversation')
        const db = await rawRecords(h)
        db.prepare('DELETE FROM user_profile').run()
        db.prepare('DELETE FROM goals').run()
        db.close()
        expect(h.service.read().state).toBe('onboarding')
        // The conversation still opens, with a persona that names neither a goal nor a baseline.
        const handle = await h.ctx.agents.resume({ resumeSessionId: session, agentOptions: { provider: PROVIDER, model: MODEL } })
        handle.agent.followup(learnerSays('继续讲。'))
        await handle.agent.whenIdle()
        // The system prompt the conversation recorded when it opened is still in its history; the persona it
        // was given now arrives as the latest system message.
        const messages = h.model.requests.at(-1)?.messages ?? []
        const persona = JSON.stringify(messages.filter(message => message.role === 'system').at(-1))
        expect(persona).toContain('你是 nstepAgent')
        expect(persona).not.toContain('学会写自动化脚本')
        expect(persona).not.toContain('会一点 Python')
        await handle.dispose()
      },
    )
  })

  it('marks knowledge due for review before a decision, and takes the decision’s updates of it', async () => {
    let now = Date.parse('2026-06-01T09:00:00.000Z')
    const h = await startLearning({ clock: () => new Date(now).toISOString() })
    try {
      // The first decision reports an item the goal has not met yet.
      await proposeGoal(h)
      await confirmGoal(h, {
        ...step('start_learning', '读懂一张表'), knowledgeUpdates: [{ concept: 'DataFrame', description: '内存里的二维表格', mastery: 'introduced' }],
      })
      expect(h.service.read().knowledge).toEqual([expect.objectContaining({ concept: 'DataFrame', description: '内存里的二维表格', mastery: 'introduced' })])
      const session = await h.service.startAction(signal())
      await h.idle()
      // Passing evidence established the item; a report cannot raise or lower that, and an empty description keeps the old one.
      await finishStep(h, session, {
        ...step('practice', '练一道题'), knowledgeUpdates: [{ concept: 'DataFrame', description: '', mastery: 'developing' }],
      })
      expect(h.service.read().knowledge).toEqual([expect.objectContaining({ concept: 'DataFrame', description: '内存里的二维表格', mastery: 'demonstrated' })])
      // Eight days later the item has gone unassessed for longer than the review interval.
      now += 8 * 86_400_000
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire({
        ...step('practice', '再练一道题'), knowledgeUpdates: [{ concept: 'DataFrame', description: '带标签的二维表', mastery: 'developing' }],
      })))
      await h.service.retryDecision(signal())
      await settleDecision(h)
      // A fresh report replaces the due-review flag with what it says.
      expect(h.service.read().knowledge).toEqual([expect.objectContaining({ concept: 'DataFrame', description: '带标签的二维表', mastery: 'developing' })])
    } finally {
      await h.close()
    }
  })

  it('gives the decision only the end of a long conversation', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const session = action.sessionId!
      h.model.replies.teach.push(() => says(`开头的话。${'这一段讲解很长，读起来要一点时间。'.repeat(600)}结尾的话。`))
      h.agent(session)?.followup(learnerSays('请从头讲一遍。'))
      await h.idle()
      await finishStep(h, session)
      const request = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(request).toContain('结尾的话。')
      expect(request).not.toContain('开头的话。')
    } finally {
      await h.close()
    }
  })
})
