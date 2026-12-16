// @vitest-environment jsdom
/** What a learning conversation keeps of the coding product's controls, the product's mark, and the pieces every surface shares. */
import { act, cleanup, fireEvent, within } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ActionId, BranchId, CompleteResult, EvidenceId, LearningActionType, LearningPathItem,
} from '@deepseek-ai/dsh-learning/types'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LearningBrandMark, LearningBrandName } from '../src/client/Brand.tsx'
import {
  InstructionCaption, LearningPlaceholder, LearningTurnProcess, Nothing, StepTailNote, isInstructionSource, placeholderKey, stepTailState,
} from '../src/client/chrome.tsx'
import { GoalIcon, TodayIcon } from '../src/client/PanelIcons.tsx'
import { SettingsNoticeLink } from '../src/client/SettingsNoticeLink.tsx'
import {
  CriteriaList, KnowledgeList, Notice, PathList, Prose, Skeleton, StreamStatus, TypeTag, UnavailableCard, Working,
  actionStatusLabel, actionTypeLabel, byStanding, coveredIndexes, formatDate, masteryLabel, pathStateOf,
} from '../src/client/parts.tsx'
import {
  ACTION, BRANCH, DIALOGUE, GAP, GOAL, KNOWLEDGE, OTHER_SIZES, PASSED, PROPOSAL, SIZED, STARTED, TIME, baseline, bench, common, ok,
  pathItem, redraw, settle, show, snapshot, t,
} from './bench.client.ts'

afterEach(cleanup)

/**
 * Say that a glow has played. jsdom has no `AnimationEvent`, so there React listens for the vendor-prefixed
 * name of the event; a browser sends the plain one.
 * @param element - the element whose animation ended.
 */
function playGlow(element: HTMLElement): void {
  fireEvent(element, new Event('webkitAnimationEnd', { bubbles: true }))
}

describe('what a learning conversation keeps', () => {
  const session = SessionId('session-42')

  it('renders nothing where the coding product had a control', () => {
    expect(Nothing()).toBeNull()
  })

  it('names what to write for each kind of conversation on screen', async () => {
    const verifying = snapshot({ state: 'awaiting_verification', currentAction: { ...STARTED, status: 'awaiting_verification' } })
    expect(placeholderKey(null, session)).toBe('composer.step')
    expect(placeholderKey(snapshot({ goalDialogue: { sessionId: session, kind: 'revise' } }), session)).toBe('composer.goal')
    expect(placeholderKey(verifying, STARTED.sessionId!)).toBe('composer.verify')
    expect(placeholderKey(snapshot({ currentAction: STARTED }), STARTED.sessionId!)).toBe('composer.step')
    // A conversation of a step that is over, and of a step a branch set aside that is not over.
    expect(placeholderKey(verifying, session)).toBe('composer.revisit')
    const setAside = snapshot({
      goal: GOAL, lastCompleted: null, currentAction: { ...STARTED, id: brandString<ActionId>('action-branch'), sessionId: SessionId('session-branch') },
      recentActions: [{ ...STARTED, status: 'paused' }],
    })
    expect(placeholderKey(setAside, STARTED.sessionId!)).toBe('composer.setAside')
    expect(placeholderKey(snapshot({ ...setAside, recentActions: [{ ...STARTED, status: 'completed' }] }), STARTED.sessionId!)).toBe('composer.revisit')
    const b = bench()
    b.follow(baseline(snapshot({ goalDialogue: { sessionId: session, kind: 'create' } })))
    await settle()
    const view = show(LearningPlaceholder, { matched: { sessionId: session }, useLearning: b.useLearning, t })
    expect(view.container.textContent).toBe(t('composer.goal'))
  })

  it('marks a message the product itself sent, and tells it from the learner’s words', () => {
    expect(isInstructionSource({ kind: 'nstep-learning', form: 'instructions' })).toBe(true)
    expect(isInstructionSource({ kind: 'user' })).toBe(false)
    expect(isInstructionSource(null)).toBe(false)
    expect(isInstructionSource('user')).toBe(false)
    expect(show(InstructionCaption, { t, matched: true }).container.textContent).toBe(t('composer.instructionSent'))
  })

  it('leaves no row above a turn that ended well, and a line above one that was stopped or failed', () => {
    const turnNode = (status: string, reason?: string) => ({
      location: { kind: 'turn', turn: { status, end: reason === undefined ? undefined : { data: { reason: { kind: reason } } } } },
    }) as never
    // A turn still running has no row yet.
    expect(show(LearningTurnProcess, { t, node: turnNode('open') }).container.textContent).toBe('')
    cleanup()
    // A turn that ended well is announced to a screen reader, and shows nothing.
    const done = show(LearningTurnProcess, { t, node: turnNode('closed', 'completed') })
    expect(done.getByRole('status').textContent).toBe(t('turn.done'))
    expect(done.container.querySelector('p')).toBeNull()
    for (const reason of ['aborted', 'interrupted']) {
      cleanup()
      expect(show(LearningTurnProcess, { t, node: turnNode('closed', reason) }).getByRole('status').textContent).toBe(t('turn.stopped'))
    }
    // A turn that ended any other way than well did not finish, whatever the harness calls that reason.
    for (const reason of ['error', 'blocked', 'max-tokens']) {
      cleanup()
      expect(show(LearningTurnProcess, { t, node: turnNode('closed', reason) }).getByRole('status').textContent).toBe(t('turn.failed'))
    }
    // A node that belongs to no turn says nothing either.
    cleanup()
    expect(show(LearningTurnProcess, { t, node: { location: { kind: 'message' } } as never }).container.textContent).toBe('')
  })

  it('says where the learner stands in the conversation of a step', () => {
    const done = { actionId: STARTED.id, title: STARTED.title, completedAt: TIME }
    const finished = { ...STARTED, status: 'completed' as const }
    const over = { goal: GOAL, lastCompleted: done, recentActions: [finished] }
    const both = [PASSED, { ...PASSED, id: brandString<EvidenceId>('evidence-2'), criterionIndexes: [1] }]
    const failed = { phase: 'failed', trigger: 'action_completed', error: 'no model' } as const
    // Nothing is said before the first frame, or in any conversation but the step's own.
    expect(stepTailState(null, STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both }), session)).toBeNull()
    // A step in progress can be finished ahead of the evidence, and is ready once every standard is met.
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED] }), STARTED.sessionId!)).toBe('early')
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both }), STARTED.sessionId!)).toBe('ready')
    // A gap an agent reported or a pause it suggested is answered on the Today page: the note speaks only of the step.
    const proposed = snapshot({ goal: GOAL, currentAction: STARTED, evidence: both, pauseProposal: true, gapFlags: [{ ...GAP, status: 'open' }] })
    expect(stepTailState(proposed, STARTED.sessionId!)).toBe('ready')
    expect(stepTailState(snapshot({ ...proposed, evidence: [PASSED] }), STARTED.sessionId!)).toBe('early')
    // A step being verified leaves the saying to its questions.
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: { ...STARTED, status: 'awaiting_verification' }, evidence: both }), STARTED.sessionId!)).toBeNull()
    // Nothing is said of another conversation, or of a step nothing leads on from.
    expect(stepTailState(snapshot({ ...over, recentActions: [] }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot(over), session)).toBeNull()
    expect(stepTailState(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: null }), STARTED.sessionId!)).toBeNull()
    // A next step that was not decided says so.
    expect(stepTailState(snapshot({ ...over, state: 'blocked', decision: failed }), STARTED.sessionId!)).toBe('failed')
    // A goal at rest says nothing.
    expect(stepTailState(snapshot({ ...over, state: 'paused', goal: { ...GOAL, status: 'paused' } }), STARTED.sessionId!)).toBeNull()
    // The next step is being decided, then waits to be started, and the goal may end with the step. While a gap or a
    // suggested pause waits for the learner on the Today page, the note says only that the step is over.
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision' }), STARTED.sessionId!)).toBe('deciding')
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', pauseProposal: true }), STARTED.sessionId!)).toBe('resting')
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', gapFlags: [{ ...GAP, status: 'open' }] }), STARTED.sessionId!)).toBe('resting')
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'action_completed' } }), STARTED.sessionId!)).toBe('deciding')
    expect(stepTailState(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: ACTION }), STARTED.sessionId!)).toBe('waiting')
    expect(stepTailState(snapshot({ ...over, state: 'goal_completed', goal: { ...GOAL, status: 'completed' } }), STARTED.sessionId!)).toBe('over')
    // A change of the goal waits in the conversation that proposed it, and in the one of the step in hand; in the
    // conversation of a finished step it is the Today page's, and the note says only that the step is over.
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', goalProposal: PROPOSAL }), STARTED.sessionId!)).toBe('resting')
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED], goalProposal: PROPOSAL }), STARTED.sessionId!)).toBe('proposal')
    const dialogue = snapshot({ goalDialogue: { sessionId: DIALOGUE, kind: 'create' }, goalProposal: PROPOSAL })
    expect(stepTailState(dialogue, DIALOGUE)).toBe('proposal')
    expect(stepTailState(dialogue, session)).toBeNull()
    // A step a branch set aside says it comes back; a step another replaced says it is gone. A paused goal is no branch.
    // The branch's own step is the one on hand meanwhile.
    const setAside = {
      ...over, lastCompleted: null, currentAction: { ...STARTED, id: brandString<ActionId>('action-branch'), sessionId: SessionId('session-branch'), branchId: BRANCH.id },
      recentActions: [{ ...STARTED, status: 'paused' as const }], branchStack: [BRANCH], state: 'branch_in_progress' as const,
    }
    expect(stepTailState(snapshot(setAside), STARTED.sessionId!)).toBe('set-aside')
    expect(stepTailState(snapshot({ ...setAside, goal: { ...GOAL, status: 'paused' } }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ ...setAside, branchStack: [] }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ ...setAside, recentActions: [{ ...STARTED, status: 'replaced' as const }] }), STARTED.sessionId!)).toBe('replaced')
    // A step that ended with its branch says that: no step took its place.
    const branchStep = { ...STARTED, id: brandString<ActionId>('action-branch'), sessionId: SessionId('session-branch'), branchId: BRANCH.id, status: 'replaced' as const }
    expect(stepTailState(snapshot({ ...over, recentActions: [finished, branchStep] }), branchStep.sessionId)).toBe('branch-ended')
    expect(stepTailState(snapshot({ ...over, recentActions: [finished, branchStep], branchStack: [BRANCH] }), branchStep.sessionId)).toBe('replaced')
  })

  it('says under a step’s conversation where the learner stands and gives the way on, under the last turn alone', async () => {
    const done = { actionId: STARTED.id, title: STARTED.title, completedAt: TIME }
    const finished = { ...STARTED, status: 'completed' as const }
    const over = { goal: GOAL, lastCompleted: done, recentActions: [finished] }
    const both = [PASSED, { ...PASSED, id: brandString<EvidenceId>('evidence-2'), criterionIndexes: [1] }]
    const setAside = {
      ...over, lastCompleted: null, currentAction: { ...STARTED, id: brandString<ActionId>('action-branch'), sessionId: SessionId('session-branch'), branchId: BRANCH.id },
      recentActions: [{ ...STARTED, status: 'paused' as const }], branchStack: [BRANCH], state: 'branch_in_progress' as const,
    }
    const b = bench()
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED] })))
    await settle()
    const tail = { turn: { status: 'closed' } as never, seq: 9, openFile: () => {}, last: true }
    // A turn that is not the conversation's last says nothing.
    expect(show(StepTailNote, { ...common(b), ...tail, last: false, sessionId: STARTED.sessionId! }).container.textContent).toBe('')
    cleanup()
    const note = show(StepTailNote, { ...common(b), ...tail, sessionId: STARTED.sessionId! })
    const card = (): HTMLElement => note.container.querySelector<HTMLElement>('[data-step-tail]')!
    // A standard still lacks evidence: the card offers to finish the step ahead of the evidence. Nothing arrived to
    // draw the eye, so it does not glow.
    expect(card().getAttribute('data-step-tail')).toBe('early')
    expect(card().hasAttribute('data-glow')).toBe(false)
    expect(note.queryByText(t('turn.stepReady'))).toBeNull()
    fireEvent.click(note.getByRole('button', { name: t('panel.finishEarly') }))
    await settle()
    expect(b.learning.requestComplete).toHaveBeenCalledOnce()
    // Every standard is met: the step is finished from where the conversation ends. The way arrives once, and the
    // card that carries it glows as it appears; the glow leaves once it has played and does not return.
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
    await settle()
    expect(note.getByText(t('turn.stepReady')).getAttribute('role')).toBe('status')
    expect(card().hasAttribute('data-glow')).toBe(true)
    expect(note.queryByRole('button', { name: t('panel.finishEarly') })).toBeNull()
    // An animation that ends inside the card is not the glow: the card glows on until its own ends.
    fireEvent(note.getByRole('button', { name: t('panel.complete') }), new Event('webkitAnimationEnd', { bubbles: true }))
    expect(card().hasAttribute('data-glow')).toBe(true)
    playGlow(card())
    expect(card().hasAttribute('data-glow')).toBe(false)
    // While the request is under way the card says so in the same place and its button waits: a second click
    // sends nothing.
    let release: ((value: ReturnType<typeof ok<CompleteResult>>) => void) | undefined
    b.learning.requestComplete.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    fireEvent.click(note.getByRole('button', { name: t('panel.complete') }))
    await settle()
    expect(note.getByText(t('turn.completing')).getAttribute('role')).toBe('status')
    expect((note.getByRole('button', { name: t('panel.complete') }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(note.getByRole('button', { name: t('panel.complete') }))
    expect(b.learning.requestComplete).toHaveBeenCalledTimes(2)
    release?.(ok<CompleteResult>({ kind: 'completed' }))
    await settle()
    expect(note.getByText(t('turn.stepReady'))).toBeTruthy()
    // The step is over and its next step is being decided; the card says how long that takes.
    b.follow(baseline(snapshot({ ...over, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'action_completed' } })))
    await settle()
    expect(note.getByText(t('turn.stepDone'))).toBeTruthy()
    expect(note.container.textContent).toContain(t('turn.nextDeciding'))
    expect(note.getByText(t('turn.nextDecidingHint'))).toBeTruthy()
    expect(note.queryByRole('button')).toBeNull()
    // What came after the step waits for the learner on the Today page: the note says the step is over, and nothing more.
    b.follow(baseline(snapshot({ ...over, state: 'awaiting_decision', pauseProposal: true })))
    await settle()
    expect(note.getByText(t('turn.stepDone'))).toBeTruthy()
    expect(note.queryByRole('button')).toBeNull()
    expect(note.container.textContent).not.toContain(t('turn.nextDeciding'))
    // The next step waits in its sizes: it is chosen right there. The card glows as the sizes arrive, and offers the
    // Today page as the way to read the step in full and to ask for another.
    b.follow(baseline(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: SIZED })))
    await settle()
    expect(card().getAttribute('data-step-tail')).toBe('waiting')
    expect(card().hasAttribute('data-glow')).toBe(true)
    playGlow(card())
    expect(card().hasAttribute('data-glow')).toBe(false)
    const rows = within(note.container).getByRole('region', { name: t('panel.next') })
    expect(within(rows).getAllByRole('button')).toHaveLength(3)
    fireEvent.click(within(rows).getAllByRole('button')[0]!)
    expect(b.learning.chooseStep).toHaveBeenCalledWith('small')
    await settle()
    // The size the agent recommends is the one started by the step's own start.
    fireEvent.click(within(rows).getAllByRole('button')[1]!)
    expect(b.learning.startAction).toHaveBeenCalledOnce()
    await settle()
    fireEvent.click(note.getByRole('button', { name: t('panel.detailToday') }))
    expect(b.navigation.selectPanel).toHaveBeenCalledWith('today')
    // A step inside a branch says so above its sizes; sizes that share their title have the title said once above
    // them, and each row says what that size has the learner do.
    b.follow(baseline(snapshot({
      ...over, state: 'waiting_for_action', branchStack: [BRANCH],
      recommendedAction: { ...SIZED, branchId: BRANCH.id, alternatives: OTHER_SIZES.map(size => ({ ...size, title: SIZED.title })) },
    })))
    await settle()
    const inBranch = within(note.container).getByRole('region', { name: t('panel.next') })
    expect(within(inBranch).getByText(t('action.branchTag'))).toBeTruthy()
    expect(within(inBranch).getAllByText(SIZED.title)).toHaveLength(1)
    const offered = within(inBranch).getAllByRole('button').map(button => button.textContent ?? '')
    expect(offered).toHaveLength(3)
    expect(offered[0]?.startsWith(t('offer.size.small'))).toBe(true)
    expect(offered[2]?.startsWith(t('offer.size.large'))).toBe(true)
    for (const [index, text] of [OTHER_SIZES[0]!.summary, SIZED.summary, OTHER_SIZES[1]!.summary].entries()) {
      expect(offered[index]).toContain(text.split('。')[0] ?? '')
    }
    // A next step that comes in one size is started from the card, which names it.
    b.follow(baseline(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: ACTION })))
    await settle()
    expect(note.getByText(ACTION.title)).toBeTruthy()
    fireEvent.click(note.getByRole('button', { name: t('action.start') }))
    await settle()
    expect(b.learning.startAction).toHaveBeenCalledTimes(2)
    // The next step was not decided: the conversation says so and offers to ask for it again.
    b.follow(baseline(snapshot({ ...over, state: 'blocked', decision: { phase: 'failed', trigger: 'action_completed', error: 'no model' } })))
    await settle()
    expect(note.getByText(t('turn.nextFailed'))).toBeTruthy()
    expect(note.getByText(t('blocked.hint'))).toBeTruthy()
    fireEvent.click(note.getByRole('button', { name: t('blocked.retry') }))
    expect(b.learning.retryDecision).toHaveBeenCalledOnce()
    // The goal ended with the step: the way on is the goal's page.
    b.follow(baseline(snapshot({ ...over, state: 'goal_completed', goal: { ...GOAL, status: 'completed' } })))
    await settle()
    expect(note.getByText(t('turn.goalDone'))).toBeTruthy()
    fireEvent.click(note.getByRole('button', { name: t('done.viewGoal') }))
    expect(b.navigation.selectPanel).toHaveBeenLastCalledWith('goal')
    // The step a branch set aside says so, and the way on is the Today page; a step another replaced says so alone.
    b.follow(baseline(snapshot(setAside)))
    await settle()
    expect(note.getByText(t('turn.stepSetAside'))).toBeTruthy()
    fireEvent.click(note.getByRole('button', { name: t('turn.nextChoose') }))
    expect(b.navigation.selectPanel).toHaveBeenLastCalledWith('today')
    b.follow(baseline(snapshot({ ...setAside, recentActions: [{ ...STARTED, status: 'replaced' }], branchStack: [] })))
    await settle()
    expect(note.getByText(t('turn.stepReplaced'))).toBeTruthy()
    expect(note.queryByRole('button')).toBeNull()
    // A step that ended with its branch says so alone.
    b.follow(baseline(snapshot({
      ...over, recentActions: [
        { ...STARTED, id: brandString<ActionId>('action-branch'), sessionId: SessionId('session-branch'), branchId: BRANCH.id, status: 'replaced' },
      ],
    })))
    await settle()
    const branchNote = show(StepTailNote, { ...common(b), ...tail, sessionId: SessionId('session-branch') })
    expect(branchNote.getByText(t('turn.branchEnded'))).toBeTruthy()
    expect(branchNote.queryByRole('button')).toBeNull()
    // A conversation whose step has nothing to say here shows no note at all.
    b.follow(baseline(snapshot({ ...over, state: 'paused', goal: { ...GOAL, status: 'paused' } })))
    await settle()
    expect(note.container.textContent).toBe('')
    // A change the agent proposed in the conversation of the step in hand waits there, as the card it is confirmed on;
    // declining it sends the learner's note where the proposal was made.
    b.follow(baseline(snapshot({
      goal: GOAL, currentAction: STARTED, evidence: [PASSED], goalProposal: { ...PROPOSAL, kind: 'revise', changeReason: '只学读表' },
    })))
    await settle()
    expect(note.getByText('只学读表')).toBeTruthy()
    expect(card()).toBeNull()
    fireEvent.click(note.getByRole('button', { name: t('proposal.decline') }))
    fireEvent.change(note.getByRole('textbox'), { target: { value: '范围再小一点' } })
    fireEvent.click(note.getByRole('button', { name: t('proposal.declineSend') }))
    expect(b.learning.declineGoal).toHaveBeenCalledWith('范围再小一点')
    await settle()
    fireEvent.click(note.getByRole('button', { name: t('proposal.confirmRevise') }))
    expect(b.learning.confirmGoal).toHaveBeenCalledOnce()
    expect(b.navigation.selectPanel).toHaveBeenLastCalledWith('today')
    // A conversation opened on the goal dialogue with a proposal waiting carries the card too.
    b.follow(baseline(snapshot({ goalDialogue: { sessionId: DIALOGUE, kind: 'create' }, goalProposal: PROPOSAL })))
    await settle()
    const dialogue = show(StepTailNote, { ...common(b), ...tail, sessionId: DIALOGUE })
    expect(dialogue.getByRole('button', { name: t('proposal.confirmCreate') })).toBeTruthy()
    fireEvent.click(dialogue.getByRole('button', { name: t('proposal.confirmCreate') }))
    expect(b.learning.confirmGoal).toHaveBeenCalledTimes(2)
    // A conversation opened while its step is already met shows the card glowing once, as it appears.
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
    await settle()
    // The page is opened anew: nothing of the conversation's card is remembered.
    const opened = bench()
    opened.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
    await settle()
    const reopened = show(StepTailNote, { ...common(opened), ...tail, sessionId: STARTED.sessionId! })
    expect(reopened.container.querySelector('[data-step-tail="ready"][data-glow]')).not.toBeNull()
    playGlow(reopened.container.querySelector<HTMLElement>('[data-step-tail]')!)
    expect(reopened.container.querySelector('[data-glow]')).toBeNull()
  })

  it('glows the card once for each arrival of the way to finish, and not when the note is drawn again under a new turn', async () => {
    const b = bench()
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED] })))
    await settle()
    const both = [PASSED, { ...PASSED, id: brandString<EvidenceId>('evidence-3'), criterionIndexes: [1] }]
    const tail = { turn: { status: 'closed' } as never, seq: 9, openFile: () => {}, last: true }
    const under = (turn: number) =>
      show(StepTailNote, { ...common(b), ...tail, turn: { seq: turn } as never, sessionId: STARTED.sessionId! })
    const marked = (view: ReturnType<typeof under>): boolean => view.container.querySelector('[data-glow]') !== null
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
    await settle()
    const first = under(9)
    expect(marked(first)).toBe(true)
    playGlow(first.container.querySelector<HTMLElement>('[data-step-tail]')!)
    // A turn of the agent ends above the note while the way is still there: the note is drawn again under the new
    // turn, and nothing arrived, so it does not glow.
    first.unmount()
    const moved = under(10)
    expect(moved.container.querySelector('[data-step-tail]')?.getAttribute('data-step-tail')).toBe('ready')
    expect(marked(moved)).toBe(false)
    // The way leaves, and arrives again: the card glows again.
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED] })))
    await settle()
    expect(moved.container.querySelector('[data-step-tail]')?.getAttribute('data-step-tail')).toBe('early')
    const waits = vi.spyOn(window, 'setTimeout')
    try {
      b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
      await settle()
      expect(marked(moved)).toBe(true)
      // Where the frame is set to less motion the glow has no animation to end it: time takes the mark off.
      const wait = waits.mock.calls.find(call => call[1] === 1300)?.[0]
      if (typeof wait !== 'function') throw new Error('the glow set no timer')
      act(() => { wait() })
      expect(marked(moved)).toBe(false)
    } finally {
      waits.mockRestore()
    }
  })

  it('hands the settings shell’s way of opening a section to the learning model', () => {
    const first = vi.fn()
    const second = vi.fn()
    const report = vi.fn()
    const view = show(SettingsNoticeLink, { openSettings: first, reportOpenSettings: report })
    expect(view.container.innerHTML).toBe('')
    expect(report.mock.calls).toEqual([[first]])
    redraw(view, SettingsNoticeLink, { openSettings: second, reportOpenSettings: report })
    expect(report.mock.calls).toEqual([[first], [second]])
  })
})

describe('the product’s mark', () => {
  it('draws the mark at the size the sidebar asks for, and names the product beside it', () => {
    const mark = show(LearningBrandMark, { size: 24, t })
    expect(mark.getByRole('img').getAttribute('aria-label')).toBe(t('brand.name'))
    expect(mark.getByRole('img').getAttribute('style')).toContain('--mark-size: 24px')
    expect(mark.container.querySelector('svg')).not.toBeNull()
    expect(show(LearningBrandName, { t }).container.textContent).toBe(t('brand.name'))
    // The sidebar's navigation rows draw a glyph each.
    expect(show(TodayIcon, { size: 16 }).container.querySelector('svg')).not.toBeNull()
    expect(show(GoalIcon, { size: 16 }).container.querySelector('svg')).not.toBeNull()
  })
})

describe('the pieces every surface shares', () => {
  it('name an action kind, an action status, and a mastery level in words', () => {
    const types: LearningActionType[] = ['learn', 'practice', 'read', 'build', 'review', 'explore', 'clarify']
    for (const type of types) {
      expect(actionTypeLabel(t, type)).toBe(t(`type.${type}`))
      expect(show(TypeTag, { type, label: type }).container.textContent).toBe(type)
    }
    expect(actionStatusLabel(t, 'awaiting_verification')).toBe(t('status.awaiting_verification'))
    expect(actionStatusLabel(t, 'recommended')).toBe(t('status.recommended'))
    expect(masteryLabel(t, 'unknown')).toBe(t('mastery.unknown'))
  })

  it('read a path row by its status', () => {
    const states: [LearningPathItem['status'], string][] = [
      ['completed', 'done'], ['in_progress', 'current'], ['awaiting_verification', 'verifying'], ['recommended', 'next'], ['paused', 'paused'], ['replaced', 'skipped'],
    ]
    for (const [status, state] of states) expect(pathStateOf(pathItem(1, '一步', status))).toBe(state)
  })

  it('count only passing evidence towards coverage', () => {
    expect(coveredIndexes([{ ...PASSED, criterionIndexes: [0, 1] }, { ...PASSED, outcome: 'fail', criterionIndexes: [2] }, { ...PASSED, criterionIndexes: [] }])).toEqual(new Set([0, 1]))
  })

  it('list criteria with which of them passing evidence covers', () => {
    const view = show(CriteriaList, { criteria: ['能说出', '能指出'], covered: new Set([1]), coveredLabel: '已覆盖', pendingLabel: '未覆盖' })
    const items = view.getAllByRole('listitem')
    expect(items.map(item => item.getAttribute('data-pending'))).toEqual(['', null])
    expect(items[0]?.textContent).toBe('未覆盖能说出')
    expect(items[1]?.textContent).toBe('已覆盖能指出')
  })

  it('show the path, keeping only its last rows when it is long', () => {
    const items = Array.from({ length: 4 }, (_, index) => pathItem(index + 1, `第 ${index + 1} 步`, 'completed', index))
    const view = show(PathList, { items, limit: 3, emptyLabel: '还没有', t })
    expect(view.getByText(t('path.more', { n: 1 }))).toBeTruthy()
    expect(view.container.querySelectorAll('li')).toHaveLength(3)
    expect(view.container.querySelector('li')?.getAttribute('data-state')).toBe('done')
    // The rows begin at one line: the step where a branch begins names it, and those after it in the same branch
    // do not; a branch that follows another is named again.
    const words = (rows: readonly LearningPathItem[]): number[] =>
      [...show(PathList, { items: rows, emptyLabel: '还没有', t }).container.querySelectorAll('li')]
        .map(row => row.querySelectorAll('[data-branch-mark]').length)
    expect(words(items)).toEqual([0, 1, 0, 0])
    expect(words([
      pathItem(1, '主线', 'completed'), pathItem(2, '支线里的第一步', 'completed', 1), pathItem(3, '支线里的第二步', 'replaced', 1),
      { ...pathItem(4, '另一条支线', 'completed', 1), branchId: brandString<BranchId>('branch-other') },
      pathItem(5, '回到主线', 'replaced'),
    ])).toEqual([0, 1, 0, 1, 0])
    expect([...view.container.querySelectorAll('li')].every(row => row.getAttribute('style') === null)).toBe(true)
    // In full when no limit is given, and a line when there is nothing.
    expect(show(PathList, { items, emptyLabel: '还没有', t }).container.querySelectorAll('li')).toHaveLength(4)
    expect(show(PathList, { items: [], emptyLabel: '还没有', t }).container.textContent).toBe('还没有')
    // A list its caller shows only when it has rows is given no words, and says nothing when it has none.
    expect(show(PathList, { items: [], t }).container.textContent).toBe('')
    // A limit longer than the path hides nothing.
    expect(show(PathList, { items, limit: 10, emptyLabel: '还没有', t }).container.textContent).not.toContain(t('path.more', { n: 0 }))
  })

  it('list knowledge with how well each is mastered', () => {
    const review = { ...KNOWLEDGE, id: 'knowledge-2' as typeof KNOWLEDGE.id, concept: 'Series', description: '一列带标签的值', mastery: 'needs_review' as const }
    const shown = { ...KNOWLEDGE, description: '一列带标签的值' }
    const mastered = { ...KNOWLEDGE, id: 'knowledge-3' as typeof KNOWLEDGE.id, mastery: 'demonstrated' as const }
    const view = show(KnowledgeList, { items: [review, shown, mastered], emptyLabel: '还没有记录', describe: true, t })
    expect(view.container.querySelectorAll('[data-tone="review"]')).toHaveLength(1)
    expect(view.container.querySelectorAll('[data-tone="done"]')).toHaveLength(1)
    expect(view.getAllByText('一列带标签的值')).toHaveLength(2)
    expect(view.getByText(t('mastery.needs_review'))).toBeTruthy()
    // Without descriptions, and when there is nothing.
    expect(show(KnowledgeList, { items: [shown], emptyLabel: '还没有记录', t }).container.textContent).not.toContain('一列带标签的值')
    expect(show(KnowledgeList, { items: [], emptyLabel: '还没有记录', t }).container.textContent).toBe('还没有记录')
    expect(show(KnowledgeList, { items: [], t }).container.textContent).toBe('')
    // A blank description is left out even when descriptions are shown.
    const blank = { ...KNOWLEDGE, description: ' ' }
    expect(show(KnowledgeList, { items: [blank], emptyLabel: '还没有记录', describe: true, t }).container.textContent).toBe('DataFrame' + t('mastery.developing'))
    // The most established knowledge reads first, whichever way the store lists it; a limit keeps the first of it.
    const untouched = { ...KNOWLEDGE, id: 'knowledge-4' as typeof KNOWLEDGE.id, concept: 'Index', mastery: 'unknown' as const }
    const ordered = show(KnowledgeList, { items: [untouched, shown, mastered, review], limit: 2, emptyLabel: '还没有记录', t })
    expect([...ordered.container.querySelectorAll('ul > li')].map(item => item.textContent)).toEqual([
      'DataFrame' + t('mastery.demonstrated'), 'Series' + t('mastery.needs_review'),
    ])
    expect(byStanding([untouched, shown]).map(item => item.concept)).toEqual(['DataFrame', 'Index'])
    // Items that stand alike: the one changed last reads first.
    const earlier = { ...shown, updatedAt: '2026-06-01T09:00:00.000Z' }
    const later = { ...shown, id: 'knowledge-5' as typeof KNOWLEDGE.id, concept: 'Series', updatedAt: '2026-06-02T09:00:00.000Z' }
    expect(byStanding([earlier, later]).map(item => item.concept)).toEqual(['Series', 'DataFrame'])
  })

  it('read a criterion, a step’s name, and a concept as plain words, whatever the model wrote around them', () => {
    const view = show(CriteriaList, { criteria: ['**能说出**三步。', '- 能指出'], covered: new Set(), coveredLabel: '已覆盖', pendingLabel: '未覆盖' })
    expect(view.getAllByRole('listitem').map(item => item.textContent)).toEqual(['未覆盖能说出三步', '未覆盖能指出'])
    expect(show(PathList, { items: [pathItem(1, '1. **读懂**一张表：', 'completed')], emptyLabel: '', t }).container.textContent).toContain('读懂一张表')
    const marked = { ...KNOWLEDGE, concept: '**DataFrame**', description: '内存里的二维表格\n\n- 有行有列' }
    const knowledge = show(KnowledgeList, { items: [marked], emptyLabel: '', describe: true, t })
    expect(knowledge.getByText('DataFrame').tagName).toBe('DIV')
    // A description written as Markdown is laid out as Markdown, under the concept's name.
    expect([...knowledge.container.querySelectorAll('li li')].map(item => item.textContent)).toEqual(['有行有列'])
  })

  it('lay out a text the model wrote as Markdown when it is more than plain words, and as one line when it is not', () => {
    const rich = show(Prose, { text: '先看**行**，再看列：\n\n- 行数\n- 列数', t })
    expect(rich.container.querySelector('strong')!.textContent).toBe('行')
    expect([...rich.container.querySelectorAll('li')].map(item => item.textContent)).toEqual(['行数', '列数'])
    expect(rich.container.firstElementChild!.className).toContain('prose')
    // A plain sentence stays one line of plain words, on the surface's own class.
    const plain = show(Prose, { text: '  先看行，再看列 ', className: 'somewhere', t })
    expect(plain.container.firstElementChild!.tagName).toBe('P')
    expect(plain.container.firstElementChild!.textContent).toBe('先看行，再看列')
    expect(plain.container.firstElementChild!.className).toContain('somewhere')
    // A single line that carries emphasis is still Markdown: the emphasis shows as emphasis.
    const emphasized = show(Prose, { text: '先看**行**，再看列', t })
    expect(emphasized.container.querySelector('strong')!.textContent).toBe('行')
    expect(emphasized.container.firstElementChild!.className).toContain('prose')
  })

  it('mark inline code with the full-width mark beside it, and unmark it once the text moves the mark away', () => {
    const sides = (container: HTMLElement): string[] => [...container.querySelectorAll('code')].map((code) => {
      const mark = (side: string, letter: string): string => (code.hasAttribute(side) ? letter : '')
      return `${code.textContent}=${mark('data-cjk-before', 'L')}${mark('data-cjk-after', 'R')}`
    })
    const view = show(Prose, { text: '读表，`merge()`（两张表）「`main.py`」 `python`\n\n```python\nprint(1)\n```', t })
    // A comma before the code and an opening bracket after it: each keeps its blank half on the code's side.
    expect(sides(view.container)).toEqual(['merge()=LR', 'main.py=', 'python=', 'print(1)='])
    // The text changed: a code that no longer sits beside a mark carries no mark of its own.
    redraw(view, Prose, { text: '先 `merge()`', t })
    expect(sides(view.container)).toEqual(['merge()='])
  })

  it('format a date for the reader, or leave a date it cannot read as it is', () => {
    const date = new Date(TIME)
    expect(formatDate(TIME)).toBe(date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }))
    expect(formatDate(TIME, true)).toBe(date.toLocaleString(undefined, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
    expect(formatDate('yesterday')).toBe('yesterday')
  })

  it('show a failed request until it is dismissed', () => {
    const onDismiss = vi.fn()
    const bare = show(Notice, { message: '没有成功。', onDismiss, dismissLabel: '关掉' })
    expect(bare.getByRole('alert').textContent).toBe('没有成功。')
    bare.unmount()
    const view = show(Notice, { message: '没有成功。', detail: '网关连不上', onDismiss, dismissLabel: '关掉' })
    expect(view.getByRole('alert').textContent).toBe('没有成功。网关连不上')
    fireEvent.click(view.getByRole('button', { name: '关掉' }))
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('say what is happening before the content, or why there is none', () => {
    const props = { dismissNotice: vi.fn(), reconnect: vi.fn(), t }
    const live = show(StreamStatus, { ...props, notice: null, connection: 'live', connecting: <p>读取中</p> })
    expect(live.container.innerHTML).toBe('')
    live.unmount()
    const connecting = show(StreamStatus, { ...props, notice: null, connection: 'connecting', connecting: <p>读取中</p> })
    expect(connecting.container.textContent).toBe('读取中')
    connecting.unmount()
    const offline = show(StreamStatus, { ...props, notice: { message: '网关连不上' }, connection: 'offline', connecting: <p>读取中</p> })
    expect(offline.getByText(t('notice.detail', { message: '网关连不上' }))).toBeTruthy()
    expect(offline.getByRole('heading', { level: 1 }).textContent).toBe(t('status.offline'))
    expect(offline.getByText(t('status.offlineBody'))).toBeTruthy()
    fireEvent.click(offline.getByRole('button', { name: t('status.retry') }))
    expect(props.reconnect).toHaveBeenCalledOnce()
    expect(offline.container.querySelectorAll('button')).toHaveLength(2)
  })

  it('stand in for content on its way, and name work in progress', () => {
    const skeleton = show(Skeleton, { label: '读取中' })
    expect(skeleton.getByRole('status', { busy: true })).toBeTruthy()
    skeleton.unmount()
    const working = show(Working, { text: '正在决定' })
    expect(working.getByRole('status').textContent).toContain('正在决定')
    working.unmount()
    const retry = vi.fn()
    const card = show(UnavailableCard, { title: '连不上', body: '稍后再试', retryLabel: '重试', onRetry: retry })
    expect(card.getByRole('heading', { level: 1 }).textContent).toBe('连不上')
    fireEvent.click(card.getByRole('button', { name: '重试' }))
    expect(retry).toHaveBeenCalledOnce()
  })
})
