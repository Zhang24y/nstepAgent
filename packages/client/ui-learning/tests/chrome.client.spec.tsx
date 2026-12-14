// @vitest-environment jsdom
/** What a learning conversation keeps of the coding product's controls, the product's mark, and the pieces every surface shares. */
import { cleanup, fireEvent } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ActionId, CompleteResult, EvidenceId, LearningActionType, LearningPathItem } from '@deepseek-ai/dsh-learning/types'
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
import { ACTION, BRANCH, GAP, GOAL, KNOWLEDGE, PASSED, PROPOSAL, SIZED, STARTED, TIME, baseline, bench, common, ok, pathItem, redraw, settle, show, snapshot, t } from './bench.client.ts'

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

  it('says under a step’s conversation where the learner stands and gives the way on, under the last turn alone', async () => {
    const done = { actionId: STARTED.id, title: STARTED.title, completedAt: TIME }
    const finished = { ...STARTED, status: 'completed' as const }
    const over = { goal: GOAL, lastCompleted: done, recentActions: [finished] }
    const both = [PASSED, { ...PASSED, id: brandString<EvidenceId>('evidence-2'), criterionIndexes: [1] }]
    // A step in progress says something only once passing evidence covers every standard, and only in its own conversation.
    expect(stepTailState(null, STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED] }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both }), session)).toBeNull()
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both }), STARTED.sessionId!)).toBe('ready')
    // A gap an agent reported or a pause it suggested is the status column's to show: the note speaks only of the standards.
    const proposed = snapshot({
      goal: GOAL, currentAction: STARTED, evidence: both, pauseProposal: true,
      gapFlags: [{ ...GAP, status: 'open' }],
    })
    expect(stepTailState(proposed, STARTED.sessionId!)).toBe('ready')
    const uncovered = snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED], pauseProposal: true })
    expect(stepTailState(uncovered, STARTED.sessionId!)).toBeNull()
    // A step being verified leaves the saying to its questions.
    expect(stepTailState(snapshot({ goal: GOAL, currentAction: { ...STARTED, status: 'awaiting_verification' }, evidence: both }), STARTED.sessionId!)).toBeNull()
    // Nothing is said of another conversation, of a step still in progress, or of a step nothing leads on from.
    expect(stepTailState(snapshot({ ...over, recentActions: [] }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot(over), session)).toBeNull()
    expect(stepTailState(snapshot({ ...over, currentAction: STARTED }), STARTED.sessionId!)).toBeNull()
    // A next step that was not decided says so: on a narrow screen the column that reports it is out of sight.
    expect(stepTailState(snapshot({ ...over, state: 'blocked', decision: { phase: 'failed', trigger: 'action_completed', error: 'no model' } }), STARTED.sessionId!)).toBe('failed')
    // A goal at rest says nothing.
    expect(stepTailState(snapshot({ ...over, state: 'paused', goal: { ...GOAL, status: 'paused' } }), STARTED.sessionId!)).toBeNull()
    // The next step is being decided (from the first frame after the step, before the decision runs), then waits to be
    // started, and the goal may end with the step.
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision' }), STARTED.sessionId!)).toBe('deciding')
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', pauseProposal: true }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', decision: { phase: 'running', trigger: 'action_completed' } }), STARTED.sessionId!)).toBe('deciding')
    expect(stepTailState(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: ACTION }), STARTED.sessionId!)).toBe('waiting')
    expect(stepTailState(snapshot({ ...over, state: 'goal_completed', goal: { ...GOAL, status: 'completed' } }), STARTED.sessionId!)).toBe('over')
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
    // A conversation that is no step's says nothing; nor does a finished step while its next step is not decided yet,
    // nor one whose decision is the learner's to make on a gap or a goal in proposal.
    expect(stepTailState(snapshot({ goal: GOAL }), session)).toBeNull()
    expect(stepTailState(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: null }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', gapFlags: [{ ...GAP, status: 'open' }] }), STARTED.sessionId!)).toBeNull()
    expect(stepTailState(snapshot({ ...over, state: 'awaiting_decision', goalProposal: PROPOSAL }), STARTED.sessionId!)).toBeNull()

    const b = bench()
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: [PASSED] })))
    await settle()
    const tail = { turn: { status: 'closed' } as never, seq: 9, openFile: () => {}, last: true }
    // A turn that is not the conversation's last says nothing.
    expect(show(StepTailNote, { ...common(b), ...tail, last: false, sessionId: STARTED.sessionId! }).container.textContent).toBe('')
    cleanup()
    const note = show(StepTailNote, { ...common(b), ...tail, sessionId: STARTED.sessionId! })
    // A standard still lacks evidence: nothing asks for the step to be finished.
    expect(note.container.textContent).toBe('')
    // Every standard is met: the step is finished from where the conversation ends. The way arrives once, and the
    // card that carries it glows as it appears; the glow leaves once it has played and does not return.
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
    await settle()
    const card = () => note.container.querySelector<HTMLElement>('[data-step-tail]')!
    expect(note.getByText(t('turn.stepReady')).getAttribute('role')).toBe('status')
    expect(card().hasAttribute('data-glow')).toBe(true)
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
    expect(b.learning.requestComplete).toHaveBeenCalledOnce()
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
    // The sizes of the next step are on show in the status column: the note says the step is over and offers the
    // way across to them, and to nowhere else. Where the column cannot dock, the Today page is still the way to them.
    b.follow(baseline(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: SIZED })))
    await settle()
    expect(note.getByText(t('turn.stepDone'))).toBeTruthy()
    expect(note.getAllByRole('button').map(button => button.textContent)).toEqual([t('turn.chooseNext')])
    fireEvent.click(note.getByRole('button', { name: t('turn.chooseNext') }))
    expect(b.model.getSnapshot().nextStepCall).toBe(1)
    expect(b.navigation.selectPanel).not.toHaveBeenCalledWith('today')
    b.model.reportDockable(false)
    await settle()
    fireEvent.click(note.getByRole('button', { name: t('turn.nextChoose') }))
    expect(b.navigation.selectPanel).toHaveBeenCalledWith('today')
    b.model.reportDockable(true)
    await settle()
    // The next step waits: the way to it is the Today page.
    b.follow(baseline(snapshot({ ...over, state: 'waiting_for_action', recommendedAction: ACTION })))
    await settle()
    fireEvent.click(note.getByRole('button', { name: t('turn.nextChoose') }))
    expect(b.navigation.selectPanel).toHaveBeenCalledWith('today')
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
    // A conversation opened while its step is already met shows the card glowing once, as it appears.
    b.follow(baseline(snapshot({ goal: GOAL, currentAction: STARTED, evidence: both })))
    await settle()
    const reopened = show(StepTailNote, { ...common(b), ...tail, sessionId: STARTED.sessionId! })
    expect(reopened.container.querySelector('[data-step-tail="ready"][data-glow]')).not.toBeNull()
    playGlow(reopened.container.querySelector<HTMLElement>('[data-step-tail]')!)
    expect(reopened.container.querySelector('[data-glow]')).toBeNull()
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
    expect(view.container.querySelector('li')?.getAttribute('style')).toContain('--path-depth: 1')
    // In full when no limit is given, and a line when there is nothing.
    expect(show(PathList, { items, emptyLabel: '还没有', t }).container.querySelectorAll('li')).toHaveLength(4)
    expect(show(PathList, { items: [], emptyLabel: '还没有', t }).container.textContent).toBe('还没有')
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
    // A list knows which surface it is set in.
    expect(view.container.querySelector('[data-density]')!.getAttribute('data-density')).toBe('page')
    const narrow = show(CriteriaList, { criteria: ['能说出'], covered: new Set(), coveredLabel: '已覆盖', pendingLabel: '未覆盖', density: 'panel' })
    expect(narrow.container.querySelector('[data-density]')!.getAttribute('data-density')).toBe('panel')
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
