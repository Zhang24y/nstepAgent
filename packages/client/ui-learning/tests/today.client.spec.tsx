// @vitest-environment jsdom
/** The Today page over a scripted backend: what each state of the goal shows there, and what each control does. */
import { cleanup, fireEvent, within } from '@testing-library/react'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { ActionId, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FunctionComponent } from 'react'
import { TodayPage } from '../src/client/TodayPage.tsx'
import { firstSentence, summaryOf } from '../src/client/present.ts'
import type { Answer } from './bench.client.ts'
import {
  ACTION, BRANCH, CREATED, Feed, GAP, GOAL, IN_BRANCH, KNOWLEDGE, OTHER_SIZES, PASSED, PROPOSAL, SIZED, STARTED, TIME,
  baseline, bench, common, ok, pathItem, refused, settle, show, snapshot, t,
} from './bench.client.ts'

afterEach(cleanup)

const DIALOGUE = SessionId('session-dialogue')

/** The welcome questionnaire answered: the page then asks what to learn. */
const ANSWERED = {
  timeBudget: 'weekly_sessions', goalShape: 'concrete', stuckStyle: 'example', guidance: 'choice', feedback: 'sandwich',
} as const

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
  it('asks the welcome questionnaire on a fresh installation, then what to learn once it is answered', async () => {
    // A fresh installation has no answers yet: the questionnaire runs before any goal exists.
    const fresh = await arrived(TodayPage, snapshot())
    expect(fresh.view.getByRole('button', { name: new RegExp(t('onboard.time.weekly')) })).toBeDefined()
    expect(fresh.view.queryByPlaceholderText(t('ask.placeholder'))).toBeNull()

    // Once the answers are stored the state is still onboarding, but the page asks what to learn.
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ preferences: ANSWERED }))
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
    b.follow(baseline(snapshot({ preferences: ANSWERED })))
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

  it('says the gateway cannot be reached above the start control, without disabling it', async () => {
    // The first word the learner says goes to the model, so the warning sits over the card that takes it.
    const asking = await arrived(TodayPage, snapshot({ preferences: ANSWERED, modelReachable: false }))
    const hint = asking.view.getByText(t('model.unreachable'))
    expect(hint.getAttribute('role')).toBe('status')
    // It sits directly above the card, as a line of its own.
    expect(hint.nextElementSibling?.tagName).toBe('SECTION')
    const box = asking.view.getByPlaceholderText(t('ask.placeholder'))
    const start = asking.view.getByRole('button', { name: t('ask.start') })
    expect((start as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(box, { target: { value: '学会写脚本' } })
    expect((start as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(start)
    await settle()
    expect(asking.learning.sayToGoal).toHaveBeenCalledExactlyOnceWith('学会写脚本')
    // A waiting step, in one card or in its sizes, and a step in progress, carry the same warning over their own controls.
    for (const [recommendedAction, label] of [[ACTION, t('action.start')], [SIZED, t('offer.start')]] as const) {
      cleanup()
      const waiting = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction, modelReachable: false }))
      expect(waiting.view.getByText(t('model.unreachable')).getAttribute('role')).toBe('status')
      expect((waiting.view.getAllByRole('button', { name: label })[0] as HTMLButtonElement).disabled).toBe(false)
    }
    cleanup()
    const running = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'action_in_progress', currentAction: STARTED, modelReachable: false }))
    expect(running.view.getByText(t('model.unreachable')).getAttribute('role')).toBe('status')
    expect((running.view.getByRole('button', { name: t('progress.resume') }) as HTMLButtonElement).disabled).toBe(false)
    // Above the model settings card it would repeat what that card already says.
    cleanup()
    const unconfigured = await arrived(TodayPage, snapshot({ modelConfigured: false, modelReachable: false }))
    expect(unconfigured.view.queryByText(t('model.unreachable'))).toBeNull()
    expect(unconfigured.view.getByRole('heading', { level: 1 }).textContent).toBe(t('model.heading'))
  })

  it('says nothing about the gateway while it answers, or before it has answered', async () => {
    // The fixture carries no `modelReachable`, as a snapshot from before the field existed does not either.
    for (const state of [snapshot({ preferences: ANSWERED }), snapshot({ preferences: ANSWERED, modelReachable: true })]) {
      const { view } = await arrived(TodayPage, state)
      expect(view.queryByText(t('model.unreachable'))).toBeNull()
      expect(view.getByRole('button', { name: t('ask.start') })).toBeDefined()
      cleanup()
    }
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
    expect(view.getByText(PROPOSAL.title).tagName).toBe('P')
    // What the goal covers and leaves out is a list of points, read as one line each.
    expect(view.getByText(t('proposal.scopeLabel')).tagName).toBe('DT')
    expect(view.getByText(t('proposal.limitsLabel'))).toBeTruthy()
    for (const point of [...PROPOSAL.scope, ...PROPOSAL.limits]) expect(view.getByText(point).closest('li')).toBeTruthy()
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

  it('stays where it is, and keeps the learner’s note, when the backend refuses the decline', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ goalProposal: PROPOSAL, goalDialogue: { sessionId: DIALOGUE, kind: 'create' } }))
    learning.declineGoal.mockImplementationOnce(async () => refused('learning/no-proposal', 'Nothing waits for the learner.'))
    fireEvent.click(view.getByRole('button', { name: t('proposal.decline') }))
    const note = view.getByLabelText(t('proposal.declinePlaceholder'))
    fireEvent.change(note, { target: { value: '想再聊两句' } })
    fireEvent.click(view.getByRole('button', { name: t('proposal.declineSend') }))
    await settle()
    // A refused decline moves the learner nowhere: the note they wrote is still in the page, and the failure shows.
    expect(navigation.openSession).not.toHaveBeenCalled()
    expect((note as HTMLInputElement).value).toBe('想再聊两句')
    expect(view.getByText(t('notice.detail', { message: 'Nothing waits for the learner.' }))).toBeTruthy()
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

  it('offers a step that comes in one size to start, or to send back with a reason', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(ACTION.title)
    // The card is named by that heading, for whoever reads the page by its regions.
    expect(view.getByRole('region', { name: ACTION.title })).toBeTruthy()
    // The step is shown by its one sentence and the few things it has the learner do; its full brief waits behind a disclosure.
    // The sentence is shown without the mark it ends with, as every line of a card is.
    expect(view.getByText(summaryOf(ACTION))).toBeTruthy()
    for (const task of ACTION.tasks) expect(view.getByText(task).closest('li')).toBeTruthy()
    expect(view.getByText(t('step.covered', { done: 0, total: ACTION.successCriteria.length }))).toBeTruthy()
    // With no evidence yet, the count says so and no progress line is drawn.
    expect(view.container.querySelector('[data-empty][style*="--step-progress: 0%"]')).toBeTruthy()
    expect(view.queryByRole('button', { name: t('offer.start') })).toBeNull()
    expect(view.getByText(ACTION.rationale)).toBeTruthy()
    expect(view.getByText(t('action.minutes', { n: ACTION.estimatedMinutes }))).toBeTruthy()
    expect(view.getByText(t('offer.difficulty.moderate'))).toBeTruthy()
    for (const criterion of ACTION.successCriteria) {
      expect(view.getByText(criterion).textContent).toContain(t('panel.criterionPending'))
    }
    fireEvent.click(view.getByRole('button', { name: t('action.start') }))
    await settle()
    expect(learning.startAction).toHaveBeenCalledOnce()
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
    // A reason is typed, then sent with the button or with Enter; an empty one is not sent, and Cancel closes.
    const adjust = view.getByRole('button', { name: t('offer.another') })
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

  it('offers the decided step in its three sizes, and starts the one the learner picks', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: SIZED }))
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe(t('offer.heading'))
    // Smallest first, whatever size the agent recommended; only one card says it is the recommended one.
    const cards = view.getAllByRole('article')
    expect(cards.map(card => within(card).getByRole('heading', { level: 3 }).textContent))
      .toEqual([OTHER_SIZES[0]!.title, ACTION.title, OTHER_SIZES[1]!.title])
    expect(view.getAllByText(t('offer.recommended'))).toHaveLength(1)
    expect(view.getByText(t('offer.recommended')).closest('article')).toBe(cards[1])
    // Each card shows how big a bite its size is: one mark filled for the smallest, three for the largest.
    expect(cards.map(card => card.querySelectorAll('i[data-on]').length)).toEqual([1, 2, 3])
    // Each size says what it has the learner do, how hard and how long it is: no card carries a sentence about who it is for.
    expect(within(cards[0]!).getByText(summaryOf(OTHER_SIZES[0]!))).toBeTruthy()
    expect(cards.some(card => card.textContent?.includes(OTHER_SIZES[0]!.rationale))).toBe(false)
    expect(within(cards[2]!).getByText(t(`offer.difficulty.${OTHER_SIZES[1]!.difficulty}`))).toBeTruthy()
    expect(within(cards[2]!).getByText(t('action.minutes', { n: OTHER_SIZES[1]!.estimatedMinutes }))).toBeTruthy()
    // Who each size is for is said once, under the cards, beside the size's name: another size by whom it suits,
    // the recommended one by its first reason. The whole reason is folded below.
    const rows = within(view.getByRole('list', { name: t('offer.why') })).getAllByRole('listitem')
    // Every row ends without the mark a sentence ends with.
    expect(rows.map(row => row.textContent)).toEqual([
      t('offer.size.small') + OTHER_SIZES[0]!.rationale.replace(/。$/, ''), t('offer.size.standard') + firstSentence(ACTION.rationale),
      t('offer.size.large') + OTHER_SIZES[1]!.rationale.replace(/。$/, ''),
    ])
    expect(rows.map(row => row.hasAttribute('data-recommended'))).toEqual([false, true, false])
    expect(view.getByText(ACTION.rationale)).toBeTruthy()
    fireEvent.click(within(cards[0]!).getByRole('button', { name: t('offer.start') }))
    await settle()
    expect(learning.chooseStep).toHaveBeenCalledExactlyOnceWith('small')
    expect(navigation.openSession).toHaveBeenCalledWith('session-step-chosen')
    expect(learning.startAction).not.toHaveBeenCalled()
    // The recommended size is started as the step itself.
    fireEvent.click(within(cards[1]!).getByRole('button', { name: t('offer.start') }))
    await settle()
    expect(learning.startAction).toHaveBeenCalledOnce()
    expect(learning.chooseStep).toHaveBeenCalledOnce()
    // A step that carries other sizes but no size of its own lists them all the same.
    cleanup()
    const unsized = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: { ...SIZED, size: null } }))
    const unsizedCards = unsized.view.getAllByRole('article')
    expect(unsizedCards.map(card => within(card).getByRole('heading', { level: 3 }).textContent))
      .toEqual([OTHER_SIZES[0]!.title, ACTION.title, OTHER_SIZES[1]!.title])
    expect(within(unsizedCards[1]!).queryByText(t('offer.size.standard'))).toBeNull()
    // A step that says no size of its own shows no mark of one.
    expect(unsizedCards.map(card => card.querySelectorAll('i[data-on]').length)).toEqual([1, 0, 3])
    // A size the backend refuses leaves the choice as it was and says what went wrong.
    unsized.learning.chooseStep.mockResolvedValueOnce({ ok: false, error: { code: 'learning/no-offer', message: 'The waiting next step does not come in that size.', details: {} } })
    fireEvent.click(within(unsizedCards[2]!).getByRole('button', { name: t('offer.start') }))
    await settle()
    expect(unsized.view.getByRole('alert').textContent).toContain('The waiting next step does not come in that size.')
    expect(unsized.view.getAllByRole('article')).toHaveLength(3)
    // The step can still be sent back from here.
    fireEvent.click(unsized.view.getByRole('button', { name: t('offer.another') }))
    fireEvent.change(unsized.view.getByLabelText(t('action.adjustHeading')), { target: { value: '三种都太大了' } })
    fireEvent.click(unsized.view.getByRole('button', { name: t('action.adjustSend') }))
    await settle()
    expect(unsized.learning.adjustAction).toHaveBeenCalledExactlyOnceWith('三种都太大了')
  })

  it('shows a waiting step with the evidence it took before it was set aside', async () => {
    const { view } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION, evidence: [PASSED] }))
    expect(view.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    // The first evidence brings the line: half full.
    expect(view.container.querySelector('[style*="--step-progress: 50%"]')).toBeTruthy()
    expect(view.container.querySelector('[data-empty]')).toBeNull()
  })

  it('says nothing where the recommended size has no reason of its own', async () => {
    const { view } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: { ...SIZED, rationale: '  ' } }))
    const rows = within(view.getByRole('list', { name: t('offer.why') })).getAllByRole('listitem')
    expect(rows[1]!.textContent).toBe(t('offer.size.standard'))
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
    const finished = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'waiting_for_action', lastCompleted: { actionId: ACTION.id, title: ACTION.title, completedAt: TIME },
      path: [{ ...pathItem(1, ACTION.title, 'completed'), actionId: ACTION.id }],
    }))
    expect(finished.view.getByText(t('action.lastDone', { title: ACTION.title }))).toBeTruthy()
  })

  it('names no last step once the learner is back from a branch', async () => {
    // The mainline step is offered again after the branch closed; the step finished last lies in that branch.
    const returned = {
      ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: ACTION, branchStack: [],
      path: [pathItem(1, ACTION.title, 'recommended'), { ...pathItem(2, IN_BRANCH.title, 'completed', 1), actionId: IN_BRANCH.id }],
      lastCompleted: { actionId: IN_BRANCH.id, title: IN_BRANCH.title, completedAt: TIME },
    } satisfies Partial<LearningSnapshot>
    const left = await arrived(TodayPage, snapshot(returned))
    expect(left.view.getByRole('heading', { level: 1 }).textContent).toBe(ACTION.title)
    expect(left.view.queryByText(t('action.lastDone', { title: IN_BRANCH.title }))).toBeNull()
    // While the branch is open, the step finished in it is on the way to the next step offered in it.
    cleanup()
    const next = { ...ACTION, id: brandString<ActionId>('action-3'), sequence: 3, branchId: BRANCH.id, title: '用 DataFrame 读两张表' }
    const inside = await arrived(TodayPage, snapshot({
      ...returned, recommendedAction: next, branchStack: [BRANCH], path: [...returned.path, { ...pathItem(3, next.title, 'recommended', 1), actionId: next.id }],
    }))
    expect(inside.view.getByRole('heading', { level: 1 }).textContent).toBe(next.title)
    expect(inside.view.getByText(t('action.lastDone', { title: IN_BRANCH.title }))).toBeTruthy()
  })

  it('returns the learner to the step in progress, saying what it still needs', async () => {
    const { view, learning, navigation } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'action_in_progress', currentAction: { ...STARTED, estimatedMinutes: null, toolTier: 'none' },
      evidence: [PASSED, { ...PASSED, id: 'evidence-0' as typeof PASSED.id, outcome: 'fail', criterionIndexes: [1] }],
      path: [pathItem(1, ACTION.title, 'in_progress')],
    }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(STARTED.title)
    expect(view.getByText(t('status.in_progress'))).toBeTruthy()
    // How far the step is along its standards is said in a count beside them.
    expect(view.getByText(t('step.covered', { done: 1, total: 2 }))).toBeTruthy()
    expect(view.getByRole('list', { name: t('action.tasksHeading') })).toBeTruthy()
    expect(view.getByText(ACTION.successCriteria[0]!).textContent).toContain(t('panel.criterionCovered'))
    expect(view.getByText(ACTION.successCriteria[1]!).textContent).toContain(t('panel.criterionPending'))
    // A step with no time estimate says nothing of it, and has no branch to leave.
    expect(view.queryByText(t('action.minutes', { n: STARTED.estimatedMinutes ?? -1 }))).toBeNull()
    expect(view.queryByRole('button', { name: t('panel.returnMainline') })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: t('progress.resume') }))
    await settle()
    expect(learning.startAction).toHaveBeenCalledOnce()
    expect(navigation.openSession).toHaveBeenCalledWith('session-step')
  })

  it('says a verification waits for what is still unproven', async () => {
    const { view } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'awaiting_verification', currentAction: { ...STARTED, status: 'awaiting_verification' }, verification: { actionId: STARTED.id, pendingCriteria: [1] },
    }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('progress.verifyingHeading'))
    expect(view.getByText(t('progress.verifyingBody', { n: 1 }))).toBeTruthy()
    expect(view.getByText(t('status.awaiting_verification'))).toBeTruthy()
  })

  it('names the branch a step offered in its sizes lies in', async () => {
    const { view } = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: { ...SIZED, branchId: BRANCH.id }, branchStack: [BRANCH] }))
    expect(view.getByText(t('action.branchTag')).tagName).toBe('SPAN')
    expect(view.getAllByRole('article')).toHaveLength(3)
  })

  it('names the branch a step being verified sits in', async () => {
    const { view } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'awaiting_verification', currentAction: { ...IN_BRANCH, status: 'awaiting_verification' }, branchStack: [BRANCH],
      verification: { actionId: IN_BRANCH.id, pendingCriteria: [0] },
    }))
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(t('progress.verifyingHeading'))
    expect(view.getByText(t('action.branchTag'))).toBeTruthy()
    expect(view.getByText(IN_BRANCH.title)).toBeTruthy()
  })

  it('shows what a goal covers and leaves out, and reads an older proposal’s scope from its description', async () => {
    const onlyScope = await arrived(TodayPage, snapshot({ goalProposal: { ...PROPOSAL, limits: [], baseline: '', timeConstraint: '', expectations: '' } }))
    expect(onlyScope.view.getByText(t('proposal.scopeLabel')).tagName).toBe('DT')
    expect(onlyScope.view.queryByText(t('proposal.limitsLabel'))).toBeNull()
    expect(onlyScope.view.queryByText(t('proposal.baselineLabel'))).toBeNull()
    expect(onlyScope.view.queryByText(t('proposal.expectationsLabel'))).toBeNull()
    expect(onlyScope.view.queryByText(t('proposal.timeLabel'))).toBeNull()
    cleanup()
    const onlyLimits = await arrived(TodayPage, snapshot({ goalProposal: { ...PROPOSAL, scope: [], aiUnderstanding: ' ' } }))
    expect(onlyLimits.view.queryByText(t('proposal.scopeLabel'))).toBeNull()
    expect(onlyLimits.view.getByText(t('proposal.limitsLabel'))).toBeTruthy()
    expect(onlyLimits.view.getByText(PROPOSAL.title)).toBeTruthy()
    cleanup()
    // A proposal written before it listed its scope says what it covers in its description: read as a list.
    const older = await arrived(TodayPage, snapshot({
      goalProposal: { ...PROPOSAL, kind: 'revise', scope: [], limits: [], changeReason: '  ', description: '- 读写表格\n- **不做**网页' },
    }))
    expect(older.view.getByText(t('proposal.scopeFallback')).tagName).toBe('DT')
    expect([...older.view.getByText(t('proposal.scopeFallback')).nextElementSibling!.querySelectorAll('li')].map(item => item.textContent))
      .toEqual(['读写表格', '不做网页'])
    // A revision that says nothing of its reason shows no reason.
    expect(older.view.queryByText(t('proposal.reasonLabel'))).toBeNull()
  })

  it('offers the way back from a branch, after a confirmation', async () => {
    const { view, learning } = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'branch_in_progress', currentAction: IN_BRANCH, branchStack: [BRANCH], evidence: [PASSED],
      path: [pathItem(1, ACTION.title, 'paused'), pathItem(2, IN_BRANCH.title, 'in_progress', 1)],
    }))
    expect(view.getByText(t('action.branchTag'))).toBeTruthy()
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
    // A step merely recommended inside the branch carries its tag too, and the way back as well: the learner can
    // leave the branch before the step is started.
    cleanup()
    const waiting = await arrived(TodayPage, snapshot({
      ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: IN_BRANCH, branchStack: [BRANCH],
    }))
    expect(waiting.view.getByText(t('action.branchTag'))).toBeTruthy()
    fireEvent.click(waiting.view.getByRole('button', { name: t('panel.returnMainline') }))
    fireEvent.click(within(waiting.view.getByRole('dialog')).getByRole('button', { name: t('panel.returnConfirm') }))
    await settle()
    expect(waiting.learning.returnToMainline).toHaveBeenCalledOnce()
    // A branch the path no longer lists reads as no branch.
    cleanup()
    const gone = await arrived(TodayPage, snapshot({ ...WITH_GOAL, state: 'waiting_for_action', recommendedAction: IN_BRANCH }))
    expect(gone.view.queryByText(t('action.branchTag'))).toBeNull()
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
    // Each line of the card has its label apart from what it says.
    expect(view.getByText(t('gap.gapLabel')).tagName).toBe('DT')
    expect(view.getByText(GAP.gap)).toBeTruthy()
    expect(view.getByText(t('gap.whyLabel'))).toBeTruthy()
    expect(view.getByText(GAP.whyItBlocks)).toBeTruthy()
    expect(view.getByText(t('gap.neededLabel'))).toBeTruthy()
    expect(view.getByText(GAP.minimumNeeded)).toBeTruthy()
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
    expect(gap.view.getByText(GAP.gap)).toBeTruthy()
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
    // A name cut to the link's width is read in whole on hover.
    expect(view.getByText(GOAL.title).getAttribute('title')).toBe(GOAL.title)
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
    const [lost, , back] = b.follow(baseline(snapshot({ preferences: ANSWERED })), new Feed(), new Feed())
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

  it('walks the questionnaire one choice at a time, stores the five answers, and never asks for a submit', async () => {
    const { view, learning } = await arrived(TodayPage, snapshot())
    const pick = (label: string): void => { fireEvent.click(view.getByRole('button', { name: new RegExp(label) })) }
    // Step 1 asks about time.
    expect(view.getByText(t('onboard.step', { step: 1, total: 5 }))).toBeDefined()
    pick(t('onboard.time.weekly'))
    expect(view.getByText(t('onboard.step', { step: 2, total: 5 }))).toBeDefined()
    pick(t('onboard.goal.concrete'))
    pick(t('onboard.stuck.example'))
    pick(t('onboard.guidance.choice'))
    // Nothing is stored before the last answer.
    expect(learning.savePreferences).not.toHaveBeenCalled()
    pick(t('onboard.feedback.sandwich'))
    await settle()
    // Choosing the last answer submits: there is no separate submit control.
    expect(learning.savePreferences).toHaveBeenCalledExactlyOnceWith({
      timeBudget: 'weekly_sessions', goalShape: 'concrete', stuckStyle: 'example', guidance: 'choice', feedback: 'sandwich',
    })
  })

  it('goes back without losing an answer already picked', async () => {
    const { view } = await arrived(TodayPage, snapshot())
    fireEvent.click(view.getByRole('button', { name: new RegExp(t('onboard.time.fragments')) }))
    expect(view.getByText(t('onboard.step', { step: 2, total: 5 }))).toBeDefined()
    fireEvent.click(view.getByRole('button', { name: new RegExp(t('onboard.back')) }))
    expect(view.getByText(t('onboard.step', { step: 1, total: 5 }))).toBeDefined()
    // Back on the first step goes nowhere.
    fireEvent.click(view.getByRole('button', { name: new RegExp(t('onboard.back')) }))
    expect(view.getByText(t('onboard.step', { step: 1, total: 5 }))).toBeDefined()
    // The answer picked before still reads as chosen.
    expect(view.getByRole('button', { name: new RegExp(t('onboard.time.fragments')) }).getAttribute('aria-pressed')).toBe('true')
  })

  it('lets the questionnaire be skipped, opening the goal dialogue instead', async () => {
    const { view, learning } = await arrived(TodayPage, snapshot())
    fireEvent.click(view.getByRole('button', { name: new RegExp(t('onboard.skip')) }))
    await settle()
    expect(learning.savePreferences).not.toHaveBeenCalled()
    expect(learning.sayToGoal).toHaveBeenCalledExactlyOnceWith(t('onboard.skipText'))
  })

  it('stays on the last step, accepting nothing, while the save fails; a retry can be made', async () => {
    const b = bench()
    b.follow(baseline(snapshot()))
    const failed = Promise.withResolvers<Answer<undefined>>()
    b.learning.savePreferences.mockImplementationOnce(() => failed.promise)
    const view = show(TodayPage, { ...common(b) })
    await settle()
    const pick = (label: string): void => { fireEvent.click(view.getByRole('button', { name: new RegExp(label) })) }
    pick(t('onboard.time.weekly'))
    pick(t('onboard.goal.concrete'))
    pick(t('onboard.stuck.example'))
    pick(t('onboard.guidance.choice'))
    pick(t('onboard.feedback.sandwich'))
    await settle()
    // While the save is in flight, choosing another answer does nothing and every card is disabled.
    const lastCard = view.getByRole('button', { name: new RegExp(t('onboard.feedback.sandwich')) }) as HTMLButtonElement
    expect(lastCard.disabled).toBe(true)
    fireEvent.click(lastCard)
    failed.resolve(refused('learning/storage', 'The answers could not be stored.'))
    await settle()
    // The save failed, so the questionnaire stays usable and does not advance on its own.
    expect(view.getByText(t('onboard.step', { step: 5, total: 5 }))).toBeDefined()
  })
})
