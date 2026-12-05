// @vitest-environment jsdom
/**
 * The learning status column, the frame's right column that docks or overlays it, the recent-learning
 * region of the sidebar, and the control that opens the column on a narrow frame.
 */
import { cleanup, fireEvent } from '@testing-library/react'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it } from 'vitest'
import { LearningPanel } from '../src/client/LearningPanel.tsx'
import { RecentLearning } from '../src/client/RecentLearning.tsx'
import { DOCK_MIN_VIEWPORT, LearningRightbar } from '../src/client/Rightbar.tsx'
import { StatusColumnToggle } from '../src/client/StatusColumnToggle.tsx'
import { ACTION, BRANCH, CREATED, DIALOGUE, Feed, GAP, GOAL, IN_BRANCH, KNOWLEDGE, PASSED, PROPOSAL, STARTED, TIME, baseline, bench, common, ok, pathItem, redraw, settle, show, snapshot, t } from './bench.client.ts'

afterEach(cleanup)

const ON_SCREEN = SessionId('session-step')

/**
 * The frame's answers about which panel and which conversation are on screen. Each hook answers the one
 * question its surface asks; the real hooks' types are erased here, as the registry erases them.
 */
function frame(activePanelId: string | null, onScreen: SessionId | null = null, retained: { mainView?: number } = { mainView: 1 }) {
  return {
    usePanelInfo: ((selector: (info: { activePanelId: string | null }) => unknown) => selector({ activePanelId })) as never,
    useSessions: ((selector: (list: { byId: Record<string, { id: SessionId; retainedBy: { mainView?: number } }> }) => unknown) =>
      selector({ byId: onScreen === null ? {} : { [onScreen]: { id: onScreen, retainedBy: retained } } })) as never,
  }
}

/** A panel over a scripted backend that has brought the given state. */
async function column(state: ReturnType<typeof snapshot>, props: Record<string, unknown> = {}) {
  const b = bench()
  const [feed] = b.follow(baseline(state))
  const view = show(LearningPanel, { ...common(b), inConversation: false, onScreenSession: null, onToday: false, overlay: false, ...props })
  await settle()
  return { ...b, view, feed }
}

/** The goal with its step in progress and a path behind it. */
const IN_PROGRESS = { goal: GOAL, currentAction: STARTED, recommendedAction: null, path: [pathItem(1, ACTION.title, 'in_progress')], evidence: [PASSED] }

describe('the learning status column', () => {
  it('closes itself when it covers the conversation', async () => {
    const { view, model } = await column(snapshot(), { overlay: true })
    model.setOverlay(true)
    fireEvent.click(view.getByRole('button', { name: t('panel.close') }))
    expect(model.isOverlayOpen()).toBe(false)
    // Docked, it has no close control.
    cleanup()
    const docked = await column(snapshot(), { overlay: false })
    expect(docked.view.queryByRole('button', { name: t('panel.close') })).toBeNull()
  })

  it('says it is loading until the learning state arrives', async () => {
    const b = bench()
    b.follow(baseline(snapshot()))
    const view = show(LearningPanel, { ...common(b), inConversation: false, onScreenSession: null, onToday: false, overlay: false })
    expect(view.getByRole('status').textContent).toBe(t('status.loading'))
    await settle()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('explains the goal dialogue while no goal is written down', async () => {
    const { view, navigation } = await column(snapshot())
    expect(view.getByText(t('goal.none'))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('panel.goToday') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
    // On the Today page itself, there is nowhere to send the learner.
    cleanup()
    const today = await column(snapshot(), { onToday: true })
    expect(today.view.getByText(t('goal.none'))).toBeTruthy()
    expect(today.view.queryByRole('button', { name: t('panel.goToday') })).toBeNull()
  })

  it('sends the learner back to the goal dialogue, unless it is the conversation on screen', async () => {
    for (const kind of ['create', 'revise'] as const) {
      const { view, navigation } = await column(snapshot({ goal: null, state: 'exploring_goal', goalDialogue: { sessionId: DIALOGUE, kind } }))
      expect(view.getByText(t(kind === 'revise' ? 'explore.reviseHeading' : 'explore.createHeading'))).toBeTruthy()
      expect(view.getByText(t('explore.panelBody'))).toBeTruthy()
      fireEvent.click(view.getByRole('button', { name: t('explore.resume') }))
      expect(navigation.openSession).toHaveBeenCalledWith(DIALOGUE)
      cleanup()
    }
    // In the dialogue itself the column only says what the dialogue is for.
    const inside = await column(snapshot({ goal: null, state: 'exploring_goal', goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }), { inConversation: true, onScreenSession: DIALOGUE })
    expect(inside.view.getAllByText(t('explore.panelBody'))).toHaveLength(1)
    expect(inside.view.queryByRole('button', { name: t('explore.resume') })).toBeNull()
    // In another conversation, the way back is offered.
    cleanup()
    const elsewhere = await column(snapshot({ goal: null, state: 'exploring_goal', goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }), { inConversation: true, onScreenSession: ON_SCREEN })
    expect(elsewhere.view.getByRole('button', { name: t('explore.resume') })).toBeTruthy()
    // On the Today page the page itself sends the learner there.
    cleanup()
    const onToday = await column(snapshot({ goal: null, state: 'exploring_goal', goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }), { onToday: true })
    expect(onToday.view.queryByRole('button', { name: t('explore.resume') })).toBeNull()
    expect(onToday.view.queryByText(t('goal.none'))).toBeNull()
  })

  it('is where the learner answers what an agent proposed while in a conversation', async () => {
    const { view, learning, navigation } = await column(snapshot({ ...IN_PROGRESS, goalProposal: { ...PROPOSAL, kind: 'revise', changeReason: '只学读表' }, gapFlags: [GAP], pauseProposal: true, goalEvents: [{ ...CREATED, kind: 'pause', status: 'proposed', changeReason: '先停一停', proposal: null, confirmedAt: null }, CREATED] }), { inConversation: true })
    expect(view.getByText('只学读表')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('proposal.confirmRevise') }))
    await settle()
    expect(learning.confirmGoal).toHaveBeenCalledOnce()
    fireEvent.click(view.getByRole('button', { name: t('gap.accept') }))
    await settle()
    expect(learning.acceptGap).toHaveBeenCalledExactlyOnceWith(GAP.id)
    expect(view.getByText('先停一停')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('pauseProposal.decline') }))
    await settle()
    // The answer is read in the conversation of the step in progress.
    expect(learning.declineGoal).toHaveBeenCalledExactlyOnceWith('')
    expect(navigation.openSession).toHaveBeenCalledWith(ON_SCREEN)
  })

  it('sends the learner to the Today page when a decision waits elsewhere', async () => {
    const { view, navigation } = await column(snapshot({ ...IN_PROGRESS, gapFlags: [GAP], pauseProposal: true, goalProposal: PROPOSAL, goalEvents: [{ ...CREATED, kind: 'pause', status: 'proposed', proposal: null, confirmedAt: null }, CREATED] }))
    expect(view.getByText(t('panel.decide', { n: 3 }))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('panel.goToday') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
    // One waiting decision reads as one.
    cleanup()
    const one = await column(snapshot({ ...IN_PROGRESS, gapFlags: [GAP] }))
    expect(one.view.getByText(t('panel.decide', { n: 1 }))).toBeTruthy()
    // The goal dialogue on screen carries a proposal itself: the column does not count it.
    cleanup()
    const dialogue = await column(snapshot({ ...IN_PROGRESS, goalProposal: PROPOSAL, goalDialogue: { sessionId: DIALOGUE, kind: 'revise' } }), { onScreenSession: DIALOGUE })
    expect(dialogue.view.queryByText(t('panel.decide', { n: 1 }))).toBeNull()
    // In another conversation it does.
    cleanup()
    const elsewhere = await column(snapshot({ ...IN_PROGRESS, goalProposal: PROPOSAL, goalDialogue: { sessionId: DIALOGUE, kind: 'revise' } }), { onScreenSession: ON_SCREEN })
    expect(elsewhere.view.getByText(t('panel.decide', { n: 1 }))).toBeTruthy()
  })

  it('takes the learner’s refusal of what an agent proposed while in a conversation', async () => {
    const pause = { ...CREATED, id: 'change-2', kind: 'pause' as const, status: 'proposed' as const, changeReason: '先停一停', proposal: null, confirmedAt: null }
    const state = snapshot({ ...IN_PROGRESS, goalProposal: PROPOSAL, gapFlags: [GAP], pauseProposal: true, goalEvents: [pause, CREATED] })
    const { view, learning, navigation } = await column(state, { inConversation: true })
    fireEvent.click(view.getByRole('button', { name: t('proposal.decline') }))
    fireEvent.change(view.getByLabelText(t('proposal.declinePlaceholder')), { target: { value: '范围小一点' } })
    fireEvent.click(view.getByRole('button', { name: t('proposal.declineSend') }))
    await settle()
    expect(learning.declineGoal).toHaveBeenCalledExactlyOnceWith('范围小一点')
    expect(navigation.openSession).toHaveBeenCalledWith(ON_SCREEN)
    fireEvent.click(view.getByRole('button', { name: t('gap.dismiss') }))
    await settle()
    expect(learning.dismissGap).toHaveBeenCalledExactlyOnceWith(GAP.id)
    fireEvent.click(view.getByRole('button', { name: t('pauseProposal.confirm') }))
    await settle()
    expect(learning.confirmGoal).toHaveBeenCalledOnce()
  })

  it('goes nowhere when a declined pause has no conversation to be read in', async () => {
    // The pause is proposed but not written down yet, and no step is in progress: the card has no reason to show.
    const state = snapshot({ goal: GOAL, currentAction: null, recommendedAction: null, pauseProposal: true })
    const { view, learning, navigation } = await column(state, { inConversation: true })
    expect(view.getByText(t('pauseProposal.heading'))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('pauseProposal.decline') }))
    await settle()
    expect(learning.declineGoal).toHaveBeenCalledExactlyOnceWith('')
    expect(navigation.openSession).not.toHaveBeenCalled()
  })

  it('reports the decision beside the conversation it concerns', async () => {
    const running = await column(snapshot({ ...IN_PROGRESS, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'adjust' } }), { inConversation: true })
    expect(running.view.getByRole('status').textContent).toBe(t('deciding.heading'))
    cleanup()
    const failed = await column(snapshot({ ...IN_PROGRESS, state: 'blocked', decision: { phase: 'failed', trigger: 'adjust', error: 'x' } }), { inConversation: true })
    expect(failed.view.getByText(t('blocked.heading'))).toBeTruthy()
    expect(failed.view.getByText(t('blocked.hint'))).toBeTruthy()
    fireEvent.click(failed.view.getByRole('button', { name: t('blocked.retry') }))
    await settle()
    expect(failed.learning.retryDecision).toHaveBeenCalledOnce()
  })

  it('shows the step on screen, what it still needs, and how to finish it', async () => {
    const { view, learning, navigation } = await column(snapshot(IN_PROGRESS), { inConversation: true, onScreenSession: ON_SCREEN })
    expect(view.getByText(t('panel.currentAction'))).toBeTruthy()
    expect(view.getByRole('heading', { level: 3 }).textContent).toBe(STARTED.title)
    expect(view.getByText(STARTED.description)).toBeTruthy()
    expect(view.getByText(ACTION.successCriteria[0]!).textContent).toContain(t('panel.criterionCovered'))
    expect(view.getByText(ACTION.successCriteria[1]!).textContent).toContain(t('panel.criterionPending'))
    // A verification that starts takes the learner back to the conversation.
    learning.requestComplete.mockResolvedValueOnce(ok({ kind: 'verify', pendingCriteria: [1], sessionId: ON_SCREEN }))
    fireEvent.click(view.getByRole('button', { name: t('panel.complete') }))
    await settle()
    expect(learning.requestComplete).toHaveBeenCalledOnce()
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
    // Beside the conversation that just finished a step, the column says what became of it.
    cleanup()
    const finished = await column(snapshot({
      goal: GOAL, currentAction: null, recommendedAction: { ...ACTION, id: ACTION.id, sequence: 2, title: '练一道题' },
      recentActions: [{ ...STARTED, status: 'completed' }], lastCompleted: { actionId: STARTED.id, title: STARTED.title, completedAt: TIME },
    }), { inConversation: true, onScreenSession: ON_SCREEN })
    expect(finished.view.getByText(t('panel.completed', { title: STARTED.title }))).toBeTruthy()
    expect(finished.view.getByText(t('panel.nextAction'))).toBeTruthy()
    expect(finished.view.queryByRole('button', { name: t('panel.complete') })).toBeNull()
  })

  it('sends the learner to the Today page for the step waiting to start', async () => {
    const { view, navigation } = await column(snapshot({ goal: GOAL, recommendedAction: ACTION }))
    expect(view.getByText(t('panel.nextAction'))).toBeTruthy()
    expect(view.queryByText(t('panel.noAction'))).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('panel.goToday') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
    // With no step at all, the column says so and offers nothing.
    cleanup()
    const none = await column(snapshot({ goal: GOAL }))
    expect(none.view.getByText(t('panel.noAction'))).toBeTruthy()
    expect(none.view.queryByRole('button', { name: t('panel.goToday') })).toBeNull()
  })

  it('says a verification waits, and names the branch the step sits in', async () => {
    const { view, learning } = await column(snapshot({
      ...IN_PROGRESS, currentAction: { ...IN_BRANCH, status: 'awaiting_verification' }, state: 'awaiting_verification', branchStack: [BRANCH], verification: { actionId: IN_BRANCH.id, pendingCriteria: [0, 1] },
    }), { inConversation: true })
    expect(view.getByText(t('progress.verifyingBody', { n: 2 }))).toBeTruthy()
    expect(view.queryByRole('button', { name: t('panel.complete') })).toBeNull()
    expect(view.getByText(t('panel.branchGap', { gap: BRANCH.knowledgeGap }))).toBeTruthy()
    expect(view.getByText(t('panel.branchExit', { condition: BRANCH.exitCondition }))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('panel.returnMainline') }))
    fireEvent.click(view.getAllByRole('button', { name: t('panel.returnConfirm') })[1]!)
    await settle()
    expect(learning.returnToMainline).toHaveBeenCalledOnce()
    // A step whose branch is no longer listed has no branch card.
    cleanup()
    const gone = await column(snapshot({ ...IN_PROGRESS, currentAction: IN_BRANCH }), { inConversation: true })
    expect(gone.view.queryByText(t('panel.branchGap', { gap: BRANCH.knowledgeGap }))).toBeNull()
    expect(gone.view.getByText(t('panel.path'))).toBeTruthy()
  })

  it('walks the path and lists the knowledge of a goal that has both', async () => {
    const path = Array.from({ length: 10 }, (_, index) => pathItem(index + 1, `第 ${index + 1} 步`, index === 9 ? 'in_progress' : index === 4 ? 'paused' : index === 3 ? 'replaced' : 'completed'))
    const { view } = await column(snapshot({ goal: GOAL, currentAction: STARTED, path, knowledge: [KNOWLEDGE] }))
    expect(view.getByText(t('path.more', { n: 2 }))).toBeTruthy()
    expect(view.getByText('第 3 步')).toBeTruthy()
    expect(view.queryByText('第 2 步')).toBeNull()
    expect(view.getByText(t('path.paused'))).toBeTruthy()
    expect(view.getByText(t('path.skipped'))).toBeTruthy()
    expect(view.queryByText(t('path.verifying'))).toBeNull()
    expect(view.getByText(t('mastery.developing'))).toBeTruthy()
    expect(view.getByText(t('panel.tip'))).toBeTruthy()
    expect(view.queryByText(t('panel.pathEmpty'))).toBeNull()
  })
})

describe('the frame’s right column', () => {
  const wide = { width: 320, viewportWidth: DOCK_MIN_VIEWPORT, canShow: true }

  /** Occupy the right column over a scripted backend that has brought the given state. */
  type Geometry = Record<string, unknown>
  async function occupied(
    state: ReturnType<typeof snapshot>, geometry: Geometry = {}, onScreen: SessionId | null = null,
    activePanelId: string | null = null, retained: { mainView?: number } = { mainView: 1 },
  ) {
    const b = bench()
    const [feed] = b.follow(baseline(state))
    const props = { ...common(b), ...frame(activePanelId, onScreen, retained), ...wide, ...geometry }
    const view = show(LearningRightbar, props)
    await settle()
    return {
      ...b, view, feed,
      again: (geometry: Geometry) => { redraw(view, LearningRightbar, { ...props, ...geometry }) },
    }
  }

  it('reads a session row that says nothing about the main view as no conversation on screen', async () => {
    const justFinished = snapshot({
      goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: { ...ACTION, id: ACTION.id, sequence: 2, title: '练一道题' },
      recentActions: [{ ...STARTED, status: 'completed' }], lastCompleted: { actionId: STARTED.id, title: STARTED.title, completedAt: TIME },
    })
    // Beside the conversation that just finished a step, the column says what became of it.
    const there = await occupied(justFinished, {}, ON_SCREEN, null)
    expect(there.view.getByText(t('panel.completed', { title: STARTED.title }))).toBeTruthy()
    cleanup()
    // A session row that does not say it fills the main view is not the conversation on screen.
    const elsewhere = await occupied(justFinished, {}, ON_SCREEN, null, {})
    expect(elsewhere.view.queryByText(t('panel.completed', { title: STARTED.title }))).toBeNull()
  })

  it('stays out of the frame while there is no goal to show', async () => {
    const b = bench()
    b.follow(baseline(snapshot()))
    const view = show(LearningRightbar, { ...common(b), ...frame(null), ...wide })
    expect(view.container.innerHTML).toBe('')
    await settle()
    expect(view.container.innerHTML).toBe('')
    // The frame is asked about its room either way, and nothing is shown in it.
    expect(b.model.getSnapshot().dockable).toBe(true)
    expect(b.navigation.showColumn).not.toHaveBeenCalled()
    expect(b.navigation.hideColumn).not.toHaveBeenCalled()
  })

  it('docks beside the conversation when the frame is wide enough', async () => {
    const { view, navigation } = await occupied(snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }))
    const column = view.getByText(t('panel.heading')).closest('[data-learning-column]')
    expect(column?.getAttribute('data-learning-column')).toBe('docked')
    expect(column?.getAttribute('style')).toContain('width: 320px')
    expect(navigation.showColumn).toHaveBeenCalledWith(true, false)
    view.unmount()
    expect(navigation.hideColumn).toHaveBeenCalledOnce()
  })

  it('covers the conversation when the learner opens it on a narrow frame, and closes once there is room', async () => {
    const narrow = { viewportWidth: DOCK_MIN_VIEWPORT - 1 }
    const { view, model, navigation, again } = await occupied(snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }), narrow)
    expect(view.container.innerHTML).toBe('')
    expect(model.getSnapshot().dockable).toBe(false)
    model.setOverlay(true)
    await settle()
    const column = view.getByText(t('panel.heading')).closest('[data-learning-column]')
    expect(column?.getAttribute('data-learning-column')).toBe('overlay')
    expect(navigation.showColumn).toHaveBeenLastCalledWith(false, true)
    // The column closes from its own control.
    fireEvent.click(view.getByRole('button', { name: t('panel.close') }))
    await settle()
    expect(model.isOverlayOpen()).toBe(false)
    expect(navigation.hideColumn).toHaveBeenCalledOnce()
    // An overlay left open has no meaning once the frame grows enough to dock.
    model.setOverlay(true)
    await settle()
    again({ viewportWidth: DOCK_MIN_VIEWPORT })
    expect(model.isOverlayOpen()).toBe(false)
    expect(view.getByText(t('panel.heading')).closest('[data-learning-column]')?.getAttribute('data-learning-column')).toBe('docked')
  })

  it('keeps out of a frame that cannot show a column at all', async () => {
    const { view, navigation, model } = await occupied(snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }), { canShow: false })
    expect(view.container.innerHTML).toBe('')
    expect(model.getSnapshot().dockable).toBe(false)
    expect(navigation.showColumn).not.toHaveBeenCalled()
  })

  it('tells the panel which conversation and which page are on screen', async () => {
    // A conversation on screen: the column carries the step's controls.
    const conversation = await occupied(snapshot({ goal: GOAL, state: 'action_in_progress', currentAction: STARTED }), {}, ON_SCREEN)
    expect(conversation.view.getByRole('button', { name: t('panel.complete') })).toBeTruthy()
    // The Today page on screen: it carries the decisions itself, so the column sends nobody anywhere.
    cleanup()
    const page = await occupied(snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }), {}, null, 'today')
    expect(page.view.getByText(t('panel.nextAction'))).toBeTruthy()
    expect(page.view.queryByRole('button', { name: t('panel.goToday') })).toBeNull()
  })
})

describe('the recent-learning region', () => {
  const scroller = { useSectionScroller: (() => ({ bindScrollerRef: () => {} })) as never }
  const rows = [
    { ...STARTED, id: 'row-1' as typeof ACTION.id, title: '读懂一张表', status: 'in_progress' as const },
    { ...STARTED, id: 'row-2' as typeof ACTION.id, title: '补课：DataFrame 是什么', status: 'completed' as const, sessionId: SessionId('session-2') },
    { ...STARTED, id: 'row-3' as typeof ACTION.id, title: '练一道题', status: 'paused' as const, sessionId: SessionId('session-3') },
    { ...STARTED, id: 'row-4' as typeof ACTION.id, title: '读进一个真实文件', status: 'replaced' as const, sessionId: SessionId('session-4') },
    { ...STARTED, id: 'row-5' as typeof ACTION.id, title: '再练一道题', status: 'awaiting_verification' as const, sessionId: SessionId('session-5') },
    { ...ACTION, id: 'row-6' as typeof ACTION.id, title: '没有对话的一步', status: 'recommended' as const },
  ]

  /** The sidebar's region over a scripted backend. */
  async function region(
    wide: boolean, state: ReturnType<typeof snapshot> = snapshot({ recentActions: rows }), onScreen: SessionId | null = null,
    retained: { mainView?: number } = { mainView: 1 },
  ) {
    const b = bench()
    const [feed] = b.follow(baseline(state))
    const view = show(RecentLearning, { ...common(b), ...scroller, ...frame(null, onScreen, retained), wide })
    await settle()
    return { ...b, view, feed }
  }

  it('lists the learning conversations with how each step stands, newest first', async () => {
    const { view, navigation } = await region(true, snapshot({ recentActions: rows }), ON_SCREEN)
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe(t('recent.title'))
    const buttons = view.getAllByRole('button')
    expect(buttons.map(button => button.textContent)).toEqual([
      '读懂一张表' + t('status.in_progress'), '补课：DataFrame 是什么' + t('status.completed'), '练一道题' + t('status.paused'),
      '读进一个真实文件' + t('status.replaced'), '再练一道题' + t('status.awaiting_verification'),
    ])
    expect(buttons[0]?.getAttribute('aria-current')).toBe('true')
    expect(buttons[1]?.getAttribute('aria-current')).toBeNull()
    fireEvent.click(buttons[1]!)
    expect(navigation.openSession).toHaveBeenCalledWith('session-2')
  })

  it('says there is nothing yet, and says it is loading', async () => {
    const { view } = await region(true, snapshot())
    expect(view.getByText(t('recent.empty'))).toBeTruthy()
    // While the state is on its way, the region is busy instead.
    const b = bench()
    b.follow(new Feed())
    const loading = show(RecentLearning, { ...common(b), ...scroller, ...frame(null), wide: true })
    expect(loading.getByRole('status')).toBeTruthy()
    expect(loading.container.innerHTML).not.toContain(t('recent.empty'))
  })

  it('keeps the first few conversations as icons in the collapsed sidebar', async () => {
    const { view, navigation } = await region(false, snapshot({ recentActions: rows }), rows[2]!.sessionId)
    const icons = view.getAllByRole('button')
    expect(icons).toHaveLength(4)
    // The conversation on screen is the one marked.
    expect(icons.map(icon => icon.getAttribute('aria-current'))).toEqual([null, null, 'true', null])
    expect(icons.map(icon => icon.getAttribute('aria-label'))).toEqual(rows.slice(0, 4).map(row => t('recent.open', { title: row.title })))
    expect(view.queryByRole('heading')).toBeNull()
    fireEvent.click(icons[3]!)
    expect(navigation.openSession).toHaveBeenCalledWith('session-4')
    // A session row that does not say it fills the main view marks no icon.
    cleanup()
    const unnamed = await region(false, snapshot({ recentActions: rows }), ON_SCREEN, {})
    expect(unnamed.view.getAllByRole('button').map(icon => icon.getAttribute('aria-current'))).toEqual([null, null, null, null])
  })
})

describe('the control that opens the status column on a narrow frame', () => {
  const stepInProgress = () => baseline(snapshot({ goal: GOAL, state: 'action_in_progress', currentAction: STARTED }))

  it('renders nothing where the column docks, or has nothing to show', async () => {
    const docked = bench()
    docked.follow(stepInProgress())
    const whereItDocks = show(StatusColumnToggle, { ...common(docked) })
    await settle()
    expect(whereItDocks.container.innerHTML).toBe('')
    const fresh = bench()
    fresh.follow(baseline(snapshot()))
    const nothing = show(StatusColumnToggle, { ...common(fresh) })
    await settle()
    await settle()
    expect(nothing.container.innerHTML).toBe('')
  })

  it('opens the column over the conversation', async () => {
    const b = bench()
    b.follow(stepInProgress())
    const view = show(StatusColumnToggle, { ...common(b) })
    await settle()
    b.model.reportDockable(false)
    await settle()
    fireEvent.click(view.getByRole('button', { name: t('panel.show') }))
    expect(b.model.isOverlayOpen()).toBe(true)
  })
})
