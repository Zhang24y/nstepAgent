// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import type { TranscriptViewMode } from '../src/chat-settings.ts'
import {
  CHAT_WORDINGS, COLLAPSE_TIMINGS, FOLDED_REPLIES, derivePresentationPolicy, presentationPolicyFor,
  type ChatPresentationPolicy, type ChatWording, type CollapseTiming, type FoldedReplies,
} from '../src/client/presentation-policy.ts'

afterEach(cleanup)

describe('Chat presentation policy', () => {
  it.each([
    ['compact', true, 'collapsed', false, false],
    ['standard', true, 'collapsed', true, true],
    ['detailed', true, 'history', true, true],
    ['verbose', false, 'none', true, false],
  ] as const)('maps %s to stable presentation capabilities', (mode, foldCompletedTurns, stepGrouping, settledReasoningPreview, liveProcessDetail) => {
    const policy = presentationPolicyFor(mode)
    expect(policy).toEqual({
      mode, collapseTiming: 'completion', foldedReplies: 'all', wording: 'default', foldCompletedTurns, stepGrouping,
      settledReasoningPreview, liveProcessDetail,
    })
    expect(presentationPolicyFor(mode)).toBe(policy)
    expect(presentationPolicyFor(mode, 'completion')).toBe(policy)
    expect(presentationPolicyFor(mode, 'completion', 'all')).toBe(policy)
    expect(presentationPolicyFor(mode, 'completion', 'all', 'default')).toBe(policy)
    const deferred = presentationPolicyFor(mode, 'next-input')
    expect(deferred).toEqual({ ...policy, collapseTiming: 'next-input' })
    expect(presentationPolicyFor(mode, 'next-input')).toBe(deferred)
    expect(deferred).not.toBe(policy)
    const finalOnly = presentationPolicyFor(mode, 'completion', 'final')
    expect(finalOnly).toEqual({ ...policy, foldedReplies: 'final' })
    expect(presentationPolicyFor(mode, 'completion', 'final')).toBe(finalOnly)
  })

  it('keeps all thirty-two mode, timing, folded-reply, and copy-set policies distinct and stable', () => {
    const policies = new Set<ChatPresentationPolicy>()
    for (const mode of ['compact', 'standard', 'detailed', 'verbose'] as const) {
      for (const timing of COLLAPSE_TIMINGS) {
        for (const replies of FOLDED_REPLIES) {
          for (const wording of CHAT_WORDINGS) policies.add(presentationPolicyFor(mode, timing, replies, wording))
        }
      }
    }
    expect(policies.size).toBe(32)
  })

  it('gives the learner copy set the same capabilities as the upstream one, under its own identity', () => {
    expect(CHAT_WORDINGS).toEqual(['default', 'learner'])
    for (const mode of ['compact', 'standard', 'detailed', 'verbose'] as const) {
      const upstream = presentationPolicyFor(mode)
      const learner = presentationPolicyFor(mode, 'completion', 'all', 'learner')
      expect(learner).toEqual({ ...upstream, wording: 'learner' })
      expect(learner).not.toBe(upstream)
      expect(presentationPolicyFor(mode, 'completion', 'all', 'learner')).toBe(learner)
      const deferred = presentationPolicyFor(mode, 'next-input', 'final', 'learner')
      expect(deferred).toEqual({ ...upstream, wording: 'learner', collapseTiming: 'next-input', foldedReplies: 'final' })
    }
  })

  it('forwards all four preferences and removes their subscriptions on disposal', () => {
    const mode = createSnapshotStore<TranscriptViewMode>('compact')
    const timing = createSnapshotStore<CollapseTiming>('completion')
    const replies = createSnapshotStore<FoldedReplies>('all')
    const wording = createSnapshotStore<ChatWording>('default')
    const policy = derivePresentationPolicy(mode, timing, replies, wording)
    const listener = vi.fn()
    const dispose = policy.subscribe(listener)
    expect(policy.getSnapshot()).toBe(presentationPolicyFor('compact'))
    mode.set('detailed')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(policy.getSnapshot()).toBe(presentationPolicyFor('detailed'))
    timing.set('next-input')
    expect(listener).toHaveBeenCalledTimes(2)
    expect(policy.getSnapshot()).toBe(presentationPolicyFor('detailed', 'next-input'))
    timing.set('next-input')
    expect(listener).toHaveBeenCalledTimes(2)
    replies.set('final')
    expect(listener).toHaveBeenCalledTimes(3)
    expect(policy.getSnapshot()).toBe(presentationPolicyFor('detailed', 'next-input', 'final'))
    wording.set('learner')
    expect(listener).toHaveBeenCalledTimes(4)
    expect(policy.getSnapshot()).toBe(presentationPolicyFor('detailed', 'next-input', 'final', 'learner'))
    wording.set('learner')
    expect(listener).toHaveBeenCalledTimes(4)
    dispose()
    mode.set('verbose')
    timing.set('completion')
    replies.set('all')
    wording.set('default')
    expect(listener).toHaveBeenCalledTimes(4)
  })

  it('renders only consumers whose selected field changes', () => {
    const mode = createSnapshotStore<TranscriptViewMode>('compact')
    const timing = createSnapshotStore<CollapseTiming>('completion')
    const wording = createSnapshotStore<ChatWording>('default')
    const usePresentation = bindSnapshotSelector(derivePresentationPolicy(
      mode, timing, createSnapshotStore<FoldedReplies>('all'), wording,
    ))
    const foldRender = vi.fn()
    const previewRender = vi.fn()
    const wordingRender = vi.fn()
    function Fold() {
      const fold = usePresentation(policy => policy.foldCompletedTurns)
      foldRender(fold)
      return <span>{String(fold)}</span>
    }
    function Preview() {
      const preview = usePresentation(policy => policy.settledReasoningPreview)
      previewRender(preview)
      return <span>{String(preview)}</span>
    }
    function Wording() {
      const copy = usePresentation(policy => policy.wording)
      wordingRender(copy)
      return <span>{copy}</span>
    }
    render(<><Fold /><Preview /><Wording /></>)
    expect(foldRender).toHaveBeenCalledTimes(1)
    expect(previewRender).toHaveBeenCalledTimes(1)
    expect(wordingRender).toHaveBeenCalledExactlyOnceWith('default')
    act(() => { mode.set('detailed') })
    expect(foldRender).toHaveBeenCalledTimes(1)
    expect(previewRender).toHaveBeenCalledTimes(2)
    expect(wordingRender).toHaveBeenCalledTimes(1)
    act(() => { mode.set('standard') })
    expect(foldRender).toHaveBeenCalledTimes(1)
    expect(previewRender).toHaveBeenCalledTimes(2)
    expect(wordingRender).toHaveBeenCalledTimes(1)
    act(() => { mode.set('compact') })
    expect(foldRender).toHaveBeenCalledTimes(1)
    expect(previewRender).toHaveBeenCalledTimes(3)
    expect(wordingRender).toHaveBeenCalledTimes(1)
    act(() => { timing.set('next-input') })
    expect(foldRender).toHaveBeenCalledTimes(1)
    expect(previewRender).toHaveBeenCalledTimes(3)
    expect(wordingRender).toHaveBeenCalledTimes(1)
    act(() => { wording.set('learner') })
    expect(foldRender).toHaveBeenCalledTimes(1)
    expect(previewRender).toHaveBeenCalledTimes(3)
    expect(wordingRender).toHaveBeenCalledTimes(2)
    expect(wordingRender).toHaveBeenLastCalledWith('learner')
  })
})
