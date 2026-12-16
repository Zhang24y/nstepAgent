/**
 * What the service refuses to record when a model asks out of turn, how it reads records that no
 * product path writes, and what it does when a branch's saved step is gone.
 */
import { describe, expect, it, vi } from 'vitest'
import { EVIDENCE_CONTENT_CHARS } from '../src/constants.ts'
import type { EvidenceSubmission, GoalChangeSubmission, GoalProposalSubmission } from '../src/types.ts'
import { callsTool, rawRecords, says, startLearning, wire } from './harness.ts'
import { GOAL, decideRequests, finishStep, openBranch, proposeGoal, settleDecision, signal, step, toFirstStep } from './scenarios.ts'

/** The error a tool reports to the model for arguments it cannot accept. */
const refused = (violations: string[]) => expect.objectContaining({ name: 'ToolArgsError', violations }) as { name: string; violations: string[] }

/** Evidence a tutoring conversation files for the first criterion. */
const EVIDENCE: EvidenceSubmission = { concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [0] }

/** A goal change the tutoring proposes. */
const CHANGE: GoalChangeSubmission = { title: '学会处理表格', description: '只学读表。', reason: '用户说范围太大。', reuseAnalysis: '' }

describe('recording and reading', () => {
  it('refuses what the tools are asked to record out of turn', async () => {
    const h = await startLearning()
    try {
      const dialogue = await proposeGoal(h)
      const propose = (submission: GoalProposalSubmission): void => { h.service.submitGoalProposal(dialogue, submission) }
      const refuses = (submission: GoalProposalSubmission, violation: string): void => {
        expect(() => { propose(submission) }).toThrow(refused([violation]))
      }
      refuses({ ...GOAL, title: ' ' }, 'title must not be blank')
      refuses({ ...GOAL, description: ' ' }, 'description must not be blank')
      refuses({ ...GOAL, understanding: '' }, 'understanding must not be blank')
      // Nothing can be revised before there is a goal.
      refuses({ ...GOAL, kind: 'revise' }, 'there is no goal to revise yet')
      // A new understanding replaces the one that waited.
      propose({ ...GOAL, title: '学会处理表格' })
      expect(h.service.read().goalProposal?.title).toBe('学会处理表格')
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('start_learning', '读懂一张表'))))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      // Once a goal exists, a new one can only be a revision of it.
      refuses(GOAL, 'a goal already exists; submit kind "revise" with the complete revised goal')
      const session = await h.service.startAction(signal())
      await h.idle()
      // The goal-dialogue tool has no place in a tutoring conversation, and the tutoring tools none in a goal dialogue.
      expect(() => { h.service.submitGoalProposal(session, GOAL) }).toThrow(expect.objectContaining({ code: 'LEARNING_NOT_TEACHING' }))
      expect(() => h.service.recordEvidence(dialogue, EVIDENCE)).toThrow(
        expect.objectContaining({ code: 'LEARNING_NOT_TEACHING', message: 'this conversation is not tutoring an action' }),
      )
      const record = (submission: EvidenceSubmission) => h.service.recordEvidence(session, submission)
      expect(() => record({ ...EVIDENCE, concept: ' ' })).toThrow(refused(['concept must name the knowledge item']))
      expect(() => record({ ...EVIDENCE, content: ' ' })).toThrow(refused(['content must quote what the learner wrote']))
      expect(() => record({ ...EVIDENCE, content: '长'.repeat(EVIDENCE_CONTENT_CHARS + 1) })).toThrow(
        refused([`content is longer than ${EVIDENCE_CONTENT_CHARS} characters`]),
      )
      expect(() => record({ ...EVIDENCE, criteria: [] })).toThrow(refused(['criteria needs at least one index']))
      expect(() => record({ ...EVIDENCE, criteria: [-1] })).toThrow(refused(["criteria index -1 is outside the action's 2 success criteria"]))
      expect(() => record({ ...EVIDENCE, criteria: [2] })).toThrow(refused(["criteria index 2 is outside the action's 2 success criteria"]))
      expect(h.service.read().evidence).toEqual([])
      // A conversation whose step waits for a verification still files evidence.
      h.model.replies.teach.push(() => says('先回答一个问题：DataFrame 是什么？'))
      await h.service.requestComplete(signal())
      await h.idle()
      expect(record(EVIDENCE)).toEqual({ coveredCriteria: [0], pendingCriteria: [1], allCovered: false })
      const flag = { gap: '不知道 DataFrame 是什么', whyItBlocks: '读表之前要先懂它', minimumNeeded: '能说出它是什么' }
      const reports = (patch: Partial<typeof flag>): void => { h.service.flagGap(session, { ...flag, ...patch }) }
      expect(() => { reports({ gap: ' ' }) }).toThrow(refused(['gap must not be blank']))
      expect(() => { reports({ whyItBlocks: '' }) }).toThrow(refused(['whyItBlocks must not be blank']))
      expect(() => { reports({ minimumNeeded: ' ' }) }).toThrow(refused(['minimumNeeded must not be blank']))
      const change = (submission: GoalChangeSubmission): void => { h.service.proposeGoalChange(session, submission) }
      const declined = (submission: GoalChangeSubmission, violation: string): void => {
        expect(() => { change(submission) }).toThrow(refused([violation]))
      }
      declined({ ...CHANGE, title: ' ' }, 'title must not be blank')
      declined({ ...CHANGE, description: '' }, 'description must not be blank')
      declined({ ...CHANGE, reason: ' ' }, 'reason must not be blank')
      expect(h.service.read().gapFlags).toEqual([])
      expect(h.service.read().goalProposal).toBeNull()
      // Once the goal is completed the conversation is history: evidence filed for it changes nothing. The call
      // is answered with the coverage the records hold, so that the agent is not sent back for a retry.
      await h.service.completeGoal(signal())
      expect(h.service.exportData().evidence).toHaveLength(1)
      expect(record(EVIDENCE)).toEqual({ coveredCriteria: [0], pendingCriteria: [1], allCovered: false })
      expect(h.service.exportData().evidence).toHaveLength(1)
    } finally {
      await h.close()
    }
  })

  it('stores no evidence for a step that was set aside or replaced, and still refuses an index the step does not have', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const outer = await openBranch(h, mainline.sessionId!)
      // Set aside for a branch: the coverage the step has, and nothing stored.
      const setAside = { coveredCriteria: [], pendingCriteria: [0, 1], allCovered: false }
      expect(h.service.recordEvidence(mainline.sessionId!, EVIDENCE)).toEqual(setAside)
      // Replaced by a revision of the goal: the same answer, by the coverage of its own single standard.
      h.service.proposeGoalChange(outer.sessionId!, CHANGE)
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await h.service.confirmGoal(signal())
      await settleDecision(h)
      const replaced = { coveredCriteria: [], pendingCriteria: [0], allCovered: false }
      expect(h.service.recordEvidence(outer.sessionId!, EVIDENCE)).toEqual(replaced)
      // The arguments are checked as they are for a step in progress.
      expect(() => { h.service.recordEvidence(outer.sessionId!, { ...EVIDENCE, criteria: [1] }) })
        .toThrow(refused(["criteria index 1 is outside the action's 1 success criteria"]))
      expect(h.service.exportData().evidence).toEqual([])
    } finally {
      await h.close()
    }
  })

  it('keeps knowledge demonstrated when a later step’s evidence fails', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await finishStep(h, action.sessionId!, step('practice', '练一道题'))
      const session = await h.service.startAction(signal())
      await h.idle()
      const before = h.service.read().knowledge
      expect(before).toMatchObject([{ concept: 'DataFrame', mastery: 'demonstrated' }])
      // Failing evidence of the same concept changes neither the mastery nor its record.
      expect(h.service.recordEvidence(session, { ...EVIDENCE, evidenceType: 'exercise', content: '写错了', outcome: 'fail' })).toEqual({
        coveredCriteria: [], pendingCriteria: [0, 1], allCovered: false,
      })
      expect(h.service.read().knowledge).toEqual(before)
      expect(h.service.read().evidence.map(item => [item.evidenceType, item.outcome])).toEqual([['exercise', 'fail']])
    } finally {
      await h.close()
    }
  })

  it('files a concept that names a known item before a colon under that item, not under a second one', async () => {
    const h = await startLearning()
    try {
      // The step names its knowledge, so the item exists before the conversation does.
      const action = await toFirstStep(h, { decision: step('start_learning', '读懂一张表', { relatedKnowledge: ['DataFrame'] }) })
      const session = action.sessionId!
      const [dataframe] = h.service.read().knowledge
      // The concept is the known item's name, with what it is behind a colon: one item, now with evidence.
      h.service.recordEvidence(session, { ...EVIDENCE, concept: 'DataFrame：内存里的二维表格', criteria: [0] })
      // So is the name with a bracketed aside behind it.
      h.service.recordEvidence(session, { ...EVIDENCE, concept: 'DataFrame (in memory)', evidenceType: 'exercise', content: '建了一个', criteria: [1] })
      expect(h.service.read().knowledge).toMatchObject([{ id: dataframe!.id, concept: 'DataFrame', mastery: 'developing' }])
      expect(h.service.exportData().evidence.at(-1)).toMatchObject({ knowledgeId: dataframe!.id, concept: 'DataFrame' })
      // A concept that names no item of the goal is an item of its own.
      h.service.recordEvidence(session, { ...EVIDENCE, concept: 'Series: 一列带标签的数据', criteria: [1] })
      expect(h.service.read().knowledge.map(item => item.concept)).toEqual(['DataFrame', 'Series: 一列带标签的数据'])
      // A decision's report of the same concept updates the item it names.
      const updates = [{ concept: 'DataFrame：内存里的二维表格', description: '一张带标签的表', mastery: 'developing' }]
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire({ ...step('practice', '练一道题'), knowledgeUpdates: updates })))
      await finishStep(h, session)
      expect(h.service.read().knowledge.map(item => [item.concept, item.description])).toEqual([
        ['DataFrame', '一张带标签的表'], ['Series: 一列带标签的数据', ''],
      ])
    } finally {
      await h.close()
    }
  })

  it('grants what passing evidence demonstrated although the step holds failing evidence too', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const session = action.sessionId!
      // The learner fails once, then passes; both records stay with the step.
      h.service.recordEvidence(session, { ...EVIDENCE, content: '写错了', outcome: 'fail' })
      await finishStep(h, session, step('practice', '练一道题'))
      expect(h.service.exportData().evidence.map(item => item.outcome)).toEqual(['fail', 'pass', 'pass'])
      expect(h.service.read().knowledge).toMatchObject([{ concept: 'DataFrame', mastery: 'demonstrated' }])
    } finally {
      await h.close()
    }
  })

  it('closes a branch whose saved step was lost from the records, and decides the next step again', async () => {
    const h = await startLearning()
    try {
      const mainline = await toFirstStep(h)
      const branch = await openBranch(h, mainline.sessionId!)
      const db = await rawRecords(h)
      db.prepare('UPDATE branches SET return_action_id = NULL WHERE id = ?').run(branch.branchId)
      db.close()
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await h.service.returnToMainline(signal())
      await settleDecision(h)
      // Nothing was left to continue, so the next step was decided again, and told why.
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', branchStack: [], recommendedAction: { title: '练一道题' } })
      expect(h.service.read().path.map(item => [item.title, item.status, item.depth])).toEqual([
        ['读懂一张表', 'paused', 0], ['补课：DataFrame 是什么', 'replaced', 1], ['练一道题', 'recommended', 0],
      ])
      const request = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(request).toContain('触发原因：branch_abandoned')
      expect(request).toContain('主线没有留着待续的行动')
    } finally {
      await h.close()
    }
  })

  it('keeps reading records that no product path writes', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      await finishStep(h, action.sessionId!)
      const db = await rawRecords(h)
      // A step that names a branch that is gone reads as lying on the mainline.
      db.prepare("UPDATE actions SET branch_id = 'no-such-branch' WHERE id = ?").run(action.id)
      // A completed step without its completion time reads as completed when it was created.
      db.prepare('UPDATE actions SET completed_at = NULL WHERE id = ?').run(action.id)
      db.close()
      const state = h.service.read()
      expect(state.path).toEqual([expect.objectContaining({ actionId: action.id, branchId: 'no-such-branch', depth: 0 })])
      expect(state.lastCompleted).toEqual({
        actionId: action.id, title: action.title, completedAt: h.service.exportData().actions[0]?.createdAt,
      })
    } finally {
      await h.close()
    }
  })

  it('logs a decision that crashes on a damaged record instead of leaving the failure unhandled', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      // A record no product path writes: a criteria list that is not a list.
      const db = await rawRecords(h)
      db.prepare("UPDATE actions SET success_criteria_json = '{}' WHERE id = ?").run(action.id)
      db.close()
      const logged = vi.spyOn(h.ctx.logger, 'error')
      await h.service.retryDecision(signal())
      await h.settled()
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('learning: next-step decision crashed'))
      logged.mockRestore()
    } finally {
      await h.close()
    }
  })

  it('reads a profile, a goal, or a step that is gone without inventing what they held', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const session = action.sessionId!
      const db = await rawRecords(h)
      // Without the learner's profile, a decision is told no baseline and a proposed change carries none.
      db.prepare('DELETE FROM user_profile').run()
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await finishStep(h, session)
      const request = JSON.stringify(decideRequests(h).at(-1)?.messages)
      expect(request).not.toContain('会一点 Python')
      expect(request).not.toContain('能自己写出脚本')
      h.service.proposeGoalChange(session, CHANGE)
      expect(h.service.read().goalProposal).toMatchObject({ title: CHANGE.title, baseline: '', expectations: '', timeConstraint: '' })
      // Without the goal, nothing more is proposed for it.
      db.prepare('DELETE FROM goals WHERE id = ?').run(action.goalId)
      expect(() => { h.service.proposeGoalChange(session, CHANGE) }).toThrow(
        expect.objectContaining({ code: 'LEARNING_NOT_FOUND', message: 'the goal of this action is no longer stored' }),
      )
      // Without the step, the conversation is no longer tutoring.
      db.prepare('DELETE FROM actions WHERE id = ?').run(action.id)
      expect(() => h.service.recordEvidence(session, EVIDENCE)).toThrow(
        expect.objectContaining({ code: 'LEARNING_NOT_FOUND', message: 'the action of this conversation is no longer stored' }),
      )
      db.close()
    } finally {
      await h.close()
    }
  })
})
