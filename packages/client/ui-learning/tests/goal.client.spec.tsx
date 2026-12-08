// @vitest-environment jsdom
/** The Goal page over a scripted backend: what it shows of the goal, and how the learner pauses, resumes, completes, or adjusts it. */
import { cleanup, fireEvent } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { KnowledgeId, LearningGoal, LearningGoalChange, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { FunctionComponent } from 'react'
import { GoalPage } from '../src/client/GoalPage.tsx'
import { formatDate } from '../src/client/parts.tsx'
import { CREATED, DIALOGUE, GOAL, KNOWLEDGE, PROPOSAL, TIME, Feed, baseline, bench, common, pathItem, settle, show, snapshot, t } from './bench.client.ts'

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
