// @vitest-environment jsdom
/** What a learning conversation keeps of the coding product's controls, the product's mark, and the pieces every surface shares. */
import { cleanup, fireEvent } from '@testing-library/react'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { LearningActionType, LearningPathItem } from '@deepseek-ai/dsh-learning/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LearningBrandMark, LearningBrandName } from '../src/client/Brand.tsx'
import { InstructionCaption, LearningPlaceholder, Nothing, isInstructionSource, placeholderKey } from '../src/client/chrome.tsx'
import { GoalIcon, TodayIcon } from '../src/client/PanelIcons.tsx'
import { SettingsNoticeLink } from '../src/client/SettingsNoticeLink.tsx'
import {
  CriteriaList, KnowledgeList, Notice, PathList, Skeleton, StreamStatus, TypeTag, UnavailableCard, Working,
  actionStatusLabel, actionTypeLabel, coveredIndexes, formatDate, masteryLabel, pathStateOf,
} from '../src/client/parts.tsx'
import { KNOWLEDGE, PASSED, STARTED, TIME, baseline, bench, pathItem, redraw, settle, show, snapshot, t } from './bench.client.ts'

afterEach(cleanup)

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
    // A conversation of a step that is over.
    expect(placeholderKey(verifying, session)).toBe('composer.revisit')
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
