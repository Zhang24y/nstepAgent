/**
 * What the service finds after the process restarts: a verification that never finished, a decision
 * that never ran, a conversation that continues from its transcript, knowledge left unassessed, and
 * a conversation much longer than the decision needs to read.
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionId as SessionIdType } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import type { GapFlagId } from '../src/types.ts'
import { STEP_ASIDE_NOTE, STEP_ENDED_NOTE } from '../src/prompts.ts'
import type { Reply } from './harness.ts'
import { MODEL, PROVIDER, callsTool, learnerSays, rawRecords, says, startLearning, wire } from './harness.ts'
import {
  BRANCH, GAP, acrossRestart, confirmGoal, decideRequests, finishStep, openBranch, proposeGoal, requestsOf, settleDecision, signal, step,
  toFirstStep, tutorCalls,
} from './scenarios.ts'

/** The decision's answer, queued before the second run mounts, for the decision its recovery asks for. */
const DECIDE: Reply[] = [() => callsTool('submit_next_step', wire(step('practice', '练一道题')))]
/** Another model the route lists, as one chosen on the Models page. */
const OTHER_MODEL = 'learn-model-2'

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

  it('opens a gap again when the restart interrupted the decision the learner’s agreement started', async () => {
    const kept: { flag?: GapFlagId } = {}
    await acrossRestart(
      async (h) => {
        const action = await toFirstStep(h)
        await tutorCalls(h, action.sessionId!, 'flag_gap', GAP)
        const flag = h.service.read().gapFlags[0]
        if (flag === undefined) throw new Error('the gap report was not stored')
        kept.flag = flag.id
        // The learner agrees to fill the gap, and the decision that agreement asks for never submits a next step.
        h.model.replies.decide.push(() => says('我在想。'))
        await h.service.acceptGap(flag.id, signal())
        await settleDecision(h)
        expect(h.service.read()).toMatchObject({ decision: { phase: 'failed' }, gapFlags: [{ status: 'accepted' }] })
        // A report the learner declined, and one nobody has answered, are not the restart's to touch.
        await tutorCalls(h, action.sessionId!, 'flag_gap', { ...GAP, gap: '不知道列和行是什么' })
        await h.service.dismissGap(h.service.read().gapFlags[0]!.id, signal())
        await tutorCalls(h, action.sessionId!, 'flag_gap', { ...GAP, gap: '不知道索引是什么' })
        expect(h.service.read().gapFlags.map(flag => flag.status)).toEqual(['open', 'dismissed', 'accepted'])
      },
      async (h) => {
        const flagId = kept.flag
        if (flagId === undefined) throw new Error('the gap report was not stored')
        // Nothing came of the agreement, and a step is still in progress: the page asks the learner once more.
        expect(h.service.read()).toMatchObject({ state: 'action_in_progress', decision: { phase: 'idle' }, branchStack: [] })
        expect(h.service.read().gapFlags.map(flag => [flag.gap, flag.status])).toEqual([
          ['不知道索引是什么', 'open'], ['不知道列和行是什么', 'dismissed'], [GAP.gap, 'open'],
        ])
        expect(decideRequests(h)).toEqual([])
        h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
        await h.service.acceptGap(flagId, signal())
        await settleDecision(h)
        // The report stays accepted for as long as the branch it opened runs.
        expect(h.service.read().gapFlags.map(flag => [flag.gap, flag.status])).toEqual([['不知道索引是什么', 'open'], ['不知道列和行是什么', 'dismissed'], [GAP.gap, 'accepted']])
        expect(h.service.read()).toMatchObject({ branchStack: [{ depth: 1 }] })
      },
    )
  })

  it('keeps a gap accepted across a restart once the decision its agreement started opened the branch', async () => {
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        await openBranch(h, mainline.sessionId!)
        expect(h.service.read().gapFlags.map(flag => flag.status)).toEqual(['accepted'])
      },
      async (h) => {
        // The agreement came to something: the page does not ask the learner again.
        expect(h.service.read()).toMatchObject({ state: 'branch_in_progress', gapFlags: [{ status: 'accepted' }] })
      },
    )
  })

  it('opens a gap again when the only branch was opened before it was reported', async () => {
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        const branchStep = await openBranch(h, mainline.sessionId!)
        // A second gap is reported inside the step of the branch, agreed to, and its decision never submits a next step.
        h.model.replies.decide.push(() => says('我在想。'))
        await tutorCalls(h, branchStep.sessionId!, 'flag_gap', { ...GAP, gap: '循环还没分清' })
        const second = h.service.read().gapFlags.find(flag => flag.gap === '循环还没分清')
        if (second === undefined) throw new Error('the second gap report was not stored')
        await h.service.acceptGap(second.id, signal())
        await settleDecision(h)
      },
      async (h) => {
        // The branch off the mainline step came before this report: it does not stand for the learner's second agreement.
        expect(h.service.read().gapFlags.map(flag => [flag.gap, flag.status])).toEqual([['循环还没分清', 'open'], [GAP.gap, 'accepted']])
      },
    )
  })

  it('closes what still waited on a goal completed before the restart', async () => {
    await acrossRestart(
      async (h) => {
        const action = await toFirstStep(h)
        await tutorCalls(h, action.sessionId!, 'flag_gap', GAP)
        await h.service.completeGoal(signal())
        // What a run before the goal's pages were cleared left: the goal completed with its gap report still open.
        const db = await rawRecords(h)
        db.prepare("UPDATE gap_flags SET status = 'open'").run()
        db.close()
      },
      async (h) => {
        // Nothing waits on the pages of a completed goal, and none of its ways answers.
        expect(h.service.read()).toMatchObject({ state: 'goal_completed', gapFlags: [{ status: 'dismissed' }] })
        await expect(h.service.acceptGap(h.service.read().gapFlags[0]!.id, signal())).rejects.toMatchObject({ code: 'learning/no-goal' })
      },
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

  it('continues an old conversation on the model chosen since it last ran', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        await openBranch(h, mainline.sessionId!)
      },
      async (h) => {
        await h.service.returnToMainline(signal())
        const session = await h.service.startAction(signal())
        expect(session).toBe(kept.session)
        await h.idle()
        // The conversation's earlier requests went to the first model; this one goes to the model chosen since,
        // and the model is told that the turns above it were another model's.
        const request = requestsOf(h, session).at(-1)
        expect(request?.model).toBe(OTHER_MODEL)
        expect(JSON.stringify(request?.messages)).toContain(
          `[model changed: assistant turns above this point were generated by ${MODEL}; the session continues with ${OTHER_MODEL}]`,
        )
      },
      // The default is another model now, as it is once the learner chose one on the Models page.
      { catalog: [MODEL, OTHER_MODEL], selection: { model: OTHER_MODEL } },
    )
  })

  it('tells a conversation opened again that its step is back, and tells it only once', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        await openBranch(h, mainline.sessionId!)
        // The conversation was open when its step was set aside, and the learner wrote in it: it heard the word.
        h.agent(mainline.sessionId!)?.followup(learnerSays('这一步还讲吗？'))
        await h.idle()
        // The branch was left while the conversation was open: the word that the step is back waits in it for a turn.
        await h.service.returnToMainline(signal())
      },
      async (h) => {
        const session = kept.session
        if (session === undefined) throw new Error('the step has no conversation')
        // Closing the run cleared the word that waited. The last word the conversation heard about its step still
        // says it was set aside, so it is told that the step is back before its first turn.
        const first = await h.ctx.agents.resume({ resumeSessionId: session, agentOptions: { provider: PROVIDER, model: MODEL } })
        first.agent.followup(learnerSays('接着讲。'))
        await first.agent.whenIdle()
        const opened = JSON.stringify(requestsOf(h, session).at(-1)?.messages)
        const setAside = opened.indexOf('【这一步先搁置】')
        expect(setAside).toBeGreaterThan(-1)
        expect(opened.indexOf('【这一步回来了】')).toBeGreaterThan(setAside)
        await first.dispose()
        // Opened a second time, it has been told already: the word is in its history once.
        expect(await h.service.startAction(signal())).toBe(session)
        await h.idle()
        expect(JSON.stringify(requestsOf(h, session).at(-1)?.messages).split('【这一步回来了】')).toHaveLength(2)
      },
    )
  })

  it('tells a conversation that never heard its step was set aside nothing when it opens again', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        // The word that the step was set aside waits in the open conversation for a turn that does not come.
        await openBranch(h, mainline.sessionId!)
      },
      async (h) => {
        const session = kept.session
        if (session === undefined) throw new Error('the step has no conversation')
        // The branch was left while no conversation was open, and closing the run cleared the word that waited.
        await h.service.returnToMainline(signal())
        const opened = await h.ctx.agents.resume({ resumeSessionId: session, agentOptions: { provider: PROVIDER, model: MODEL } })
        opened.agent.followup(learnerSays('接着讲。'))
        await opened.agent.whenIdle()
        const request = JSON.stringify(requestsOf(h, session).at(-1)?.messages)
        expect(request).not.toContain('【这一步先搁置】')
        expect(request).not.toContain('【这一步回来了】')
        await opened.dispose()
      },
    )
  })

  it('tells a conversation that an earlier build said its step had ended that the step is back', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        await openBranch(h, mainline.sessionId!)
        // An earlier build told a live conversation only that its step had ended, in that word, and the learner read it.
        const agent = h.agent(mainline.sessionId!)
        if (agent === undefined) throw new Error('the step has no open conversation')
        for (const note of agent.inbox.nextStep) if (note.source.kind === 'nstep-learning') agent.inbox.remove(note.id)
        agent.inject(createUserMessage({
          content: [{ type: 'text', text: STEP_ENDED_NOTE }], source: { kind: 'nstep-learning', form: 'instructions' },
        }))
        agent.followup(learnerSays('这一步还讲吗？'))
        await h.idle()
      },
      async (h) => {
        const session = kept.session
        if (session === undefined) throw new Error('the step has no conversation')
        await h.service.returnToMainline(signal())
        const opened = await h.ctx.agents.resume({ resumeSessionId: session, agentOptions: { provider: PROVIDER, model: MODEL } })
        opened.agent.followup(learnerSays('接着讲。'))
        await opened.agent.whenIdle()
        const request = JSON.stringify(requestsOf(h, session).at(-1)?.messages)
        const ended = request.indexOf('【这一步已结束】')
        expect(ended).toBeGreaterThan(-1)
        expect(request.indexOf('【这一步回来了】')).toBeGreaterThan(ended)
        await opened.dispose()
      },
    )
  })

  it('counts a word still waiting in a conversation when it opens, as one a run that never closed it leaves', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        await openBranch(h, mainline.sessionId!)
      },
      async (h) => {
        const session = kept.session
        if (session === undefined) throw new Error('the step has no conversation')
        await h.service.returnToMainline(signal())
        // A run that stops without closing a conversation leaves the words that waited in it, and the next run reads
        // them back into the inbox. Opened with the word that the step was set aside still waiting, and a word of the
        // learner waiting after it, the conversation is told that the step is back before it hears either.
        const opened = await h.ctx.agents.resume({
          resumeSessionId: session, agentOptions: { provider: PROVIDER, model: MODEL },
          setup: (_agentCtx, agent) => {
            agent.inject(createUserMessage({
              content: [{ type: 'text', text: STEP_ASIDE_NOTE }], source: { kind: 'nstep-learning', form: 'instructions' },
            }))
            agent.inject(learnerSays('这一步还讲吗？'))
          },
        })
        opened.agent.followup(learnerSays('接着讲。'))
        await opened.agent.whenIdle()
        const request = JSON.stringify(requestsOf(h, session).at(-1)?.messages)
        const setAside = request.indexOf('【这一步先搁置】')
        expect(setAside).toBeGreaterThan(-1)
        expect(request.indexOf('【这一步回来了】')).toBeGreaterThan(setAside)
        await opened.dispose()
      },
    )
  })

  it('makes a conversation opened while its step was set aside a tutor again when the step is back', async () => {
    const kept: { session?: SessionIdType } = {}
    await acrossRestart(
      async (h) => {
        const mainline = await toFirstStep(h)
        kept.session = mainline.sessionId!
        await openBranch(h, mainline.sessionId!)
      },
      async (h) => {
        const session = kept.session
        if (session === undefined) throw new Error('the step has no conversation')
        /** The persona the conversation's latest request carries. */
        const persona = (): string => {
          const systems = (requestsOf(h, session).at(-1)?.messages ?? []).filter(message => message.role === 'system')
          return JSON.stringify(systems.at(-1))
        }
        // Opened from the conversation page while its step is set aside, the conversation is made the guide of a
        // revisit: it takes no more evidence.
        const opened = await h.ctx.agents.resume({ resumeSessionId: session, agentOptions: { provider: PROVIDER, model: MODEL } })
        opened.agent.followup(learnerSays('当时讲到哪了？'))
        await opened.agent.whenIdle()
        expect(persona()).toContain('【回看】')
        // The step comes back while that conversation is still open. It hears that the step is back, and the persona
        // it is given from its next step on is a tutor's again.
        await h.service.returnToMainline(signal())
        expect(await h.service.startAction(signal())).toBe(session)
        await h.idle()
        expect(persona()).not.toContain('【回看】')
        expect(persona()).toContain('完成标准：')
        expect(JSON.stringify(requestsOf(h, session).at(-1)?.messages)).toContain('【这一步回来了】')
        await opened.dispose()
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
      // Passing evidence established the item, and finishing the step cleared the note written before the learner
      // showed it; a report cannot raise or lower that, and an empty description keeps what is there.
      await finishStep(h, session, {
        ...step('practice', '练一道题'), knowledgeUpdates: [{ concept: 'DataFrame', description: '', mastery: 'developing' }],
      })
      expect(h.service.read().knowledge).toEqual([expect.objectContaining({ concept: 'DataFrame', description: '', mastery: 'demonstrated' })])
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
