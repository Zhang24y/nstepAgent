// @vitest-environment jsdom
/** The Today page over a scripted backend: what each state of the goal shows there, and what each control does. */
import { cleanup, fireEvent } from '@testing-library/react'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FunctionComponent } from 'react'
import { TodayPage } from '../src/client/TodayPage.tsx'
import type { Answer } from './bench.client.ts'
import { ACTION, BRANCH, CREATED, Feed, GAP, GOAL, IN_BRANCH, KNOWLEDGE, PASSED, PROPOSAL, STARTED, TIME, baseline, bench, common, ok, pathItem, settle, show, snapshot, t } from './bench.client.ts'

afterEach(cleanup)

const DIALOGUE = SessionId('session-dialogue')

/** The goal with its first step recorded. */
const WITH_GOAL = { goal: GOAL, profile: PROPOSAL, goalEvents: [CREATED], path: [pathItem(1, ACTION.title, 'recommended')] }

/** Mount a page over a scripted backend that has brought the given state. */
async function arrived<P extends object>(page: FunctionComponent<P>, state: LearningSnapshot, extra: Partial<P> = {}) {
  const b = bench()
  const [feed] = b.follow(baseline(state))
  const view = show(page, { ...common(b), ...extra })
  await settle()
  return { ...b, view, feed }
}

describe('the Today page', () => {
  it('asks what to learn on a fresh installation, and opens the goal dialogue with it', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot())
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('ask.heading'))
    const box = view.getByPlaceholderText(t('ask.placeholder'))
    const start = view.getByRole('button', { name: t('ask.start') })
    expect((start as HTMLButtonElement).disabled).toBe(true)
    // Enter sends the words; Shift+Enter breaks the line, and an input method's confirm key is not Enter.
    fireEvent.change(box, { target: { value: '  我想学会用 Python 自动处理每天的记录。  ' } })
    expect((start as HTMLButtonElement).disabled).toBe(false)
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
    expect(learning.sayToGoal).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    await settle()
    expect(learning.sayToGoal).toHaveBeenCalledExactlyOnceWith('我想学会用 Python 自动处理每天的记录。')
    expect(navigation.openSession).toHaveBeenCalledWith('session-goal')
  })

  it('sends nothing while a request is in flight, nor an empty line', async () => {
    const b = bench()
    b.follow(baseline(snapshot()))
    const view = show(TodayPage, { ...common(b) })
    await settle()
    const box = view.getByPlaceholderText(t('ask.placeholder'))
    const start = view.getByRole('button', { name: t('ask.start') })
    // Enter on an empty line is no request.
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(b.learning.sayToGoal).not.toHaveBeenCalled()
    const held = Promise.withResolvers<Answer<SessionId>>()
    b.learning.sayToGoal.mockImplementationOnce(() => held.promise)
    fireEvent.change(box, { target: { value: '学会写脚本' } })
    fireEvent.click(start)
    await settle()
    expect(b.learning.sayToGoal).toHaveBeenCalledOnce()
    // Until the answer comes, the page takes no second request, by the button or by Enter.
    expect((start as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(box, { target: { value: '还有呢' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.click(start)
    expect(b.learning.sayToGoal).toHaveBeenCalledOnce()
    held.resolve(ok(SessionId('session-goal')))
    await settle()
    expect((start as HTMLButtonElement).disabled).toBe(false)
  })

  it('sends the learner to the model settings while no model can be called', async () => {
    const open = vi.fn()
    const { view, model } = await arrived(TodayPage, snapshot({ modelConfigured: false }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('model.heading'))
    model.reportOpenSettings(open)
    fireEvent.click(view.getByRole('button', { name: t('model.open') }))
    expect(open).toHaveBeenCalledWith('models')
  })

  it('returns the learner to the goal dialogue while the goal is being understood', async () => {
    for (const kind of ['create', 'revise'] as const) {
      const { view, navigation } = await arrived(TodayPage, snapshot({
        state: 'exploring_goal', goal: kind === 'create' ? { ...GOAL, status: 'exploring', version: 0 } : GOAL, goalDialogue: { sessionId: DIALOGUE, kind },
      }))
      expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t(kind === 'revise' ? 'explore.reviseHeading' : 'explore.createHeading'))
      fireEvent.click(view.getByRole('button', { name: t('explore.resume') }))
      expect(navigation.openSession).toHaveBeenCalledWith(DIALOGUE)
      cleanup()
    }
    // With no conversation open yet, the page keeps asking.
    const { view, learning } = await arrived(TodayPage, snapshot({ state: 'exploring_goal', goal: { ...GOAL, status: 'exploring', version: 0 } }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('ask.heading'))
    fireEvent.change(view.getByPlaceholderText(t('ask.placeholder')), { target: { value: '每周五个小时' } })
    fireEvent.click(view.getByRole('button', { name: t('ask.start') }))
    await settle()
    expect(learning.sayToGoal).toHaveBeenCalledExactlyOnceWith('每周五个小时')
  })

  it('shows the goal’s understanding as it waits for the learner', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ goalProposal: PROPOSAL, goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }))
    expect(view.getByText(PROPOSAL.title).tagName).toBe('SPAN')
    fireEvent.click(view.getByRole('button', { name: t('proposal.confirmCreate') }))
    await settle()
    expect(learning.confirmGoal).toHaveBeenCalledOnce()
    // Declining with a note goes on in the conversation that proposed the change.
    fireEvent.click(view.getByRole('button', { name: t('proposal.decline') }))
    const note = view.getByLabelText(t('proposal.declinePlaceholder'))
    fireEvent.change(note, { target: { value: '范围小一点' } })
    fireEvent.click(view.getByRole('button', { name: t('proposal.declineSend') }))
    await settle()
    expect(learning.declineGoal).toHaveBeenCalledExactlyOnceWith('范围小一点')
    expect(navigation.openSession).toHaveBeenCalledWith(DIALOGUE)
    // With the goal dialogue closed, the note goes to the conversation of the step in progress.
    cleanup()
    const later = await arrived(TodayPage, snapshot({ ...WITH_GOAL, goalProposal: { ...PROPOSAL, kind: 'revise', changeReason: '只学读表' }, currentAction: STARTED }))
    expect(later.view.getByText('只学读表')).toBeTruthy()
    fireEvent.click(later.view.getByRole('button', { name: t('proposal.confirmRevise') }))
    await settle()
    expect(later.learning.confirmGoal).toHaveBeenCalledOnce()
    fireEvent.click(later.view.getByRole('button', { name: t('proposal.decline') }))
    fireEvent.click(later.view.getByRole('button', { name: t('proposal.declineSend') }))
    await settle()
    expect(later.learning.declineGoal).toHaveBeenCalledExactlyOnceWith('')
    expect(later.navigation.openSession).toHaveBeenCalledWith('session-step')
  })

  it('declines a change with no conversation to continue', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ goalProposal: PROPOSAL }))
    fireEvent.click(view.getByRole('button', { name: t('proposal.decline') }))
    fireEvent.click(view.getByRole('button', { name: t('proposal.declineSend') }))
    await settle()
    expect(learning.declineGoal).toHaveBeenCalledExactlyOnceWith('')
    expect(navigation.openSession).not.toHaveBeenCalled()
  })

  it('says the next step is being decided', async () => {
    const { view } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'awaiting_decision' }))
    expect(view.getByRole('status').textContent).toBe(t('deciding.body'))
    cleanup()
    const adjusted = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'adjust' } }))
    expect(adjusted.view.getByRole('status').textContent).toBe(t('deciding.afterAdjust'))
  })

  it('offers a retry when the decision failed, and the model settings beside it', async () => {
    const open = vi.fn()
    const { view, learning, model } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'blocked', decision: { phase: 'failed', trigger: 'goal_confirmed', error: '网关连不上' } }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('blocked.heading'))
    expect(view.getByText('网关连不上')).toBeTruthy()
    model.reportOpenSettings(open)
    fireEvent.click(view.getByRole('button', { name: t('blocked.settings') }))
    expect(open).toHaveBeenCalledWith('models')
    fireEvent.click(view.getByRole('button', { name: t('blocked.retry') }))
    await settle()
    expect(learning.retryDecision).toHaveBeenCalledOnce()
    // A failure with no words shows no error box.
    cleanup()
    const silent = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'blocked', decision: { phase: 'failed', trigger: 'retry', error: '  ' } }))
    expect(silent.view.queryByText('  ')).toBeNull()
    expect(silent.view.getByRole('button', { name: t('blocked.retry') })).toBeTruthy()
  })

  it('offers the decided step to start, or to send back with a reason', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(ACTION.title)
    expect(view.getByText(ACTION.description)).toBeTruthy()
    expect(view.getByText(ACTION.rationale)).toBeTruthy()
    expect(view.getByText(t('action.minutes', { n: ACTION.estimatedMinutes }))).toBeTruthy()
    for (const criterion of ACTION.successCriteria) {
      expect(view.getByText(criterion).textContent).toContain(t('panel.criterionPending'))
    }
    fireEvent.click(view.getByRole('button', { name: t('action.start') }))
    await settle()
    expect(learning.startAction).toHaveBeenCalledOnce()
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
    // A reason is typed, then sent with the button or with Enter; an empty one is not sent, and Cancel closes.
    const adjust = view.getByRole('button', { name: t('action.adjust') })
    fireEvent.click(adjust)
    expect(adjust.getAttribute('aria-expanded')).toBe('true')
    const reason = view.getByLabelText(t('action.adjustHeading'))
    const send = view.getByRole('button', { name: t('action.adjustSend') })
    expect((send as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(reason, { target: { value: '太难了' } })
    fireEvent.click(view.getByRole('button', { name: t('action.cancel') }))
    expect(view.queryByLabelText(t('action.adjustHeading'))).toBeNull()
    fireEvent.click(adjust)
    fireEvent.change(view.getByLabelText(t('action.adjustHeading')), { target: { value: '太难了' } })
    fireEvent.click(view.getByRole('button', { name: t('action.adjustSend') }))
    await settle()
    expect(learning.adjustAction).toHaveBeenCalledExactlyOnceWith('太难了')
    // The box stays open for another reason.
    fireEvent.change(view.getByLabelText(t('action.adjustHeading')), { target: { value: '  换一种讲法 ' } })
    fireEvent.keyDown(view.getByLabelText(t('action.adjustHeading')), { key: 'Enter' })
    await settle()
    expect(learning.adjustAction).toHaveBeenLastCalledWith('换一种讲法')
    // Enter with a blank reason sends nothing.
    fireEvent.change(view.getByLabelText(t('action.adjustHeading')), { target: { value: '   ' } })
    fireEvent.keyDown(view.getByLabelText(t('action.adjustHeading')), { key: 'Enter' })
    expect(learning.adjustAction).toHaveBeenCalledTimes(2)
  })

  it('waits while a step is shown as in progress but none is', async () => {
    for (const state of ['action_in_progress', 'branch_in_progress', 'awaiting_verification'] as const) {
      const { view } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state, currentAction: null }))
      expect(view.getByRole('status').textContent).toBe(t('deciding.body'))
      cleanup()
    }
  })

  it('waits for a step that is not decided yet', async () => {
    const { view } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: null }))
    expect(view.getByRole('status').textContent).toBe(t('deciding.body'))
    // The step finished last is named above the cards.
    cleanup()
    const finished = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', lastCompleted: { actionId: ACTION.id, title: ACTION.title, completedAt: TIME } }))
    expect(finished.view.getByText(t('action.lastDone', { title: ACTION.title }))).toBeTruthy()
  })

  it('returns the learner to the step in progress, saying what it still needs', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'action_in_progress', currentAction: { ...STARTED, estimatedMinutes: null, toolTier: 'none' },
      evidence: [PASSED, { ...PASSED, id: 'evidence-0' as typeof PASSED.id, outcome: 'fail', criterionIndexes: [1] }],
      path: [pathItem(1, ACTION.title, 'in_progress')],
    }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(STARTED.title)
    expect(view.getByText(t('status.in_progress'))).toBeTruthy()
    expect(view.getByText(ACTION.successCriteria[0]!).textContent).toContain(t('panel.criterionCovered'))
    expect(view.getByText(ACTION.successCriteria[1]!).textContent).toContain(t('panel.criterionPending'))
    // A step with no time estimate and no tools says nothing of either, and has no branch to leave.
    expect(view.queryByText(t('action.codeNote'))).toBeNull()
    expect(view.queryByRole('button', { name: t('panel.returnMainline') })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('progress.resume') }))
    await settle()
    expect(learning.startAction).toHaveBeenCalledOnce()
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
    // A step that runs code says so.
    cleanup()
    const code = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'action_in_progress', currentAction: { ...STARTED, actionType: 'practice', toolTier: 'code' },
    }))
    expect(code.view.getByText(t('action.codeNote'))).toBeTruthy()
  })

  it('says a verification waits for what is still unproven', async () => {
    const { view } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'awaiting_verification', currentAction: { ...STARTED, status: 'awaiting_verification' }, verification: { actionId: STARTED.id, pendingCriteria: [1] },
    }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('progress.verifyingHeading'))
    expect(view.getByText(t('progress.verifyingBody', { n: 1 }))).toBeTruthy()
    expect(view.getByText(t('status.awaiting_verification'))).toBeTruthy()
  })

  it('offers the way back from a branch, after a confirmation', async () => {
    const { view, learning } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'branch_in_progress', currentAction: IN_BRANCH, branchStack: [BRANCH], evidence: [PASSED],
      path: [pathItem(1, ACTION.title, 'paused'), pathItem(2, IN_BRANCH.title, 'in_progress', 1)],
    }))
    expect(view.getByText(t('action.branchTag', { depth: 1 }))).toBeTruthy()
    // The control and the confirmation it opens read the same; the confirmation is the one that comes after it.
    const leave = view.getByRole('button', { name: t('panel.returnMainline') })
    fireEvent.click(leave)
    fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
    expect(learning.returnToMainline).not.toHaveBeenCalled()
    fireEvent.click(leave)
    fireEvent.click(view.getAllByRole('button', { name: t('panel.returnMainline') })[1]!)
    await settle()
    expect(learning.returnToMainline).toHaveBeenCalledOnce()
    // The confirmation closes from its corner too.
    fireEvent.click(leave)
    fireEvent.click(view.getByRole('button', { name: t('dialog.close') }))
    expect(view.queryByText(t('panel.returnConfirmBody'))).toBeNull()
    // A step merely recommended inside the branch carries its tag too, and no way back.
    cleanup()
    const waiting = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: IN_BRANCH, branchStack: [BRANCH],
    }))
    expect(waiting.view.getByText(t('action.branchTag', { depth: 1 }))).toBeTruthy()
    expect(waiting.view.queryByRole('button', { name: t('panel.returnMainline') })).toBeNull()
    // A branch the path no longer lists reads as no branch.
    cleanup()
    const gone = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: IN_BRANCH }))
    expect(gone.view.queryByText(t('action.branchTag', { depth: 1 }))).toBeNull()
  })

  it('revises the goal on request, and resumes a paused one', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'revising_goal' }))
    fireEvent.click(view.getByRole('button', { name: t('goal.revise') }))
    await settle()
    expect(learning.sayToGoal).toHaveBeenCalledExactlyOnceWith(t('goal.revisePrompt'))
    cleanup()
    const paused = await arrived(TodayPage, snapshot({ ...WITH_GOAL, goal: { ...GOAL, status: 'paused' }, state: 'paused' }))
    expect(paused.view.getByRole('heading', { level: 1 }).textContent).toBe(t('paused.heading'))
    fireEvent.click(paused.view.getByRole('button', { name: t('paused.resume') }))
    await settle()
    expect(paused.learning.resumeGoal).toHaveBeenCalledOnce()
    expect(navigation.selectPanel).not.toHaveBeenCalled()
  })

  it('shows what a completed goal came to, and asks what to learn next', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, goal: { ...GOAL, status: 'completed' }, state: 'goal_completed', path: [pathItem(1, ACTION.title, 'completed')], knowledge: [KNOWLEDGE],
    }))
    expect(view.getByText(t('done.stats', { steps: 1, items: 1 }))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('done.viewGoal') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('goal')
    fireEvent.change(view.getByPlaceholderText(t('ask.placeholder')), { target: { value: '学会画图' } })
    fireEvent.click(view.getByRole('button', { name: t('ask.start') }))
    await settle()
    expect(learning.sayToGoal).toHaveBeenCalledExactlyOnceWith('学会画图')
  })

  it('lets the learner answer a reported gap and a suggested pause', async () => {
    const pause = { ...CREATED, id: 'change-2', kind: 'pause' as const, fromVersion: 1, toVersion: 1, changeReason: '用户这一周很忙。', proposal: null, status: 'proposed' as const, confirmedAt: null }
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'action_in_progress', currentAction: STARTED, gapFlags: [GAP, { ...GAP, id: 'flag-0' as typeof GAP.id, status: 'dismissed' }], pauseProposal: true, goalEvents: [pause, CREATED],
    }))
    expect(view.getByText(t('gap.gap', { gap: GAP.gap }))).toBeTruthy()
    expect(view.getByText(t('gap.why', { why: GAP.whyItBlocks }))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('gap.accept') }))
    await settle()
    expect(learning.acceptGap).toHaveBeenCalledExactlyOnceWith(GAP.id)
    fireEvent.click(view.getByRole('button', { name: t('gap.dismiss') }))
    await settle()
    expect(learning.dismissGap).toHaveBeenCalledExactlyOnceWith(GAP.id)
    expect(view.getByText('用户这一周很忙。')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('pauseProposal.decline') }))
    await settle()
    expect(learning.declineGoal).toHaveBeenCalledExactlyOnceWith('')
    // The answer is read in the conversation of the step in progress.
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
    fireEvent.click(view.getByRole('button', { name: t('pauseProposal.confirm') }))
    await settle()
    expect(learning.confirmGoal).toHaveBeenCalledOnce()
  })

  it('does not say a decision is running while a reported gap or a suggested pause waits for the learner', async () => {
    const waiting = snapshot({ ...WITH_GOAL, state: 'awaiting_decision' })
    const gap = await arrived(TodayPage, snapshot({ ...waiting, gapFlags: [GAP] }))
    expect(gap.view.getByText(t('gap.gap', { gap: GAP.gap }))).toBeTruthy()
    expect(gap.view.queryByText(t('deciding.heading'))).toBeNull()
    // While one is being decided, the page says so beside the card.
    cleanup()
    const deciding = await arrived(TodayPage, snapshot({ ...waiting, gapFlags: [GAP], decision: { phase: 'running', trigger: 'gap_flag' } }))
    expect(deciding.view.getByText(t('deciding.heading'))).toBeTruthy()
    cleanup()
    const pause = { ...CREATED, id: 'change-2', kind: 'pause' as const, status: 'proposed' as const, changeReason: '用户这一周很忙。', proposal: null, confirmedAt: null }
    const paused = await arrived(TodayPage, snapshot({ ...waiting, pauseProposal: true, goalEvents: [pause, CREATED] }))
    expect(paused.view.getByText(t('pauseProposal.heading'))).toBeTruthy()
    expect(paused.view.queryByText(t('deciding.heading'))).toBeNull()
  })

  it('shows a suggested pause whose reason is no longer among the recorded changes', async () => {
    const { view, learning } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION, pauseProposal: true }))
    expect(view.getByText(t('pauseProposal.heading'))).toBeTruthy()
    expect(view.queryByText(t('paused.heading'))).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('pauseProposal.confirm') }))
    await settle()
    expect(learning.confirmGoal).toHaveBeenCalledOnce()
  })

  it('names the goal above the cards, and opens its page', async () => {
    const { view, navigation } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION }))
    fireEvent.click(view.getByRole('button', { name: GOAL.title }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('goal')
  })

  it('shows a request that failed until it is dismissed', async () => {
    const { view, learning } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'paused', goal: { ...GOAL, status: 'paused' } }))
    learning.resumeGoal.mockResolvedValueOnce({ ok: false, error: { code: 'learning/refused', message: 'The backend refused.', details: {} } })
    fireEvent.click(view.getByRole('button', { name: t('paused.resume') }))
    await settle()
    expect(view.getByRole('alert').textContent).toContain('The backend refused.')
    fireEvent.click(view.getByRole('button', { name: t('dialog.close') }))
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('offers a retry while the learning state cannot be reached', async () => {
    const b = bench()
    const [lost, , back] = b.follow(baseline(snapshot()), new Feed(), new Feed())
    const view = show(TodayPage, { ...common(b) })
    // While the first snapshot is on its way, the page says it is loading.
    expect(view.getByRole('status', { busy: true })).toBeTruthy()
    await settle()
    lost.end()
    await settle()
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('status.offline'))
    b.model.reconnect()
    back.push({ type: 'baseline', state: snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION }) })
    await settle()
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(ACTION.title)
  })
})
