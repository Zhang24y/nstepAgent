// @vitest-environment jsdom
/** The Goal page over a scripted backend: what it shows of the goal, and how the learner pauses, resumes, completes, or adjusts it. */
import { cleanup, fireEvent, within } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GoalId, KnowledgeId, LearningGoal, LearningGoalChange, LearningGoalHistory, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FunctionComponent } from 'react'
import { GoalPage } from '../src/client/GoalPage.tsx'
import { formatDate } from '../src/client/parts.tsx'
import { item } from '../src/client/present.ts'
import {
  ACTION, BRANCH, CREATED, DIALOGUE, GOAL, IN_BRANCH, KNOWLEDGE, PAST, PASSED, PROPOSAL, SIZED, STARTED, TIME, Feed, baseline, bench,
  common, ok, pathItem, refused, settle, show, snapshot, t,
} from './bench.client.ts'
import type { Answer } from './bench.client.ts'

afterEach(cleanup)

/** Mount a page over a scripted backend that has brought the given state. */
async function arrived<P extends object>(page: FunctionComponent<P>, state: LearningSnapshot, extra: Partial<P> = {}) {
  const b = bench()
  const [feed] = b.follow(baseline(state))
  const view = show(page, { ...common(b), ...extra })
  await settle()
  return { ...b, view, feed }
}

/** The goal as the page reads it, with the learner's profile and the path behind it. */
const ofGoal = (goal: LearningGoal, rest: Partial<LearningSnapshot> = {}) => snapshot({ goal, profile: { baseline: '会一点 Python', expectations: '', timeConstraint: '' }, path: [pathItem(1, '读懂一张表', 'completed')], ...rest })

describe('the Goal page', () => {
  it('says there is no goal yet, and offers to start one', async () => {
    const { view, navigation } = await arrived(GoalPage, snapshot())
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('goal.heading'))
    expect(view.getByText(t('goal.none'))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('goal.create') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
  })

  it('shows the goal being understood, and returns the learner to the dialogue', async () => {
    const exploring: LearningGoal = { ...GOAL, status: 'exploring', version: 0 }
    const { view, navigation } = await arrived(GoalPage, ofGoal(exploring, { goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(GOAL.title)
    // The page shows the understanding the learner confirmed, not the agent's brief for the stages that follow.
    expect(view.queryByText(GOAL.description)).toBeNull()
    expect(view.getByText(GOAL.aiUnderstanding)).toBeTruthy()
    expect(view.getAllByText(t('goal.status.exploring')).length).toBeGreaterThan(0)
    // The first version is the goal itself: a version is named once there is a second.
    expect(view.queryByText(t('goal.version', { n: 0 }))).toBeNull()
    expect(view.getByText(t('goal.since', { date: formatDate(GOAL.createdAt) }))).toBeTruthy()
    // A goal not yet written down has nothing to revise or pause.
    expect(view.queryByRole('button', { name: t('goal.revise') })).toBeNull()
    expect(view.queryByRole('button', { name: t('goal.pause') })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('explore.resume') }))
    expect(navigation.openSession).toHaveBeenCalledWith('session-dialogue')
  })

  it('lets the learner revise, pause, and complete the goal in progress', async () => {
    const { view, learning } = await arrived(GoalPage, ofGoal(GOAL))
    expect(view.getByText(t('goal.status.active'))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('goal.revise') }))
    await settle()
    expect(learning.sayToGoal).toHaveBeenCalledExactlyOnceWith(t('goal.revisePrompt'))
    fireEvent.click(view.getByRole('button', { name: t('goal.pause') }))
    await settle()
    expect(learning.pauseGoal).toHaveBeenCalledOnce()
    // Completing asks first; Cancel leaves the goal as it is. The page's control and the confirmation read the same.
    fireEvent.click(view.getByRole('button', { name: t('goal.complete') }))
    fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
    expect(learning.completeGoal).not.toHaveBeenCalled()
    fireEvent.click(view.getAllByRole('button', { name: t('goal.complete') })[0]!)
    fireEvent.click(view.getAllByRole('button', { name: t('goal.completeConfirm') })[1]!)
    await settle()
    expect(learning.completeGoal).toHaveBeenCalledOnce()
    // A goal with no description or understanding of its own leaves those lines out.
    cleanup()
    const bare = await arrived(GoalPage, ofGoal({ ...GOAL, description: ' ', aiUnderstanding: '' }))
    expect(bare.view.getByText(GOAL.title)).toBeTruthy()
    expect(bare.view.queryByText(' ')).toBeNull()
  })

  it('closes the completion confirmation from its corner', async () => {
    const { view, learning } = await arrived(GoalPage, ofGoal(GOAL))
    fireEvent.click(view.getByRole('button', { name: t('goal.complete') }))
    fireEvent.click(view.getByRole('button', { name: t('dialog.close') }))
    expect(view.queryByText(t('goal.completeConfirmBody'))).toBeNull()
    expect(learning.completeGoal).not.toHaveBeenCalled()
  })

  it('shows a date it cannot read as it is written', async () => {
    const { view } = await arrived(GoalPage, ofGoal({ ...GOAL, createdAt: 'yesterday' }))
    expect(view.getByText(t('goal.since', { date: 'yesterday' }))).toBeTruthy()
    // A recorded change with a time it cannot read is shown as written too.
    cleanup()
    const { view: events } = await arrived(GoalPage, ofGoal(GOAL, { goalEvents: [{ ...CREATED, createdAt: 'last week', confirmedAt: null, status: 'proposed' }] }))
    expect(events.getByText('last week')).toBeTruthy()
  })

  it('returns to the dialogue while a goal in progress is being revised', async () => {
    const { view, navigation } = await arrived(GoalPage, ofGoal({ ...GOAL, version: 2 }, { goalDialogue: { sessionId: DIALOGUE, kind: 'revise' } }))
    expect(view.getByText(t('goal.version', { n: 2 }))).toBeTruthy()
    expect(view.queryByRole('button', { name: t('goal.revise') })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('explore.resume') }))
    expect(navigation.openSession).toHaveBeenCalledWith('session-dialogue')
  })

  it('resumes a paused goal', async () => {
    const { view, learning } = await arrived(GoalPage, ofGoal({ ...GOAL, status: 'paused' }))
    expect(view.getByText(t('goal.status.paused'))).toBeTruthy()
    expect(view.queryByRole('button', { name: t('goal.pause') })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('goal.resume') }))
    await settle()
    expect(learning.resumeGoal).toHaveBeenCalledOnce()
  })

  it('shows a finished goal as history, with the way to start the next one', async () => {
    for (const status of ['completed', 'archived'] as const) {
      const { view, navigation } = await arrived(GoalPage, ofGoal({ ...GOAL, status }))
      expect(view.getByText(t('goal.status.completed'))).toBeTruthy()
      expect(view.getByText(t('goal.completedNote'))).toBeTruthy()
      expect(view.queryByRole('button', { name: t('goal.complete') })).toBeNull()
      expect(view.queryByRole('button', { name: t('goal.pause') })).toBeNull()
      fireEvent.click(view.getByRole('button', { name: t('done.new') }))
      expect(navigation.selectPanel).toHaveBeenCalledWith('today')
      cleanup()
    }
  })

  it('shows where the learner started, the path taken, and what is mastered', async () => {
    const full = await arrived(GoalPage, ofGoal(GOAL, {
      profile: PROPOSAL,
      path: [pathItem(1, '读懂一张表', 'awaiting_verification'), pathItem(2, '练一道题', 'recommended')],
      knowledge: [
        KNOWLEDGE,
        { ...KNOWLEDGE, id: brandString<KnowledgeId>('knowledge-2'), concept: 'Series', description: '', mastery: 'demonstrated' },
        { ...KNOWLEDGE, id: brandString<KnowledgeId>('knowledge-3'), concept: 'Index', description: '', mastery: 'needs_review' },
      ],
    }))
    expect(full.view.getByText(t('goal.profile.baseline'))).toBeTruthy()
    expect(full.view.getByText(t('goal.profile.expectations'))).toBeTruthy()
    expect(full.view.getByText(t('goal.profile.time'))).toBeTruthy()
    // In the order the learner confirmed it: starting point, time, what they want.
    expect(full.view.getAllByRole('term').map(term => term.textContent).slice(1, 4))
      .toEqual([t('goal.profile.baseline'), t('goal.profile.time'), t('goal.profile.expectations')])
    expect(full.view.getByText(KNOWLEDGE.description)).toBeTruthy()
    expect(full.view.getByText(t('mastery.developing'))).toBeTruthy()
    expect(full.view.getByText(t('mastery.demonstrated'))).toBeTruthy()
    expect(full.view.getByText(t('mastery.needs_review'))).toBeTruthy()
    expect(full.view.getByText(t('path.verifying'))).toBeTruthy()
    expect(full.view.getByText(t('path.next'))).toBeTruthy()
    // With nothing recorded, each card says so.
    cleanup()
    const empty = await arrived(GoalPage, ofGoal(GOAL, { profile: null, path: [], knowledge: [], goalEvents: [] }))
    expect(empty.view.getByText(t('goal.profileEmpty'))).toBeTruthy()
    expect(empty.view.getByText(t('panel.pathEmpty'))).toBeTruthy()
    expect(empty.view.getByText(t('goal.masteryEmpty'))).toBeTruthy()
    expect(empty.view.getByText(t('goal.history.empty'))).toBeTruthy()
    // A profile with one line shows only that line.
    cleanup()
    const one = await arrived(GoalPage, ofGoal(GOAL, { profile: { baseline: '', expectations: '能写脚本', timeConstraint: ' ' } }))
    expect(one.view.getByText(t('goal.profile.expectations'))).toBeTruthy()
    expect(one.view.queryByText(t('goal.profile.baseline'))).toBeNull()
    expect(one.view.queryByText(t('goal.profile.time'))).toBeNull()
  })

  it('reads the step in hand in detail, and the one that waits, and names the branch it lies in', async () => {
    const inHand = await arrived(GoalPage, ofGoal(GOAL, {
      state: 'branch_in_progress', currentAction: { ...STARTED, branchId: BRANCH.id }, branchStack: [BRANCH], evidence: [PASSED],
    }))
    const step = inHand.view.getByRole('region', { name: t('goal.stepHeading') })
    expect(within(step).getByRole('heading', { level: 3 }).textContent).toBe(STARTED.title)
    // What it asks of the learner, and which of its standards have evidence. The agent's own brief for the step is
    // read with a step that is still to be started, not with one in hand.
    const shown = [STARTED.title, item(STARTED.summary), ...STARTED.tasks, ...STARTED.successCriteria]
    for (const text of shown) expect(step.textContent).toContain(text)
    expect(step.textContent).toContain(t('panel.criterionCovered'))
    expect(step.textContent).toContain(t('panel.criterionPending'))
    // The branch: what is missing, and what ends the detour.
    expect(step.textContent).toContain(t('panel.branchGap', { gap: BRANCH.knowledgeGap }))
    expect(step.textContent).toContain(t('panel.branchExit', { condition: BRANCH.exitCondition }))
    // A step that waits to be started is read there too, with nothing of a branch on the mainline.
    cleanup()
    const waiting = await arrived(GoalPage, ofGoal(GOAL, { state: 'waiting_for_action', recommendedAction: SIZED }))
    const offered = waiting.view.getByRole('region', { name: t('goal.stepHeading') }).textContent
    expect(offered).toContain(SIZED.title)
    expect(offered).toContain(item(SIZED.summary))
    expect(waiting.view.queryByText(/补到这个程度/)).toBeNull()
    // A step written before steps carried a size says nothing of difficulty or time, has nothing to do and no
    // standard; its card then lists none of them and says that zero of zero standards have evidence.
    cleanup()
    const bare = await arrived(GoalPage, ofGoal(GOAL, {
      state: 'waiting_for_action', recommendedAction: { ...ACTION, difficulty: null, estimatedMinutes: null, tasks: [], successCriteria: [], summary: '' },
    }))
    const bareStep = bare.view.getByRole('region', { name: t('goal.stepHeading') })
    expect(bareStep.textContent).toContain(t('step.covered', { done: 0, total: 0 }))
    expect(bareStep.textContent).toContain(t('action.criteriaHeading'))
    expect(bareStep.querySelectorAll('ul')).toHaveLength(0)
    expect(within(bareStep).getByRole('heading', { level: 3 }).textContent).toBe(ACTION.title)
    // A step that says only how hard it is says only that.
    cleanup()
    const hard = await arrived(GoalPage, ofGoal(GOAL, { state: 'waiting_for_action', recommendedAction: { ...ACTION, estimatedMinutes: null } }))
    expect(hard.view.getByRole('region', { name: t('goal.stepHeading') }).textContent).toContain(t('offer.difficulty.moderate'))
    // A step that names a branch the goal no longer lists reads as a step on the mainline.
    cleanup()
    const stray = await arrived(GoalPage, ofGoal(GOAL, { state: 'waiting_for_action', recommendedAction: IN_BRANCH }))
    expect(stray.view.getByRole('region', { name: t('goal.stepHeading') }).textContent).toContain(IN_BRANCH.title)
    expect(stray.view.queryByText(t('action.branchTag'))).toBeNull()
    // A finished goal has no step to read.
    cleanup()
    const done = await arrived(GoalPage, ofGoal({ ...GOAL, status: 'completed' }, { state: 'goal_completed', currentAction: null }))
    expect(done.view.queryByRole('region', { name: t('goal.stepHeading') })).toBeNull()
  })

  it('lays out a goal written with Markdown as it was written, and reads its name as one line', async () => {
    const written: LearningGoal = {
      ...GOAL, title: '**学会写自动化脚本**：', aiUnderstanding: '范围：\n\n- 读写表格\n- 整理成想要的格式\n\n**不**做网页。',
    }
    const { view } = await arrived(GoalPage, ofGoal(written, { profile: { baseline: '会一点 Python', expectations: '', timeConstraint: '每周**五**小时' } }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe('学会写自动化脚本')
    // What the goal covers is a list, and its emphasis is emphasis.
    const brief = view.getByText(t('goal.understanding')).nextElementSibling!
    expect([...brief.querySelectorAll('li')].map(item => item.textContent)).toEqual(['读写表格', '整理成想要的格式'])
    expect([...brief.querySelectorAll('strong')].map(item => item.textContent)).toEqual(['不'])
    // A fact the model marked up is shown by its words.
    expect(view.getByText(t('goal.profile.time')).nextElementSibling!.textContent).toBe('每周五小时')
  })

  it('lists every recorded change of the goal', async () => {
    const events: LearningGoalChange[] = [
      { ...CREATED, id: 'change-4', kind: 'pause', fromVersion: 1, toVersion: 1, status: 'proposed', confirmedAt: null, proposal: null },
      { ...CREATED, id: 'change-3', kind: 'revise', fromVersion: 1, toVersion: 2, status: 'rejected', confirmedAt: TIME, proposal: null, changeReason: '只学读表' },
      { ...CREATED, id: 'change-2', kind: 'resume', fromVersion: 1, toVersion: 1, status: 'confirmed', proposal: null },
      { ...CREATED, id: 'change-1b', kind: 'complete', fromVersion: 2, toVersion: 2, status: 'confirmed', proposal: null },
      { ...CREATED, id: 'change-1a', kind: 'archive', fromVersion: 2, toVersion: 2, status: 'confirmed', proposal: null },
    ]
    const { view } = await arrived(GoalPage, ofGoal(GOAL, { goalEvents: events }))
    for (const kind of ['event.pause', 'event.revise', 'event.resume', 'event.complete', 'event.archive']) expect(view.getByText(t(kind))).toBeTruthy()
    expect(view.getByText(t('event.version', { from: 1, to: 2 }))).toBeTruthy()
    expect(view.getByText(t('event.proposed'))).toBeTruthy()
    expect(view.getByText(t('event.rejected'))).toBeTruthy()
    expect(view.getByText('只学读表')).toBeTruthy()
    expect(view.getAllByText(formatDate(TIME, true))).toHaveLength(events.length)
  })

  it('says the page is loading, and offers a retry while the learning state cannot be reached', async () => {
    const b = bench()
    const [lost, , back] = b.follow(baseline(snapshot()), new Feed(), new Feed())
    const view = show(GoalPage, { ...common(b) })
    expect(view.getByRole('status', { busy: true })).toBeTruthy()
    await settle()
    lost.end()
    await settle()
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('status.offline'))
    b.model.reconnect()
    back.push({ type: 'baseline', state: ofGoal(GOAL) })
    await settle()
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(GOAL.title)
  })

  it('shows a request that failed until it is dismissed', async () => {
    const { view, learning } = await arrived(GoalPage, ofGoal(GOAL))
    learning.pauseGoal.mockRejectedValueOnce('网关连不上')
    fireEvent.click(view.getByRole('button', { name: t('goal.pause') }))
    await settle()
    expect(view.getByRole('alert').textContent).toContain('网关连不上')
    fireEvent.click(view.getByRole('button', { name: t('dialog.close') }))
    expect(view.queryByRole('alert')).toBeNull()
  })
})

describe('the goals finished before the current one', () => {
  /** A finished goal older than the fixture's, listed after it. */
  const OLDER: LearningGoalHistory = {
    ...PAST, goal: { ...PAST.goal, id: brandString<GoalId>('goal-older'), title: '学会用快捷键' }, completedAt: '2026-03-02T09:00:00.000Z',
  }

  /** What one row of the list says: the goal's name, when it was completed, and how far it got. */
  const rowOf = ({ goal, path, knowledge, completedAt }: LearningGoalHistory): string =>
    item(goal.title) + t('goal.completedOn', { date: formatDate(completedAt) })
      + t('done.stats', { steps: path.filter(step => step.status === 'completed').length, items: knowledge.length })

  /** How the backend answers the read of the history: a list, a refusal, or a failure. */
  type Read = () => Promise<Answer<LearningGoalHistory[]>>

  /** Mount the page over a backend whose read of the history answers as scripted before the state arrives. */
  async function withHistory(read: Read, state: LearningSnapshot) {
    const b = bench()
    b.learning.pastGoals.mockImplementationOnce(read)
    const [feed] = b.follow(baseline(state))
    const view = show(GoalPage, { ...common(b) })
    await settle()
    return { ...b, view, feed }
  }

  it('list each finished goal under the current one, newest first, read-only', async () => {
    const { view, learning, navigation, feed } = await withHistory(async () => ok([PAST, OLDER]), ofGoal(GOAL))
    expect(learning.pastGoals).toHaveBeenCalledOnce()
    // A card of its own after the current goal's own cards, among their headings.
    expect(view.getAllByRole('heading', { level: 2 }).at(-1)?.textContent).toBe(t('goal.pastHeading'))
    const card = view.getByText(t('goal.pastHeading')).closest('section')!
    expect([...card.querySelectorAll('li')].map(row => row.textContent)).toEqual([rowOf(PAST), rowOf(OLDER)])
    // Only the steps walked count: the one the learner skipped does not.
    expect(card.textContent).toContain(t('done.stats', { steps: 1, items: 1 }))
    // Read-only: a finished goal is not switched back to, and nothing in it opens.
    expect(card.querySelectorAll('button, a')).toHaveLength(0)
    expect(navigation.openSession).not.toHaveBeenCalled()
    expect(navigation.selectPanel).not.toHaveBeenCalled()
    // The list follows the goal: the history of the goal that starts next is read again.
    feed.push({ type: 'changed', state: ofGoal({ ...GOAL, id: brandString<GoalId>('goal-2') }) })
    await settle()
    expect(learning.pastGoals).toHaveBeenCalledTimes(2)
    expect(view.queryByText(t('goal.pastHeading'))).toBeNull()
  })

  it('stand under the card that says there is no goal', async () => {
    const { view } = await withHistory(async () => ok([PAST]), snapshot())
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('goal.heading'))
    expect(view.getByText(t('goal.pastHeading'))).toBeTruthy()
    expect(view.getByText(t('goal.create'))).toBeTruthy()
  })

  it('stay away while there is nothing to list, and when the history cannot be read', async () => {
    const { view, learning } = await arrived(GoalPage, ofGoal(GOAL))
    expect(learning.pastGoals).toHaveBeenCalledOnce()
    expect(view.queryByText(t('goal.pastHeading'))).toBeNull()
    // A refusal says nothing on the page.
    cleanup()
    const refusedRead = await withHistory(async () => refused('learning/unavailable', 'The goals cannot be read.'), ofGoal(GOAL))
    expect(refusedRead.view.queryByText(t('goal.pastHeading'))).toBeNull()
    expect(refusedRead.view.queryByRole('alert')).toBeNull()
    // Nor does a read that fails: the goal is shown as it is.
    cleanup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = await withHistory(() => Promise.reject(new Error('网关连不上')), ofGoal(GOAL))
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
    expect(failed.view.getByRole('heading', { level: 1 }).textContent).toBe(GOAL.title)
    expect(failed.view.queryByText(t('goal.pastHeading'))).toBeNull()
    expect(failed.view.queryByRole('alert')).toBeNull()
  })

  it('read nothing until the backend is followed, and drop a read that comes back after the goal changed', async () => {
    const b = bench()
    const held = Promise.withResolvers<Answer<LearningGoalHistory[]>>()
    b.learning.pastGoals.mockImplementationOnce(() => held.promise)
    const [feed] = b.follow(baseline(ofGoal(GOAL)))
    const view = show(GoalPage, { ...common(b) })
    // Nothing is read of a backend the page does not follow yet.
    expect(b.learning.pastGoals).not.toHaveBeenCalled()
    await settle()
    expect(b.learning.pastGoals).toHaveBeenCalledOnce()
    expect(view.queryByText(t('goal.pastHeading'))).toBeNull()
    // The goal changes while the first read is out: the next goal's history is read, and the late answer is dropped.
    b.learning.pastGoals.mockResolvedValueOnce(ok([PAST]))
    feed.push({ type: 'changed', state: ofGoal({ ...GOAL, id: brandString<GoalId>('goal-2') }) })
    await settle()
    expect(b.learning.pastGoals).toHaveBeenCalledTimes(2)
    expect(view.getByText(PAST.goal.title)).toBeTruthy()
    held.resolve(ok([OLDER]))
    await settle()
    expect(view.queryByText(OLDER.goal.title)).toBeNull()
    expect(view.getByText(PAST.goal.title)).toBeTruthy()
    // A read that comes back after the page left is dropped as well.
    const left = Promise.withResolvers<Answer<LearningGoalHistory[]>>()
    b.learning.pastGoals.mockImplementationOnce(() => left.promise)
    feed.push({ type: 'changed', state: ofGoal({ ...GOAL, id: brandString<GoalId>('goal-3') }) })
    await settle()
    expect(b.learning.pastGoals).toHaveBeenCalledTimes(3)
    cleanup()
    left.resolve(ok([OLDER]))
    await settle()
  })
})
