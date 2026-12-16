// @vitest-environment jsdom
/**
 * The learning status column, the frame's right column that docks or overlays it, the recent-learning
 * region of the sidebar, and the control that opens the column on a narrow frame.
 */
import { act, cleanup, fireEvent, within } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { KnowledgeId, LearningAction } from '@deepseek-ai/dsh-learning/types'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it } from 'vitest'
import { LearningPanel } from '../src/client/LearningPanel.tsx'
import { RecentLearning } from '../src/client/RecentLearning.tsx'
import { DOCK_MIN_VIEWPORT, LearningRightbar } from '../src/client/Rightbar.tsx'
import { StatusColumnToggle } from '../src/client/StatusColumnToggle.tsx'
import {
  ACTION, BRANCH, DIALOGUE, Feed, GAP, GOAL, IN_BRANCH, KNOWLEDGE, PASSED, PROPOSAL, STARTED, TIME,
  baseline, bench, common, pathItem, redraw, refused, settle, show, snapshot, t,
} from './bench.client.ts'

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

/** The column's content over a scripted backend that has brought the given state. */
async function column(state: ReturnType<typeof snapshot>, props: Record<string, unknown> = {}) {
  const b = bench()
  const [feed] = b.follow(baseline(state))
  const view = show(LearningPanel, { ...common(b), inConversation: false, overlay: false, ...props })
  await settle()
  return { ...b, view, feed }
}

/** The goal with its step in progress and a path behind it. */
const IN_PROGRESS = { goal: GOAL, currentAction: STARTED, recommendedAction: null, path: [pathItem(1, ACTION.title, 'in_progress')], evidence: [PASSED] }

describe('the learning status column', () => {
  it('stops covering the conversation once a link of the column takes the learner on', async () => {
    const walked = [pathItem(1, '读懂一张表', 'completed', 0, SessionId('session-done'))]
    const { view, model, navigation } = await column(snapshot({ ...IN_PROGRESS, path: walked }), { overlay: true })
    model.setOverlay(true)
    expect(model.getSnapshot().overlayOpen).toBe(true)
    fireEvent.click(view.getByRole('button', { name: new RegExp(GOAL.title) }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('goal')
    expect(model.getSnapshot().overlayOpen).toBe(false)
    // The same for a conversation opened from a step's row on the path.
    model.setOverlay(true)
    fireEvent.click(within(view.getByRole('region', { name: t('panel.path') })).getAllByRole('button')[0]!)
    expect(navigation.openSession).toHaveBeenCalledWith(SessionId('session-done'))
    expect(model.getSnapshot().overlayOpen).toBe(false)
  })

  it('closes itself when it covers the conversation', async () => {
    const { view, model } = await column(snapshot(), { overlay: true })
    model.setOverlay(true)
    fireEvent.click(view.getByRole('button', { name: t('panel.close') }))
    expect(model.getSnapshot().overlayOpen).toBe(false)
    // Docked, it has no close control.
    cleanup()
    const docked = await column(snapshot(), { overlay: false })
    expect(docked.view.queryByRole('button', { name: t('panel.close') })).toBeNull()
  })

  it('closes from Escape while it covers the conversation, and answers no other Escape', async () => {
    const { view, model } = await column(snapshot(), { overlay: true })
    model.setOverlay(true)
    // Over the conversation the column is a modal dialog, named by its heading.
    const dialog = view.getByRole('dialog', { name: t('panel.heading') })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    // An Escape a control already handled, or one pressed with a modifier, is not the column’s to answer.
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    handled.preventDefault()
    document.dispatchEvent(handled)
    fireEvent.keyDown(document, { key: 'Escape', ctrlKey: true })
    fireEvent.keyDown(document, { key: 'Escape', shiftKey: true })
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(model.getSnapshot().overlayOpen).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(model.getSnapshot().overlayOpen).toBe(false)
    cleanup()
    // Docked, the column is no dialog, and takes no Escape.
    const docked = await column(snapshot(), { overlay: false })
    expect(docked.view.queryByRole('dialog')).toBeNull()
    docked.model.setOverlay(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(docked.model.getSnapshot().overlayOpen).toBe(true)
  })

  it('says it is loading until the learning state arrives', async () => {
    const b = bench()
    b.follow(baseline(snapshot()))
    const view = show(LearningPanel, { ...common(b), inConversation: false, overlay: false })
    expect(view.getByRole('status').textContent).toBe(t('status.loading'))
    await settle()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('keeps to where the learner stands: the goal in a line, the steps walked, and the knowledge, with nothing of the flow to press', async () => {
    const { view, navigation } = await column(snapshot({
      ...IN_PROGRESS, knowledge: [KNOWLEDGE], gapFlags: [GAP], branchStack: [BRANCH],
      goalProposal: { ...PROPOSAL, kind: 'revise', changeReason: '只学读表' }, pauseProposal: true,
      decision: { phase: 'failed', trigger: 'action_completed', error: '模型没有提交下一步。' },
    }))
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe(t('panel.heading'))
    // The goal in one line, with how many steps are done; it opens its page.
    const goal = view.getByRole('button', { name: new RegExp(GOAL.title) })
    expect(goal.textContent).toBe(`${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 0 })}`)
    fireEvent.click(goal)
    expect(navigation.selectPanel).toHaveBeenCalledWith('goal')
    // Two lists under it, a line each.
    expect(within(view.getByRole('region', { name: t('panel.path') })).getAllByRole('listitem')).toHaveLength(1)
    expect(within(view.getByRole('region', { name: t('panel.mastery') })).getAllByRole('listitem')).toHaveLength(1)
    // Nothing of the flow is here: no size to start, no way to finish the step or to leave a branch, no answer to
    // a proposal or a gap, no retry.
    const gone = [
      t('panel.complete'), t('panel.finishEarly'), t('panel.returnMainline'), t('blocked.retry'), t('offer.start'), t('action.start'),
      t('gap.accept'), t('gap.dismiss'), t('proposal.confirmRevise'), t('proposal.decline'), t('paused.resume'), t('offer.another'),
    ]
    for (const name of gone) expect(view.queryByRole('button', { name }), name).toBeNull()
    expect(view.getAllByRole('button')).toHaveLength(1)
    // Nor the step's text: what it is, what it asks of the learner, and what it takes to call it done.
    const said = view.container.textContent ?? ''
    for (const text of [STARTED.description, STARTED.summary, ...STARTED.tasks, ...STARTED.successCriteria, BRANCH.exitCondition, '只学读表']) {
      expect(said.includes(text), text).toBe(false)
    }
  })

  it('opens the conversation of a step that kept one from its row on the path, and of no other', async () => {
    const walked = [
      pathItem(1, '读懂一张表', 'completed', 0, SessionId('session-done')),
      pathItem(2, '练一道题', 'replaced'),
      pathItem(3, '再练一道题', 'paused', 1, SessionId('session-aside')),
    ]
    const { view, navigation } = await column(snapshot({ ...IN_PROGRESS, path: walked }))
    const rows = within(view.getByRole('region', { name: t('panel.path') })).getAllByRole('listitem')
    expect(rows.map(row => row.getAttribute('data-state'))).toEqual(['done', 'skipped', 'paused'])
    // A step that never opened a conversation, or whose conversation was deleted, only reads.
    expect(within(rows[1]!).queryByRole('button')).toBeNull()
    expect(rows[1]!.textContent).toContain(t('status.replaced'))
    const first = within(rows[0]!).getByRole('button')
    expect(first.textContent).toBe('读懂一张表')
    expect(first.getAttribute('title')).toBe(t('recent.open', { title: '读懂一张表' }))
    fireEvent.click(first)
    expect(navigation.openSession).toHaveBeenCalledWith('session-done')
    // A step inside a branch begins at the same line as the others; the step where the branch begins names it.
    fireEvent.click(within(rows[2]!).getByRole('button'))
    expect(navigation.openSession).toHaveBeenCalledWith('session-aside')
    expect(rows[2]!.hasAttribute('data-branch')).toBe(true)
    expect(within(rows[2]!).getByText(t('panel.branchTag'))).toBeTruthy()
    expect(rows[0]!.hasAttribute('data-branch')).toBe(false)
    expect(rows[2]!.style.getPropertyValue('--path-depth')).toBe('')
  })

  it('keeps the last eight steps and six knowledge items, and says how many more there are', async () => {
    const path = Array.from({ length: 10 }, (_value, index) => pathItem(index + 1, `第 ${index + 1} 步`, index === 9 ? 'in_progress' : 'completed'))
    const knowledge = Array.from({ length: 7 }, (_value, index) =>
      ({ ...KNOWLEDGE, id: brandString<KnowledgeId>(`knowledge-${index}`), concept: `概念 ${index + 1}` }))
    const { view } = await column(snapshot({ ...IN_PROGRESS, path, knowledge }))
    const walked = view.getByRole('region', { name: t('panel.path') })
    expect(within(walked).getAllByRole('listitem')).toHaveLength(8)
    expect(within(walked).getByText(t('path.more', { n: 2 }))).toBeTruthy()
    // The three parts of the column, in order.
    expect(view.getAllByRole('region').map(region => region.getAttribute('aria-label'))).toEqual([t('panel.path'), t('panel.mastery')])
    expect(within(view.getByRole('region', { name: t('panel.mastery') })).getAllByRole('listitem')).toHaveLength(6)
    expect(view.getByText(t('panel.masteryMore', { n: 1 }))).toBeTruthy()
    // A knowledge item nothing was ever recorded against is not listed here.
    expect(view.queryByText('概念 7')).toBeNull()
    cleanup()
    const none = await column(snapshot({ ...IN_PROGRESS, knowledge: [{ ...KNOWLEDGE, mastery: 'unknown' }] }))
    expect(none.view.queryByRole('region', { name: t('panel.mastery') })).toBeNull()
  })

  it('leaves the path and the knowledge to the Goal page while that page is on screen', async () => {
    const { view } = await column(snapshot({ ...IN_PROGRESS, knowledge: [KNOWLEDGE] }), { onGoal: true })
    expect(view.getByRole('button', { name: new RegExp(GOAL.title) })).toBeTruthy()
    expect(view.queryByRole('region')).toBeNull()
  })

  it('says nothing where there is no goal yet', async () => {
    const { view } = await column(snapshot())
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe(t('panel.heading'))
    expect(view.queryByRole('region')).toBeNull()
    expect(view.queryByRole('button')).toBeNull()
  })

  it('says a paused goal beside its name', async () => {
    const { view } = await column(snapshot({ ...IN_PROGRESS, goal: { ...GOAL, status: 'paused' }, state: 'paused' }))
    expect(view.getByRole('button', { name: new RegExp(GOAL.title) }).textContent).toBe(
      `${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 0 })}${t('goal.status.paused')}`,
    )
  })

  it('says a request that failed in a conversation, where its action was taken, and nowhere else', async () => {
    const b = bench()
    b.follow(baseline(snapshot({ ...IN_PROGRESS, gapFlags: [GAP] })))
    b.learning.dismissGap.mockResolvedValueOnce(refused('learning/gap-unknown', 'The gateway did not answer.'))
    const props = { ...common(b), inConversation: true, overlay: false }
    const view = show(LearningPanel, props)
    await settle()
    expect(view.queryByRole('alert')).toBeNull()
    await act(async () => { await b.face.dismissGap(GAP.id) })
    await settle()
    expect(view.getByRole('alert').textContent).toContain('The gateway did not answer.')
    // The Today page and the Goal page say a failure of their own; the column beside them does not say it twice.
    redraw(view, LearningPanel, { ...props, inConversation: false })
    expect(view.queryByRole('alert')).toBeNull()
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

  it('shows the goal whatever conversation is on screen, a session row that says nothing about the main view included', async () => {
    const justFinished = snapshot({
      goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: { ...ACTION, id: ACTION.id, sequence: 2, title: '练一道题' },
      recentActions: [{ ...STARTED, status: 'completed' }], lastCompleted: { actionId: STARTED.id, title: STARTED.title, completedAt: TIME },
    })
    // The column keeps to where the learner stands; which conversation fills the main column changes nothing in it.
    const there = await occupied(justFinished, {}, ON_SCREEN, null)
    expect(there.view.getByRole('button', { name: new RegExp(GOAL.title) })).toBeTruthy()
    cleanup()
    const elsewhere = await occupied(justFinished, {}, ON_SCREEN, null, {})
    expect(elsewhere.view.getByRole('button', { name: new RegExp(GOAL.title) })).toBeTruthy()
    expect(elsewhere.view.getAllByRole('button')).toHaveLength(1)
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
    expect(model.getSnapshot().overlayOpen).toBe(false)
    // An overlay left open has no meaning once the frame grows enough to dock.
    model.setOverlay(true)
    await settle()
    again({ viewportWidth: DOCK_MIN_VIEWPORT })
    expect(model.getSnapshot().overlayOpen).toBe(false)
    expect(view.getByText(t('panel.heading')).closest('[data-learning-column]')?.getAttribute('data-learning-column')).toBe('docked')
  })

  it('gives Escape to the column that covers the conversation, and the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    const { view, model, navigation } = await occupied(
      snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }), { viewportWidth: DOCK_MIN_VIEWPORT - 1 },
    )
    opener.focus()
    act(() => { model.setOverlay(true) })
    await settle()
    // The focus went into the column, to its close control.
    expect(document.activeElement).toBe(view.getByRole('button', { name: t('panel.close') }))
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(model.getSnapshot().overlayOpen).toBe(false)
    expect(view.container.innerHTML).toBe('')
    expect(navigation.hideColumn).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('keeps out of a frame that cannot show a column at all', async () => {
    const { view, navigation, model } = await occupied(snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }), { canShow: false })
    expect(view.container.innerHTML).toBe('')
    expect(model.getSnapshot().dockable).toBe(false)
    expect(navigation.showColumn).not.toHaveBeenCalled()
  })

  it('leaves the path and the knowledge to the Goal page while that page is on screen', async () => {
    const walked = snapshot({ ...IN_PROGRESS, state: 'action_in_progress', knowledge: [KNOWLEDGE] })
    const beside = await occupied(walked, {}, ON_SCREEN)
    expect(beside.view.getByRole('region', { name: t('panel.path') })).toBeTruthy()
    expect(beside.view.getByRole('region', { name: t('panel.mastery') })).toBeTruthy()
    cleanup()
    const onGoal = await occupied(walked, {}, null, 'goal')
    expect(onGoal.view.queryByRole('region')).toBeNull()
    expect(onGoal.view.getByRole('button', { name: new RegExp(GOAL.title) })).toBeTruthy()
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
    // A step set aside while it ran has no end time; one a backup restored may have no start time either.
    { ...STARTED, id: 'row-7' as typeof ACTION.id, title: '搁置的一步', status: 'paused' as const, completedAt: null, sessionId: SessionId('session-7') },
    { ...STARTED, id: 'row-8' as typeof ACTION.id, title: '恢复回来的一步', status: 'completed' as const, startedAt: null, completedAt: null, sessionId: SessionId('session-8') },
    { ...ACTION, id: 'row-6' as typeof ACTION.id, title: '没有对话的一步', status: 'recommended' as const },
  ]

  /** The sidebar's region over a scripted backend, on a frame that can dock the status column unless told otherwise. */
  async function region(
    wide: boolean, state: ReturnType<typeof snapshot> = snapshot({ recentActions: rows }), onScreen: SessionId | null = null,
    retained: { mainView?: number } = { mainView: 1 }, onConversation = true,
  ) {
    const b = bench()
    b.model.reportConversation(onConversation)
    const [feed] = b.follow(baseline(state))
    const view = show(RecentLearning, { ...common(b), ...scroller, ...frame(null, onScreen, retained), wide })
    await settle()
    return { ...b, view, feed }
  }

  it('lists the learning conversations with how each step stands and when, newest first', async () => {
    const { view, navigation } = await region(true, snapshot({ goal: GOAL, currentAction: STARTED, recentActions: rows }), ON_SCREEN)
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe(t('recent.title'))
    const list = view.getByRole('list')
    const buttons = within(list).getAllByRole('button')
    expect(buttons.map(button => within(button).getByText(/^(读|补|练|再|搁|恢)/).textContent)).toEqual([
      '读懂一张表', '补课：DataFrame 是什么', '练一道题', '读进一个真实文件', '再练一道题', '搁置的一步', '恢复回来的一步',
    ])
    expect(buttons.map(button => button.getAttribute('data-state')))
      .toEqual(['in_progress', 'completed', 'paused', 'replaced', 'awaiting_verification', 'paused', 'completed'])
    // Each row says how its step stands, and when it was last touched.
    for (const [index, row] of rows.slice(0, buttons.length).entries()) {
      const state = within(buttons[index]!).getByText(t(`status.${row.status}`))
      const time = state.nextElementSibling
      expect(time?.textContent).not.toBe('')
    }
    expect(buttons[0]?.getAttribute('aria-current')).toBe('true')
    expect(buttons[1]?.getAttribute('aria-current')).toBeNull()
    // How the step stands and when sit together under the title, which keeps the whole line above them.
    const standing = within(buttons[0]!).getByText(t('status.in_progress'))
    expect(standing.parentElement?.children).toHaveLength(2)
    expect(standing.parentElement?.previousElementSibling).toBe(within(buttons[0]!).getByText(/^(读|补|练|再|搁|恢)/))
    fireEvent.click(buttons[1]!)
    expect(navigation.openSession).toHaveBeenCalledWith('session-2')
  })

  it('lets the learner pick conversations under the way into managing, and deletes them together after one confirmation', async () => {
    const state = snapshot({ goal: GOAL, currentAction: STARTED, recentActions: rows })
    const { view, learning, feed, navigation } = await region(true, state, rows[2]!.sessionId)
    const manage = (): HTMLElement => view.getByRole('button', { name: t('recent.manage') })
    const remove = (): HTMLElement => view.getByRole('button', { name: t('recent.deleteSelected') })
    const pick = (): HTMLElement => view.getByRole('checkbox', { name: '补课：DataFrame 是什么' })
    // The browser keeps the code written on the cards of two conversations.
    localStorage.setItem('nstep.learning.code-draft.v1.session-2.call-9', 'print(1)')
    localStorage.setItem('nstep.learning.code-draft.v1.session-3.call-9', 'print(2)')
    // Managing turns every row into a checkbox that keeps saying how its step stands.
    fireEvent.click(manage())
    expect(view.getAllByRole('checkbox', { checked: false })).toHaveLength(7)
    expect(view.queryByRole('list')?.querySelectorAll('button')).toHaveLength(0)
    expect(within(view.getAllByRole('checkbox', { checked: false })[1]!.closest('li')!).getByText(t('status.completed'))).toBeTruthy()
    // Nothing is picked: the deletion waits.
    expect(remove().hasAttribute('disabled')).toBe(true)
    fireEvent.click(pick())
    expect((pick() as HTMLInputElement).checked).toBe(true)
    expect(remove().hasAttribute('disabled')).toBe(false)
    // A pick taken back leaves nothing picked.
    fireEvent.click(pick())
    expect((pick() as HTMLInputElement).checked).toBe(false)
    expect(remove().hasAttribute('disabled')).toBe(true)
    fireEvent.click(pick())
    // Leaving gives the list back as it was, with nothing picked.
    fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
    expect(view.queryByRole('checkbox')).toBeNull()
    fireEvent.click(manage())
    expect(view.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
    fireEvent.click(pick())
    fireEvent.click(remove())
    // The confirmation says what goes and what stays.
    const dialog = view.getByRole('dialog')
    expect(within(dialog).getByText(t('recent.deleteConfirmTitle'))).toBeTruthy()
    expect(within(dialog).getByText(t('recent.deleteConfirmBody'))).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: t('dialog.cancel') }))
    expect(view.queryByRole('dialog')).toBeNull()
    expect(learning.deleteConversations).not.toHaveBeenCalled()
    fireEvent.click(remove())
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('recent.deleteConfirm') }))
    await settle()
    expect(learning.deleteConversations).toHaveBeenCalledTimes(1)
    expect(learning.deleteConversations).toHaveBeenCalledWith(['row-2'])
    // The code the browser kept for the cards of that conversation goes with it, and only that.
    expect(localStorage.getItem('nstep.learning.code-draft.v1.session-2.call-9')).toBeNull()
    expect(localStorage.getItem('nstep.learning.code-draft.v1.session-3.call-9')).toBe('print(2)')
    localStorage.removeItem('nstep.learning.code-draft.v1.session-3.call-9')
    // Out of managing; the conversation that was on screen was not the one deleted.
    expect(view.queryByRole('checkbox')).toBeNull()
    expect(manage()).toBeTruthy()
    expect(navigation.selectPanel).not.toHaveBeenCalled()
    // What the backend then lists has the conversation no more.
    feed.push({ type: 'changed', state: { ...state, recentActions: rows.filter(row => row.id !== 'row-2') } })
    await settle()
    expect(view.queryByText('补课：DataFrame 是什么')).toBeNull()
  })

  it('closes the confirmation from its corner without deleting anything', async () => {
    const { view, learning } = await region(true, snapshot({ recentActions: rows }), ON_SCREEN)
    fireEvent.click(view.getByRole('button', { name: t('recent.manage') }))
    fireEvent.click(view.getByRole('checkbox', { name: '练一道题' }))
    fireEvent.click(view.getByRole('button', { name: t('recent.deleteSelected') }))
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('dialog.close') }))
    await settle()
    expect(view.queryByText(t('recent.deleteConfirmBody'))).toBeNull()
    expect(learning.deleteConversations).not.toHaveBeenCalled()
    // Still managing, with the pick kept.
    expect((view.getByRole('checkbox', { name: '练一道题' }) as HTMLInputElement).checked).toBe(true)
  })

  it('keeps managing while the deletion is in flight and when it is refused, leaves a conversation deleted on screen, and stops managing an empty list', async () => {
    const state = snapshot({ goal: GOAL, currentAction: STARTED, recentActions: rows })
    const { view, learning, feed, navigation } = await region(true, state, SessionId('session-2'))
    const manage = (): HTMLElement => view.getByRole('button', { name: t('recent.manage') })
    const pick = (): HTMLElement => view.getByRole('checkbox', { name: '补课：DataFrame 是什么' })
    fireEvent.click(manage())
    fireEvent.click(pick())
    let answer: (value: ReturnType<typeof refused>) => void = () => {}
    learning.deleteConversations.mockImplementationOnce(() => new Promise<ReturnType<typeof refused>>((resolve) => { answer = resolve }))
    fireEvent.click(view.getByRole('button', { name: t('recent.deleteSelected') }))
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('recent.deleteConfirm') }))
    await settle()
    // While the request is in flight, nothing of the managing changes.
    expect(pick().hasAttribute('disabled')).toBe(true)
    expect(view.getAllByRole('button', { name: t('dialog.cancel') }).every(button => button.hasAttribute('disabled'))).toBe(true)
    // Nor does it close from its corner or with Escape while the answer is out.
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('dialog.close') }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(view.getByRole('dialog')).toBeTruthy()
    expect(view.getByText(t('recent.deleteConfirmBody'))).toBeTruthy()
    await act(async () => { answer(refused('learning/conversation-in-hand', 'The conversation of the step in hand cannot be deleted.')) })
    await settle()
    // Refused: the confirmation stays and says why in the words of the page. The pick stays under it, to be tried
    // again or left.
    expect(view.getByRole('alert').textContent).toBe(t('recent.deleteInHand'))
    expect(view.getByText(t('recent.deleteConfirmBody'))).toBeTruthy()
    expect((pick() as HTMLInputElement).checked).toBe(true)
    expect(navigation.selectPanel).not.toHaveBeenCalled()
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('recent.deleteConfirm') }))
    await settle()
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
    // What was deleted is said once to a reader of the list.
    expect(view.getByText(t('recent.deleted', { n: 1 })).getAttribute('role')).toBe('status')
    // The last conversations gone from the list, there is nothing left to manage: none comes back with the next.
    fireEvent.click(manage())
    feed.push({ type: 'changed', state: { ...state, recentActions: [] } })
    await settle()
    expect(view.queryByRole('checkbox')).toBeNull()
    feed.push({ type: 'changed', state })
    await settle()
    expect(view.queryByRole('checkbox')).toBeNull()
    expect(manage()).toBeTruthy()
  })

  it('words each refusal of a deletion where the learner reads it, and closes nothing on its own', async () => {
    const { view, learning } = await region(true, snapshot({ recentActions: rows }), ON_SCREEN)
    const manage = (): HTMLElement => view.getByRole('button', { name: t('recent.manage') })
    const refusals: [object, string][] = [
      [refused('learning/not-archived', 'The Harness registry is not mounted.'), t('recent.deleteKept', { kept: 0 })],
      // How many stayed is the Host's to say.
      [{
        ok: false,
        error: { code: 'learning/not-archived', message: 'The Harness could not archive 1 of 2 conversations.', details: { kept: 1, asked: 2 } },
      }, t('recent.deleteKept', { kept: 1 })],
      [refused('learning/no-action', 'There is no such step.'), t('recent.deleteGone')],
      // A refusal the page has no words of its own for is said in the Host's.
      [refused('learning/failed', 'The carrier is gone.'), t('recent.deleteFailed', { message: 'The carrier is gone.' })],
    ]
    for (const [answer, word] of refusals) {
      fireEvent.click(manage())
      fireEvent.click(view.getByRole('checkbox', { name: '练一道题' }))
      fireEvent.click(view.getByRole('button', { name: t('recent.deleteSelected') }))
      learning.deleteConversations.mockResolvedValueOnce(answer as never)
      fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('recent.deleteConfirm') }))
      await settle()
      expect(view.getByRole('alert').textContent, word).toBe(word)
      // The confirmation is the learner's to leave: refused, it stays and asks again.
      expect(view.getByText(t('recent.deleteConfirmBody'))).toBeTruthy()
      fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('dialog.cancel') }))
      expect(view.queryByRole('alert')).toBeNull()
      // Under it the pick is kept; managing goes on until the learner leaves it, and the focus comes back to where it began.
      expect((view.getByRole('checkbox', { name: '练一道题' }) as HTMLInputElement).checked).toBe(true)
      fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
      expect(view.queryByRole('checkbox')).toBeNull()
      expect(document.activeElement).toBe(manage())
      // A confirmation opened again does not say the refusal that was before.
      fireEvent.click(manage())
      fireEvent.click(view.getByRole('checkbox', { name: '练一道题' }))
      fireEvent.click(view.getByRole('button', { name: t('recent.deleteSelected') }))
      expect(view.queryByRole('alert')).toBeNull()
      fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('dialog.cancel') }))
      fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
    }
    // Four refusals, each with the confirmation opened and left twice: under coverage on a busy machine this runs past the default.
  }, 20_000)

  it('words a request that rejects as a refusal too, where the learner reads it', async () => {
    const { view, learning } = await region(true, snapshot({ recentActions: rows }), ON_SCREEN)
    fireEvent.click(view.getByRole('button', { name: t('recent.manage') }))
    fireEvent.click(view.getByRole('checkbox', { name: '练一道题' }))
    fireEvent.click(view.getByRole('button', { name: t('recent.deleteSelected') }))
    learning.deleteConversations.mockRejectedValueOnce(new Error('The page lost its adapter.'))
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('recent.deleteConfirm') }))
    await settle()
    expect(view.getByRole('alert').textContent).toBe(t('recent.deleteFailed', { message: 'The page lost its adapter.' }))
    // A rejection that is not an Error is said as it comes.
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('dialog.cancel') }))
    fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
    fireEvent.click(view.getByRole('button', { name: t('recent.manage') }))
    fireEvent.click(view.getByRole('checkbox', { name: '练一道题' }))
    fireEvent.click(view.getByRole('button', { name: t('recent.deleteSelected') }))
    learning.deleteConversations.mockRejectedValueOnce('the adapter is gone')
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: t('recent.deleteConfirm') }))
    await settle()
    expect(view.getByRole('alert').textContent).toBe(t('recent.deleteFailed', { message: 'the adapter is gone' }))
  })

  it('gives the Escape of the confirmation back to the way to delete, and the focus with it', async () => {
    const { view, learning } = await region(true, snapshot({ recentActions: rows }), ON_SCREEN)
    fireEvent.click(view.getByRole('button', { name: t('recent.manage') }))
    fireEvent.click(view.getByRole('checkbox', { name: '练一道题' }))
    const remove = view.getByRole('button', { name: t('recent.deleteSelected') })
    // The way to delete had the focus when it opened the confirmation, as it does when it is clicked.
    remove.focus()
    fireEvent.click(remove)
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(view.queryByRole('dialog')).toBeNull()
    expect(learning.deleteConversations).not.toHaveBeenCalled()
    // Still managing, with the pick kept, and the focus back where the confirmation was asked for.
    expect((view.getByRole('checkbox', { name: '练一道题' }) as HTMLInputElement).checked).toBe(true)
    expect(document.activeElement).toBe(remove)
  })

  it('says beside a conversation that a decision waits on the Today page, and is the way there', async () => {
    const waiting = t('sidebar.waitingToday')
    const beside = await region(true, snapshot({ ...IN_PROGRESS, gapFlags: [GAP] }), ON_SCREEN)
    expect(beside.view.getByRole('button', { name: waiting }).getAttribute('data-waiting-today')).toBe('')
    fireEvent.click(beside.view.getByRole('button', { name: waiting }))
    expect(beside.navigation.selectPanel).toHaveBeenCalledWith('today')
    // On the Today page the decision itself is on show: the card keeps quiet.
    cleanup()
    const onPage = await region(true, snapshot({ ...IN_PROGRESS, gapFlags: [GAP] }), null, { mainView: 1 }, false)
    expect(onPage.view.queryByRole('button', { name: waiting })).toBeNull()
    // A suggested pause waits there too; an answered gap, or nothing reported, says nothing.
    cleanup()
    const pausing = await region(true, snapshot({ ...IN_PROGRESS, pauseProposal: true }), ON_SCREEN)
    expect(pausing.view.getByRole('button', { name: waiting })).toBeTruthy()
    cleanup()
    const answered = await region(true, snapshot({ ...IN_PROGRESS, gapFlags: [{ ...GAP, status: 'dismissed' }] }), ON_SCREEN)
    expect(answered.view.queryByRole('button', { name: waiting })).toBeNull()
    cleanup()
    const quiet = await region(true, snapshot({ ...IN_PROGRESS, recentActions: [] }), ON_SCREEN)
    expect(quiet.view.queryByRole('button', { name: waiting })).toBeNull()
  })

  it('shows the goal the learner is on, and the step in hand where nothing else on screen says it', async () => {
    // Beside the conversation of the step on hand nothing else on screen says the step and how far along it is: the
    // status column keeps to the goal, the path, and the knowledge, so the card says it.
    const beside = await region(true, snapshot({
      ...IN_PROGRESS, state: 'action_in_progress', path: [pathItem(1, ACTION.title, 'in_progress')], recentActions: [],
    }), ON_SCREEN)
    const card = within(beside.view.getByText(t('sidebar.current')).parentElement!)
    expect(card.getByRole('button', { name: GOAL.title })).toBeTruthy()
    expect(card.getByText(`${t('sidebar.step', { n: 1 })} · ${t('type.learn')}`)).toBeTruthy()
    expect(card.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    expect(beside.view.container.querySelector('[style*="--step-progress: 50%"]')).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: GOAL.title }))
    expect(beside.navigation.selectPanel).toHaveBeenCalledWith('goal')
    // On a page the main column has the step: the card keeps to the goal there too.
    cleanup()
    const onPage = await region(
      true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', recentActions: [] }), null, { mainView: 1 }, false,
    )
    const pageCard = within(onPage.view.getByText(t('sidebar.current')).parentElement!)
    expect(pageCard.queryByText(t('step.covered', { done: 1, total: 2 }))).toBeNull()
    // On a frame too narrow for the column the same is true: one of the step's two standards has evidence, so the
    // line is half full, and says so.
    cleanup()
    const narrow = await region(
      true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', recentActions: [] }), ON_SCREEN, { mainView: 1 },
    )
    const narrowCard = within(narrow.view.getByText(t('sidebar.current')).parentElement!)
    expect(narrowCard.getByText(`${t('sidebar.step', { n: 1 })} · ${t('type.learn')}`)).toBeTruthy()
    expect(narrowCard.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    expect(narrow.view.container.querySelector('[style*="--step-progress: 50%"]')).toBeTruthy()
    expect(narrow.view.container.querySelector('[data-empty]')).toBeNull()
    // Beside the conversation of another step the card still says the one on hand.
    cleanup()
    const earlier: LearningAction = {
      ...STARTED, id: 'row-9' as typeof ACTION.id, title: '更早的一步', status: 'completed', sessionId: SessionId('session-earlier'),
    }
    const visiting = await region(
      true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', recentActions: [earlier] }), earlier.sessionId,
    )
    const visitingCard = within(visiting.view.getByText(t('sidebar.current')).parentElement!)
    expect(visitingCard.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    // A step on a branch ends its line by saying so: the path in the status column shows a branch by indentation alone.
    cleanup()
    const branched = await region(true, snapshot({
      ...IN_PROGRESS, state: 'branch_in_progress', currentAction: IN_BRANCH, branchStack: [BRANCH], evidence: [], recentActions: [],
    }), ON_SCREEN, { mainView: 1 })
    expect(within(branched.view.getByText(t('sidebar.current')).parentElement!)
      .getByText(`${t('sidebar.step', { n: 2 })} · ${t('type.learn')} · ${t('panel.branchTag')}`)).toBeTruthy()
    // Before the first evidence, and for a step no standard was stored for, no line is drawn; the latter has no count to say either.
    cleanup()
    const bare = await region(true, snapshot({
      ...IN_PROGRESS, state: 'action_in_progress', currentAction: { ...STARTED, successCriteria: [] }, evidence: [], recentActions: [],
    }), ON_SCREEN, { mainView: 1 })
    expect(bare.view.container.querySelector('[data-empty][style*="--step-progress: 0%"]')).toBeTruthy()
    expect(bare.view.queryByText(/\d \/ \d/)).toBeNull()
    cleanup()
    const untouched = await region(true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', evidence: [], recentActions: [] }), ON_SCREEN)
    expect(untouched.view.getByText(t('step.covered', { done: 0, total: STARTED.successCriteria.length }))).toBeTruthy()
    expect(untouched.view.container.querySelector('[data-empty][style*="--step-progress: 0%"]')).toBeTruthy()
    // Before a step starts there is nothing to measure: the card says the next step is ready and draws no line.
    cleanup()
    const waiting = await region(true, snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION, recentActions: [] }))
    expect(waiting.view.getByText(t('sidebar.next'))).toBeTruthy()
    expect(waiting.view.container.querySelector('[style*="--step-progress"]')).toBeNull()
    expect(waiting.view.queryByText(t('step.covered', { done: 0, total: 2 }))).toBeNull()
    // While the goal is still being settled, the card says so under the goal's name.
    cleanup()
    const exploring = await region(true, snapshot({ goal: { ...GOAL, status: 'exploring' }, state: 'exploring_goal', recentActions: [] }))
    expect(exploring.view.getByText(t('sidebar.exploring'))).toBeTruthy()
    // The card is not headed as learning already: the goal is still being settled.
    expect(exploring.view.getByText(t('sidebar.settling'))).toBeTruthy()
    expect(exploring.view.queryByText(t('sidebar.current'))).toBeNull()
    expect(exploring.view.container.querySelector('[style*="--step-progress"]')).toBeNull()
    // A paused goal says so; a completed one has no line at all.
    cleanup()
    // On a page the main column has the step, so the card says the goal and its pause, and nothing of the step.
    const paused = await region(
      true, snapshot({ ...IN_PROGRESS, goal: { ...GOAL, status: 'paused' }, state: 'paused', recentActions: [] }), null, { mainView: 1 }, false,
    )
    const pausedCard = within(paused.view.getByText(t('sidebar.current')).parentElement!)
    expect(pausedCard.getByText(t('goal.status.paused'))).toBeTruthy()
    expect(pausedCard.queryByText(t('step.covered', { done: 1, total: 2 }))).toBeNull()
    cleanup()
    const done = await region(true, snapshot({ goal: { ...GOAL, status: 'completed' }, state: 'goal_completed', recentActions: [] }))
    expect(done.view.getByText(t('goal.status.completed'))).toBeTruthy()
    expect(done.view.queryByText(t('sidebar.current'), { exact: false })).toBeTruthy()
    expect(done.view.container.querySelector('[style*="--step-progress"]')).toBeNull()
    // A goal whose first step is still being decided counts what is done, and keeps an empty line.
    cleanup()
    const deciding = await region(true, snapshot({
      goal: GOAL, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'action_completed' }, recentActions: [],
      path: [pathItem(1, '读懂一张表', 'completed'), pathItem(2, '换一步：速览', 'replaced')],
    }))
    // It counts the steps that were completed, not the ones that were skipped.
    expect(deciding.view.getByText(t('panel.stepsDone', { n: 1 }))).toBeTruthy()
    expect(deciding.view.container.querySelector('[style*="--step-progress"]')).toBeNull()
  })

  it('invites a learner with no goal to set one', async () => {
    const { view, navigation } = await region(true, snapshot())
    expect(view.getByText(t('sidebar.noGoal'))).toBeTruthy()
    expect(view.getByText(t('sidebar.noGoalBody'))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('sidebar.noGoalAction') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
  })

  it('says the goal is being settled once its dialogue began and proposed nothing yet', async () => {
    const { view } = await region(true, snapshot({ goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }), ON_SCREEN)
    expect(view.getByText(t('sidebar.exploring'))).toBeTruthy()
    expect(view.getByText(t('sidebar.settling'))).toBeTruthy()
    expect(view.queryByText(t('sidebar.noGoal'))).toBeNull()
    expect(view.queryByRole('button', { name: t('sidebar.noGoalAction') })).toBeNull()
  })

  it('keeps quiet when there is no conversation yet, and says it is loading', async () => {
    const { view } = await region(true, snapshot())
    // No list, and no line about there being none: the only control is the one that starts a goal.
    expect(view.queryByRole('heading')).toBeNull()
    expect(view.queryByRole('list')).toBeNull()
    expect(view.getAllByRole('button').map(button => button.textContent)).toEqual([t('sidebar.noGoalAction')])
    // While the state is on its way, the region is busy instead.
    cleanup()
    const b = bench()
    b.follow(new Feed())
    const loading = show(RecentLearning, { ...common(b), ...scroller, ...frame(null), wide: true })
    expect(loading.getByRole('status')).toBeTruthy()
    // Until the state arrives there is no saying whether there is a goal.
    expect(loading.queryByText(t('sidebar.noGoal'))).toBeNull()
  })

  it('keeps the first few conversations as icons in the collapsed sidebar', async () => {
    const { view, navigation } = await region(false, snapshot({ recentActions: rows }), rows[2]!.sessionId)
    const icons = view.getAllByRole('button')
    expect(icons).toHaveLength(4)
    // The conversation on screen is the one marked.
    expect(icons.map(icon => icon.getAttribute('aria-current'))).toEqual([null, null, 'true', null])
    expect(icons.map(icon => icon.getAttribute('aria-label'))).toEqual(rows.slice(0, 4).map(row => t('recent.open', { title: row.title })))
    expect(view.queryByRole('heading')).toBeNull()
    // The rail has no room for managing the conversations.
    expect(view.queryByRole('button', { name: t('recent.manage') })).toBeNull()
    fireEvent.click(icons[3]!)
    expect(navigation.openSession).toHaveBeenCalledWith('session-4')
    // A session row that does not say it fills the main view marks no icon.
    cleanup()
    const unnamed = await region(false, snapshot({ recentActions: rows }), ON_SCREEN, {})
    expect(unnamed.view.getAllByRole('button').map(icon => icon.getAttribute('aria-current'))).toEqual([null, null, null, null])
    // Nor does the Today page, which covers the conversation without closing it.
    cleanup()
    const covered = await region(true, snapshot({ recentActions: rows }), ON_SCREEN, { mainView: 1 }, false)
    // The goal's name, each row, and the way into managing: none is the conversation on screen.
    expect(covered.view.getAllByRole('button').map(icon => icon.getAttribute('aria-current')))
      .toEqual([...rows.map(() => null), null])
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
    expect(b.model.getSnapshot().overlayOpen).toBe(true)
  })
})
