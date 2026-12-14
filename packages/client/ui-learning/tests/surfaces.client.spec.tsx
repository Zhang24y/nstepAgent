// @vitest-environment jsdom
/**
 * The learning status column, the frame's right column that docks or overlays it, the recent-learning
 * region of the sidebar, and the control that opens the column on a narrow frame.
 */
import { cleanup, fireEvent, within } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { LearningAction, KnowledgeId } from '@deepseek-ai/dsh-learning/types'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { firstSentence, summaryOf } from '../src/client/present.ts'
import { LearningPanel } from '../src/client/LearningPanel.tsx'
import { RecentLearning } from '../src/client/RecentLearning.tsx'
import { DOCK_MIN_VIEWPORT, LearningRightbar } from '../src/client/Rightbar.tsx'
import { StatusColumnToggle } from '../src/client/StatusColumnToggle.tsx'
import {
  ACTION, BRANCH, CREATED, DIALOGUE, Feed, GAP, GOAL, IN_BRANCH, KNOWLEDGE, OTHER_SIZES, PASSED, PROPOSAL, SIZED, STARTED, TIME,
  baseline, bench, common, ok, pathItem, redraw, refused, settle, show, snapshot, t,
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

  it('glows once when the next step lands in the column, and leaves a finished step’s decision to its conversation', async () => {
    const done = { actionId: STARTED.id, title: STARTED.title, completedAt: TIME }
    const finished = { ...STARTED, status: 'completed' as const }
    const over = { goal: GOAL, lastCompleted: done, recentActions: [finished] }
    const b = bench()
    const view = show(LearningPanel, { ...common(b), inConversation: true, onScreenSession: ON_SCREEN, onToday: false, overlay: false })
    // The step is over and its next step is being decided: the note under the conversation follows that, and the
    // column does not say it a second time.
    b.follow(baseline(snapshot({ ...over, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'action_completed' } })))
    await settle()
    expect(view.queryByText(t('deciding.heading'))).toBeNull()
    expect(view.container.querySelector('[data-flash]')).toBeNull()
    // The decision lands: the sizes of the next step are on show in the column, which glows once.
    const landed = snapshot({ ...over, state: 'waiting_for_action', recommendedAction: SIZED })
    b.follow(baseline(landed))
    await settle()
    expect(view.getByRole('region', { name: t('panel.next') })).toBeTruthy()
    const panel = view.container.querySelector<HTMLElement>('[data-flash]')
    expect(panel).not.toBeNull()
    // An animation that ends inside the column is not the glow: the column glows on until its own ends.
    fireEvent(view.getByRole('region', { name: t('panel.next') }), new Event('webkitAnimationEnd', { bubbles: true }))
    expect(view.container.querySelector('[data-flash]')).not.toBeNull()
    // The glow leaves once it has played, and does not return on the next frame.
    // jsdom has no `AnimationEvent`, so there React listens for the vendor-prefixed name of the event.
    fireEvent(panel!, new Event('webkitAnimationEnd', { bubbles: true }))
    expect(view.container.querySelector('[data-flash]')).toBeNull()
    b.follow(baseline(landed))
    await settle()
    expect(view.container.querySelector('[data-flash]')).toBeNull()
    // A next step that was not decided is said by the conversation's note, with the way to ask again.
    b.follow(baseline(snapshot({ ...over, state: 'blocked', decision: { phase: 'failed', trigger: 'action_completed', error: 'x' } })))
    await settle()
    expect(view.queryByText(t('blocked.heading'))).toBeNull()
    expect(view.queryByRole('button', { name: t('blocked.retry') })).toBeNull()
  })

  it('shows the step on screen, where it stands, and how to finish it ahead of the evidence', async () => {
    const { view, learning, navigation } = await column(snapshot(IN_PROGRESS), { inConversation: true, onScreenSession: ON_SCREEN })
    // The column opens on the goal, said by its name, and on how many steps lie behind.
    expect(view.getByRole('button', { name: `${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 0 })}` })).toBeTruthy()
    expect(view.getByRole('heading', { level: 3 }).textContent).toBe(STARTED.title)
    // The column keeps a step on hand to where it stands. What it is for, the things it has the learner do, how long
    // and how hard it is, and the long brief its tutor reads are the conversation's and the Today page's to say.
    expect(view.queryByText(summaryOf(STARTED))).toBeNull()
    expect(view.queryByText(STARTED.tasks[0]!)).toBeNull()
    expect(view.queryByRole('list', { name: t('action.tasksHeading') })).toBeNull()
    expect(view.queryByText(STARTED.description)).toBeNull()
    expect(view.queryByText(t(`offer.difficulty.${STARTED.difficulty}`))).toBeNull()
    expect(view.queryByText(t('action.minutes', { n: STARTED.estimatedMinutes }))).toBeNull()
    // How many standards have evidence is said at a glance; the standards themselves wait behind a disclosure.
    expect(view.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    const disclose = view.getByRole('button', { name: t('action.criteriaHeading') })
    expect(disclose.getAttribute('aria-expanded')).toBe('false')
    expect(view.queryByText(ACTION.successCriteria[0]!)).toBeNull()
    fireEvent.click(disclose)
    expect(disclose.getAttribute('aria-expanded')).toBe('true')
    expect(view.getByText(ACTION.successCriteria[0]!).textContent).toContain(t('panel.criterionCovered'))
    expect(view.getByText(ACTION.successCriteria[1]!).textContent).toContain(t('panel.criterionPending'))
    fireEvent.click(disclose)
    expect(view.queryByText(ACTION.successCriteria[0]!)).toBeNull()
    // The way to finish the step is the end of its conversation, not the column: nothing is pinned below what scrolls.
    expect(view.queryByRole('contentinfo')).toBeNull()
    expect(view.queryByRole('button', { name: t('panel.complete') })).toBeNull()
    // The mark beside the step number says the step is at rest: nothing is running in it.
    expect(view.getByText(t('status.in_progress')).parentElement?.querySelector('[data-state="idle"]')).toBeTruthy()
    // A standard still has no evidence: the column offers to finish ahead of it, which starts the verification.
    learning.requestComplete.mockResolvedValueOnce(ok({ kind: 'verify', pendingCriteria: [1], sessionId: ON_SCREEN }))
    fireEvent.click(view.getByRole('button', { name: t('panel.finishEarly') }))
    await settle()
    expect(learning.requestComplete).toHaveBeenCalledOnce()
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
    // Beside the conversation that just finished a step, the column says what became of it, then shows the next one.
    cleanup()
    const next = { ...ACTION, id: ACTION.id, sequence: 2, title: '练一道题' }
    const finished = await column(snapshot({
      goal: GOAL, currentAction: null, recommendedAction: next,
      path: [{ ...pathItem(1, ACTION.title, 'completed'), actionId: STARTED.id }],
      recentActions: [{ ...STARTED, status: 'completed' }], lastCompleted: { actionId: STARTED.id, title: STARTED.title, completedAt: TIME },
    }), { inConversation: true, onScreenSession: ON_SCREEN })
    expect(finished.view.getByText(t('panel.completed', { title: STARTED.title }))).toBeTruthy()
    expect(finished.view.getByRole('heading', { level: 3 }).textContent).toBe('练一道题')
    expect(finished.view.getByRole('button', { name: `${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 1 })}` })).toBeTruthy()
    expect(finished.view.queryByRole('contentinfo')).toBeNull()
    // The path leaves that step out there: the line above just named it.
    expect(finished.view.queryByText(t('panel.path'))).toBeNull()
    cleanup()
    const before = await column(snapshot({
      goal: GOAL, currentAction: null, recommendedAction: next,
      path: [pathItem(1, '更早的一步', 'completed'), { ...pathItem(2, ACTION.title, 'completed'), actionId: STARTED.id }],
      recentActions: [{ ...STARTED, status: 'completed' }], lastCompleted: { actionId: STARTED.id, title: STARTED.title, completedAt: TIME },
    }), { inConversation: true, onScreenSession: ON_SCREEN })
    // An earlier step stays on the path; the one just finished is said by the line above alone.
    expect(before.view.getByText('更早的一步')).toBeTruthy()
    expect(before.view.getByText(t('panel.completed', { title: STARTED.title }))).toBeTruthy()
    expect(before.view.queryAllByText(STARTED.title)).toEqual([])
    // A page laid over that conversation is not beside it: nothing says the step in the line's place, so the
    // path keeps it, as it does on the Today page.
    cleanup()
    const laidOver = await column(snapshot({
      goal: GOAL, currentAction: null, recommendedAction: next,
      path: [pathItem(1, '更早的一步', 'completed'), { ...pathItem(2, ACTION.title, 'completed'), actionId: STARTED.id }],
      recentActions: [{ ...STARTED, status: 'completed' }], lastCompleted: { actionId: STARTED.id, title: STARTED.title, completedAt: TIME },
    }), { inConversation: false, onToday: true, onScreenSession: ON_SCREEN })
    const path = within(laidOver.view.getByRole('region', { name: t('panel.path') }))
    expect(path.getByText('更早的一步')).toBeTruthy()
    expect(path.getByText(STARTED.title)).toBeTruthy()
    expect(laidOver.view.queryByText(t('panel.completed', { title: STARTED.title }))).toBeNull()
    // With every standard covered there is nothing left to finish ahead of: the way to finish is the conversation's alone.
    cleanup()
    const every = snapshot({ ...IN_PROGRESS, evidence: [PASSED, { ...PASSED, criterionIndexes: [1] }] })
    const covered = await column(every, { inConversation: true, onScreenSession: ON_SCREEN })
    expect(covered.view.queryByRole('button', { name: t('panel.finishEarly') })).toBeNull()
    expect(covered.view.queryByRole('contentinfo')).toBeNull()
    // A step being verified is asked about in its conversation: the column offers nothing to finish.
    cleanup()
    const verifying = await column(snapshot({ ...IN_PROGRESS, currentAction: { ...STARTED, status: 'awaiting_verification' } }), { inConversation: true, onScreenSession: ON_SCREEN })
    expect(verifying.view.queryByRole('button', { name: t('panel.finishEarly') })).toBeNull()
    // The mark beside the step number says a verification is under way.
    expect(verifying.view.getByText(t('status.awaiting_verification')).parentElement?.querySelector('[data-state="ongoing"]')).toBeTruthy()
  })

  it('offers the sizes of a waiting step where the learner sits, and starts the one picked', async () => {
    const { view, learning, navigation } = await column(snapshot({
      goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: SIZED, path: [pathItem(1, ACTION.title, 'recommended')],
    }), { inConversation: true, onScreenSession: ON_SCREEN })
    const rows = within(view.getByRole('region', { name: t('panel.next') })).getAllByRole('button')
    // One row a size, smallest first; each row says its size, its title, and how long and hard it is.
    expect(rows.map(row => row.querySelector('span')!.textContent)).toEqual([t('offer.size.small'), t('offer.size.standard'), t('offer.size.large')])
    expect(rows.map(row => within(row).getByText(/一张表/).textContent))
      .toEqual([OTHER_SIZES[0]!.title, ACTION.title, OTHER_SIZES[1]!.title])
    expect(view.getAllByText(t('offer.recommended'))).toHaveLength(1)
    expect(rows.map(row => row.querySelector('[data-sentence]'))).toEqual([null, null, null])
    // A step on the mainline names no branch.
    expect(within(view.getByRole('region', { name: t('panel.next') })).queryByText(t('action.branchTag'))).toBeNull()
    // The same step in one size only has no rows: the Today page, where it is shown at length, takes over.
    fireEvent.click(rows[0]!)
    await settle()
    expect(learning.chooseStep).toHaveBeenCalledExactlyOnceWith('small')
    expect(navigation.openSession).toHaveBeenCalledWith('session-step-chosen')
    fireEvent.click(rows[1]!)
    await settle()
    expect(learning.startAction).toHaveBeenCalledOnce()
    // In the conversation, the way to the fuller choice on the Today page stays.
    fireEvent.click(view.getByRole('button', { name: t('panel.detailToday') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
    // Sizes that share their title are told apart by the one sentence of what each has the learner do.
    cleanup()
    const alike = await column(snapshot({
      goal: GOAL, state: 'waiting_for_action', currentAction: null,
      recommendedAction: {
        ...SIZED, alternatives: OTHER_SIZES.map(size => ({ ...size, title: ACTION.title })),
      },
    }), { inConversation: true, onScreenSession: ON_SCREEN })
    const alikeNext = within(alike.view.getByRole('region', { name: t('panel.next') }))
    // The title the sizes share is said once above them.
    expect(alikeNext.getByText(ACTION.title).tagName).toBe('P')
    const alikeRows = alikeNext.getAllByRole('button')
    expect(alikeRows.map(row => row.querySelector('[data-sentence]')!.textContent)).toEqual([
      summaryOf(OTHER_SIZES[0]!), summaryOf(ACTION), summaryOf(OTHER_SIZES[1]!),
    ])
    // A step of a branch is named as one above its rows, as the Today page names it above its cards.
    cleanup()
    const inBranch: LearningAction = { ...SIZED, id: IN_BRANCH.id, sequence: 2, branchId: BRANCH.id, title: IN_BRANCH.title }
    const branched = await column(snapshot({
      goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: inBranch, branchStack: [BRANCH],
    }), { inConversation: true, onScreenSession: ON_SCREEN })
    const next = within(branched.view.getByRole('region', { name: t('panel.next') }))
    expect(next.getByText(t('action.branchTag')).tagName).toBe('SPAN')
    expect(next.getByRole('heading', { level: 2 }).textContent).toBe(t('panel.next'))
  })

  it('sends the learner across to the sizes of the next step: into view, under the focus, with a glow', async () => {
    const waiting = snapshot({ goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: SIZED })
    const { view, model } = await column(waiting, { inConversation: true, onScreenSession: ON_SCREEN })
    const panel = view.getByRole('heading', { name: t('panel.heading') }).parentElement!.parentElement!
    const next = within(view.getByRole('region', { name: t('panel.next') }))
    const sizes = view.getByRole('region', { name: t('panel.next') }).parentElement
    // The browser brings the sizes into view, and the focus goes to the first of them, so that the keyboard and a screen
    // reader arrive too; the glow is the one the column gives when they land in it, and it leaves once it has played.
    // Every further call glows again.
    const into = vi.fn()
    Element.prototype.scrollIntoView = into as never
    try {
      expect(panel.hasAttribute('data-flash')).toBe(false)
      model.callNextStep()
      await settle()
      expect(into).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
      expect(into.mock.instances[0]).toBe(sizes)
      expect(document.activeElement).toBe(next.getAllByRole('button')[0])
      expect(panel.hasAttribute('data-flash')).toBe(true)
      fireEvent(panel, new Event('webkitAnimationEnd', { bubbles: true }))
      expect(panel.hasAttribute('data-flash')).toBe(false)
      model.callNextStep()
      await settle()
      expect(panel.hasAttribute('data-flash')).toBe(true)
      expect(into).toHaveBeenCalledTimes(2)
      // While a request is under way the sizes take no input: they are brought into view and the column glows, and the
      // focus stays where it is.
      cleanup()
      const stuck = bench()
      stuck.follow(baseline(waiting))
      stuck.learning.chooseStep.mockImplementationOnce(() => new Promise(() => {}))
      const busyView = show(LearningPanel, {
        ...common(stuck), inConversation: true, onScreenSession: ON_SCREEN, onToday: false, overlay: false,
      })
      await settle()
      void stuck.model.chooseStep('small')
      await settle()
      const held = busyView.getByRole('button', { name: t('panel.detailToday') })
      held.focus()
      stuck.model.callNextStep()
      await settle()
      expect(into).toHaveBeenCalledTimes(3)
      expect(document.activeElement).toBe(held)
      const busyPanel = busyView.getByRole('heading', { name: t('panel.heading') }).parentElement!.parentElement!
      expect(busyPanel.hasAttribute('data-flash')).toBe(true)
      // With no sizes on show, as on the Today page, there is nothing to bring into view; the glow is the answer still.
      cleanup()
      const today = await column(waiting, { onToday: true })
      const todayPanel = today.view.getByRole('heading', { name: t('panel.heading') }).parentElement!.parentElement!
      today.model.callNextStep()
      await settle()
      expect(into).toHaveBeenCalledTimes(3)
      expect(todayPanel.hasAttribute('data-flash')).toBe(true)
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('starts no step of a paused goal, and says a failed request where it was made', async () => {
    // The learner paused the goal while a step waited in its sizes: the Today page offers nothing, and nor does the column.
    const paused = await column(snapshot({ goal: { ...GOAL, status: 'paused' }, state: 'paused', recommendedAction: SIZED }), { inConversation: true })
    expect(paused.view.queryByRole('region', { name: t('panel.next') })).toBeNull()
    expect(paused.view.queryByRole('button', { name: t('panel.goToday') })).toBeNull()
    expect(paused.view.getByRole('heading', { level: 3 }).textContent).toBe(ACTION.title)
    // A decision that failed, and a goal still being settled, are no "no step in progress".
    cleanup()
    const failed = await column(snapshot({ goal: GOAL, decision: { phase: 'failed', trigger: 'action_completed', error: '模型没有提交下一步。' } }))
    expect(failed.view.queryByText(t('panel.noAction'))).toBeNull()
    cleanup()
    const exploring = await column(snapshot({ goal: { ...GOAL, status: 'exploring' }, state: 'exploring_goal' }))
    expect(exploring.view.queryByText(t('panel.noAction'))).toBeNull()
    // Beside a conversation, a size that could not be started is said so in the column where it was picked.
    cleanup()
    const b = bench()
    b.follow(baseline(snapshot({ goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: SIZED })))
    b.learning.chooseStep.mockResolvedValueOnce(refused('learning/paused', 'The goal is paused.'))
    const props = { ...common(b), inConversation: true, onScreenSession: null, onToday: false, overlay: false }
    const stuck = show(LearningPanel, props)
    await settle()
    fireEvent.click(within(stuck.getByRole('region', { name: t('panel.next') })).getAllByRole('button')[0]!)
    await settle()
    expect(stuck.getByText(t('notice.failed'))).toBeTruthy()
    expect(stuck.getByRole('alert').textContent).toContain('The goal is paused.')
    // The Today page says a failure of its own; the column beside it does not say it twice.
    redraw(stuck, LearningPanel, { ...props, inConversation: false })
    expect(stuck.queryByText(t('notice.failed'))).toBeNull()
  })

  it('sends the learner to the Today page for the step waiting to start', async () => {
    const { view, navigation } = await column(snapshot({ goal: GOAL, recommendedAction: ACTION }))
    expect(view.getByRole('heading', { level: 3 }).textContent).toBe(ACTION.title)
    expect(view.queryByText(t('panel.noAction'))).toBeNull()
    // A step that comes in one size is started on the Today page; in another conversation the column sends the learner there.
    expect(view.queryByRole('button', { name: t('offer.start') })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('panel.goToday') }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('today')
    // The goal's name opens its page.
    fireEvent.click(view.getByRole('button', { name: `${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 0 })}` }))
    expect(navigation.selectPanel).toHaveBeenCalledWith('goal')
    // With no step at all, the column says so and offers nothing.
    cleanup()
    const none = await column(snapshot({ goal: GOAL }))
    expect(none.view.getByText(t('panel.noAction'))).toBeTruthy()
    expect(none.view.queryByRole('button', { name: t('panel.goToday') })).toBeNull()
    // A goal in three sizes lists them outside a conversation too.
    cleanup()
    const sized = await column(snapshot({ goal: GOAL, recommendedAction: SIZED }))
    expect(within(sized.view.getByRole('region', { name: t('panel.next') })).getAllByRole('button')).toHaveLength(3)
    expect(sized.view.queryByRole('button', { name: t('panel.detailToday') })).toBeNull()
    // On the Today page the rows give way to the cards there.
    cleanup()
    const today = await column(snapshot({ goal: GOAL, recommendedAction: SIZED }), { onToday: true })
    expect(today.view.queryByRole('region', { name: t('panel.next') })).toBeNull()
    // Nor does the column repeat the card the page shows in its main column.
    cleanup()
    const working = await column(snapshot(IN_PROGRESS), { onToday: true })
    expect(working.view.queryByRole('heading', { level: 3 })).toBeNull()
  })

  it('shows the step of another conversation on screen as it stands, and offers no way to finish the step on hand', async () => {
    const earlier: LearningAction = { ...STARTED, title: '更早的一步', status: 'completed', sessionId: SessionId('session-earlier') }
    const visited = { inConversation: true, onScreenSession: earlier.sessionId }
    const { view } = await column(snapshot({ ...IN_PROGRESS, recentActions: [earlier] }), visited)
    expect(view.getByRole('heading', { level: 3 }).textContent).toBe(earlier.title)
    expect(view.getByText(t('status.completed'))).toBeTruthy()
    // The column keeps no evidence of a step that is not the one on hand, so it shows none of its standards.
    expect(view.queryByText(t('action.criteriaHeading'))).toBeNull()
    expect(view.queryByRole('button', { name: t('panel.complete') })).toBeNull()
  })

  it('names the step that waits beside the conversation of another step', async () => {
    const earlier: LearningAction = { ...STARTED, title: '更早的一步', status: 'replaced', sessionId: SessionId('session-earlier') }
    const next = { ...ACTION, sequence: 2, title: '回到主线的一步' }
    const visited = { inConversation: true, onScreenSession: earlier.sessionId }
    const { view } = await column(snapshot({
      goal: GOAL, state: 'waiting_for_action', currentAction: null, recommendedAction: next, recentActions: [earlier],
    }), visited)
    // The way on goes with the step it leads to, named by its card; the step read is said as it stands after it.
    const headings = view.getAllByRole('heading', { level: 3 })
    expect(headings.map(heading => heading.textContent)).toEqual([next.title, earlier.title])
    expect(headings[0]!.closest('section')!.nextElementSibling).toBe(view.getByRole('button', { name: t('panel.goToday') }).parentElement)
    expect(headings[0]!.closest('section')!.getAttribute('aria-labelledby')).not.toBe(headings[1]!.closest('section')!.getAttribute('aria-labelledby'))
    expect(view.getByText(t('status.replaced'))).toBeTruthy()
  })

  it('says a paused goal beside its step, and a step decided before steps carried a size', async () => {
    const paused = await column(snapshot({ ...IN_PROGRESS, goal: { ...GOAL, status: 'paused' }, state: 'paused' }), { inConversation: true })
    expect(paused.view.getByRole('button', { name: `${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 0 })}${t('goal.status.paused')}` })).toBeTruthy()
    // A step stored before steps came in sizes says nothing of its size, its difficulty, or its time.
    cleanup()
    const earlier: LearningAction = { ...STARTED, summary: '', tasks: [], size: null, difficulty: null, estimatedMinutes: null }
    const legacy = await column(snapshot({ ...IN_PROGRESS, currentAction: earlier }), { inConversation: true })
    // The column keeps a step on hand to where it stands: neither its one sentence nor what its tutor reads is there.
    expect(legacy.view.queryByText(firstSentence(earlier.description))).toBeNull()
    expect(legacy.view.queryByText(earlier.description)).toBeNull()
    expect(legacy.view.queryByText(t('offer.difficulty.moderate'))).toBeNull()
    expect(legacy.view.queryByText(t('action.minutes', { n: ACTION.estimatedMinutes }))).toBeNull()
    expect(legacy.view.queryByRole('list', { name: t('action.tasksHeading') })).toBeNull()
    // A step that waits to be started still says what it is; one stored without a difficulty or a time says neither.
    cleanup()
    const waiting = { ...earlier, status: 'recommended' as const, sessionId: null }
    const unsizedYet = await column(snapshot({ goal: GOAL, recommendedAction: waiting }))
    expect(unsizedYet.view.getByRole('heading', { level: 3 }).textContent).toBe(waiting.title)
    expect(unsizedYet.view.getByText(firstSentence(waiting.description)).tagName).toBe('P')
    expect(unsizedYet.view.queryByText(t('offer.difficulty.moderate'))).toBeNull()
    // A step that carries others but no size of its own lists them without naming its own.
    cleanup()
    const unsized = await column(snapshot({ goal: GOAL, recommendedAction: { ...SIZED, size: null } }), { inConversation: true })
    const rows = within(unsized.view.getByRole('region', { name: t('panel.next') })).getAllByRole('button')
    const size = (row: HTMLElement): string | null => (row.firstElementChild!.classList.contains(rows[0]!.firstElementChild!.className)
      ? row.firstElementChild!.textContent
      : null)
    expect(rows.map(size)).toEqual(['Small', null, 'Large'])
    fireEvent.click(rows[1]!)
    await settle()
    expect(unsized.learning.startAction).toHaveBeenCalledOnce()
    // A step without standards, as a damaged backup may hold, counts none and draws no line.
    cleanup()
    const bare = await column(snapshot({ goal: GOAL, currentAction: { ...STARTED, successCriteria: [] } }), { inConversation: true })
    expect(bare.view.getByText(t('step.covered', { done: 0, total: 0 }))).toBeTruthy()
    expect(bare.view.container.querySelector('[data-empty][style*="--step-progress: 0%"]')).toBeTruthy()
  })

  it('says a verification waits, and names the branch the step sits in', async () => {
    const verifying = snapshot({
      ...IN_PROGRESS, currentAction: { ...IN_BRANCH, status: 'awaiting_verification' }, state: 'awaiting_verification', branchStack: [BRANCH], verification: { actionId: IN_BRANCH.id, pendingCriteria: [0, 1] },
    })
    const { view, learning } = await column(verifying, { inConversation: true })
    // The conversation on screen carries the questions themselves: the column does not explain them again.
    expect(view.queryByText(t('progress.verifyingBody', { n: 2 }))).toBeNull()
    expect(view.queryByRole('button', { name: t('panel.complete') })).toBeNull()
    // The branch is named with the way back to the mainline.
    expect(view.getByText(t('panel.branchGap', { gap: BRANCH.knowledgeGap }))).toBeTruthy()
    expect(view.getByText(t('panel.branchExit', { condition: BRANCH.exitCondition }))).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: t('panel.returnMainline') }))
    fireEvent.click(view.getAllByRole('button', { name: t('panel.returnConfirm') })[1]!)
    await settle()
    expect(learning.returnToMainline).toHaveBeenCalledOnce()
    // Somewhere else, the column says where the answers go.
    cleanup()
    const away = await column(verifying)
    expect(away.view.getByText(t('progress.verifyingBody', { n: 2 }))).toBeTruthy()
    expect(away.view.getByText(t('panel.branchGap', { gap: BRANCH.knowledgeGap }))).toBeTruthy()
    // A step whose branch is no longer listed has no branch card.
    cleanup()
    const gone = await column(snapshot({ ...IN_PROGRESS, currentAction: IN_BRANCH }), { inConversation: true })
    expect(gone.view.queryByText(t('panel.branchGap', { gap: BRANCH.knowledgeGap }))).toBeNull()
    // The step it interrupted is still one of the steps walked.
    expect(gone.view.getByText(t('panel.path'))).toBeTruthy()
    // A path that holds the step on screen alone says nothing the step's card has not said.
    cleanup()
    const alone = await column(snapshot({ ...IN_PROGRESS, path: [{ ...pathItem(1, ACTION.title, 'in_progress'), actionId: STARTED.id }] }), { inConversation: true })
    expect(alone.view.queryByText(t('panel.path'))).toBeNull()
    cleanup()
    // The Goal page shows the goal, the path, and the knowledge itself: the column does not say them twice.
    const goalPage = await column(snapshot({ goal: GOAL, currentAction: STARTED, path: [pathItem(1, ACTION.title, 'in_progress'), pathItem(2, '练一道题', 'completed')], knowledge: [KNOWLEDGE] }), { onGoal: true })
    expect(goalPage.view.queryByText(t('panel.path'))).toBeNull()
    expect(goalPage.view.queryByText(t('panel.mastery'))).toBeNull()
    expect(goalPage.view.queryByRole('button', { name: `${t('panel.goal')}${GOAL.title}${t('panel.stepsDone', { n: 1 })}` })).toBeNull()
    expect(goalPage.view.getByRole('heading', { level: 3 }).textContent).toBe(STARTED.title)
    cleanup()
    const beside = await column(snapshot({ goal: GOAL, currentAction: STARTED, path: [pathItem(1, ACTION.title, 'in_progress'), pathItem(2, '练一道题', 'completed')], knowledge: [KNOWLEDGE] }))
    expect(beside.view.getByText(t('panel.path'))).toBeTruthy()
    expect(beside.view.getByText('练一道题')).toBeTruthy()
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
    expect(view.queryByText(t('panel.pathEmpty'))).toBeNull()
    // The knowledge grows with a long goal: the column lists the first six and counts the rest.
    cleanup()
    const KNOWN = Array.from({ length: 8 }, (_, index) => ({ ...KNOWLEDGE, id: brandString<KnowledgeId>(`knowledge-${index}`), concept: `知识点 ${index + 1}` }))
    const { view: full } = await column(snapshot({ goal: GOAL, currentAction: STARTED, knowledge: KNOWN }))
    expect(full.getByText('知识点 6')).toBeTruthy()
    expect(full.queryByText('知识点 7')).toBeNull()
    expect(full.getByText(t('panel.masteryMore', { n: 2 }))).toBeTruthy()
    // Knowledge nothing was recorded against is no standing to report; the Goal page lists it with the rest.
    cleanup()
    const untouched = await column(snapshot({ goal: GOAL, currentAction: STARTED, knowledge: [{ ...KNOWLEDGE, mastery: 'unknown' }] }))
    expect(untouched.view.queryByText(t('panel.mastery'))).toBeNull()
    // The column no longer explains itself at the end.
    expect(view.container.textContent).not.toContain('maintain it by hand')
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
    // A conversation on screen: the column carries the way to finish the step ahead of its evidence.
    const conversation = await occupied(snapshot({ goal: GOAL, state: 'action_in_progress', currentAction: STARTED }), {}, ON_SCREEN)
    expect(conversation.view.getByRole('button', { name: t('panel.finishEarly') })).toBeTruthy()
    expect(conversation.view.queryByRole('button', { name: t('panel.complete') })).toBeNull()
    // The Today page on screen: it carries the decisions itself, so the column sends nobody anywhere.
    cleanup()
    const page = await occupied(snapshot({ goal: GOAL, state: 'waiting_for_action', recommendedAction: ACTION }), {}, null, 'today')
    // The page shows the step in its main column, so the column does not show it again.
    expect(page.view.queryByRole('heading', { level: 3 })).toBeNull()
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
    // A step set aside while it ran has no end time; one a backup restored may have no start time either.
    { ...STARTED, id: 'row-7' as typeof ACTION.id, title: '搁置的一步', status: 'paused' as const, completedAt: null, sessionId: SessionId('session-7') },
    { ...STARTED, id: 'row-8' as typeof ACTION.id, title: '恢复回来的一步', status: 'completed' as const, startedAt: null, completedAt: null, sessionId: SessionId('session-8') },
    { ...ACTION, id: 'row-6' as typeof ACTION.id, title: '没有对话的一步', status: 'recommended' as const },
  ]

  /** The sidebar's region over a scripted backend, on a frame that can dock the status column unless told otherwise. */
  async function region(
    wide: boolean, state: ReturnType<typeof snapshot> = snapshot({ recentActions: rows }), onScreen: SessionId | null = null,
    retained: { mainView?: number } = { mainView: 1 }, onConversation = true, dockable = true,
  ) {
    const b = bench()
    b.model.reportConversation(onConversation)
    if (!dockable) b.model.reportDockable(false)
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

  it('shows the goal the learner is on, and the step in hand where nothing else on screen says it', async () => {
    // Beside the conversation of the step on hand the status column has the step and how far along it is: the card
    // keeps to the goal.
    const beside = await region(true, snapshot({
      ...IN_PROGRESS, state: 'action_in_progress', path: [pathItem(1, ACTION.title, 'in_progress')], recentActions: [],
    }), ON_SCREEN)
    const card = within(beside.view.getByText(t('sidebar.current')).parentElement!)
    expect(card.getByRole('button', { name: GOAL.title })).toBeTruthy()
    expect(card.queryByText(`${t('sidebar.step', { n: 1 })} · ${t('type.learn')}`)).toBeNull()
    expect(card.queryByText(t('step.covered', { done: 1, total: 2 }))).toBeNull()
    expect(beside.view.container.querySelector('[style*="--step-progress"]')).toBeNull()
    fireEvent.click(card.getByRole('button', { name: GOAL.title }))
    expect(beside.navigation.selectPanel).toHaveBeenCalledWith('goal')
    // On a page the main column has the step: the card keeps to the goal there too.
    cleanup()
    const onPage = await region(
      true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', recentActions: [] }), null, { mainView: 1 }, false,
    )
    const pageCard = within(onPage.view.getByText(t('sidebar.current')).parentElement!)
    expect(pageCard.queryByText(t('step.covered', { done: 1, total: 2 }))).toBeNull()
    // On a frame too narrow for the column, the card is the one place that says how far along the step is: one of
    // its two standards has evidence, so the line is half full, and says so.
    cleanup()
    const narrow = await region(
      true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', recentActions: [] }), ON_SCREEN, { mainView: 1 }, true, false,
    )
    const narrowCard = within(narrow.view.getByText(t('sidebar.current')).parentElement!)
    expect(narrowCard.getByText(`${t('sidebar.step', { n: 1 })} · ${t('type.learn')}`)).toBeTruthy()
    expect(narrowCard.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    expect(narrow.view.container.querySelector('[style*="--step-progress: 50%"]')).toBeTruthy()
    expect(narrow.view.container.querySelector('[data-empty]')).toBeNull()
    // Beside the conversation of another step the column shows that step, so the card says the one on hand again.
    cleanup()
    const earlier: LearningAction = {
      ...STARTED, id: 'row-9' as typeof ACTION.id, title: '更早的一步', status: 'completed', sessionId: SessionId('session-earlier'),
    }
    const visiting = await region(
      true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', recentActions: [earlier] }), earlier.sessionId,
    )
    const visitingCard = within(visiting.view.getByText(t('sidebar.current')).parentElement!)
    expect(visitingCard.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    // Before the first evidence, and for a step no standard was stored for, no line is drawn; the latter has no count to say either.
    cleanup()
    const bare = await region(true, snapshot({
      ...IN_PROGRESS, state: 'action_in_progress', currentAction: { ...STARTED, successCriteria: [] }, evidence: [], recentActions: [],
    }), ON_SCREEN, { mainView: 1 }, true, false)
    expect(bare.view.container.querySelector('[data-empty][style*="--step-progress: 0%"]')).toBeTruthy()
    expect(bare.view.queryByText(/\d \/ \d/)).toBeNull()
    cleanup()
    const untouched = await region(true, snapshot({ ...IN_PROGRESS, state: 'action_in_progress', evidence: [], recentActions: [] }), ON_SCREEN, {
      mainView: 1,
    }, true, false)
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
    // The column has the step, so the card says the goal and its pause, and nothing of the step.
    const paused = await region(true, snapshot({ ...IN_PROGRESS, goal: { ...GOAL, status: 'paused' }, state: 'paused', recentActions: [] }))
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
    fireEvent.click(icons[3]!)
    expect(navigation.openSession).toHaveBeenCalledWith('session-4')
    // A session row that does not say it fills the main view marks no icon.
    cleanup()
    const unnamed = await region(false, snapshot({ recentActions: rows }), ON_SCREEN, {})
    expect(unnamed.view.getAllByRole('button').map(icon => icon.getAttribute('aria-current'))).toEqual([null, null, null, null])
    // Nor does the Today page, which covers the conversation without closing it.
    cleanup()
    const covered = await region(true, snapshot({ recentActions: rows }), ON_SCREEN, { mainView: 1 }, false)
    expect(covered.view.getAllByRole('button').map(icon => icon.getAttribute('aria-current'))).toEqual(rows.map(() => null))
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
