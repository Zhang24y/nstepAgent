/** Chat presentation derived from Host-backed detail, collapse timing, folded replies, and copy set. */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  DEFAULT_CHAT_WORDING, DEFAULT_FOLDED_REPLIES,
  type ChatWording, type CollapseTiming, type FoldedReplies, type TranscriptViewMode,
} from '../chat-settings.ts'
export {
  CHAT_WORDINGS, COLLAPSE_TIMINGS, FOLDED_REPLIES,
  type ChatWording, type CollapseTiming, type FoldedReplies,
} from '../chat-settings.ts'

/** Presentation capabilities that one work-details mode enables. */
export interface ChatPresentationPolicy {
  /** Preference identity for layout resets and diagnostics; renderers select the capabilities below. */
  readonly mode: TranscriptViewMode
  /** Saved collapse timing; completion retains the default immediate folding and scrolling. */
  readonly collapseTiming: CollapseTiming
  /** Assistant replies that stay visible while a completed Turn folds: every reply, or only the final answer. */
  readonly foldedReplies: FoldedReplies
  /** Copy set the renderers choose from: the upstream wording, or the learner-facing wording. */
  readonly wording: ChatWording
  /** Whether a normally completed Turn folds its process rows behind the whole-Turn control. */
  readonly foldCompletedTurns: boolean
  /** Collapsible group headers for all Turns, historical Turns only, or no Turns. */
  readonly stepGrouping: 'collapsed' | 'history' | 'none'
  /** Show the running command, path, query, or reasoning detail in group titles. */
  readonly liveProcessDetail: boolean
  /** Whether a settled reasoning row previews its first line beside the Think title. */
  readonly settledReasoningPreview: boolean
}

const POLICIES: Readonly<Record<TranscriptViewMode, Omit<ChatPresentationPolicy, 'collapseTiming' | 'foldedReplies' | 'wording'>>> = {
  compact: {
    mode: 'compact',
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: false,
    settledReasoningPreview: false,
  },
  standard: {
    mode: 'standard',
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  detailed: {
    mode: 'detailed',
    foldCompletedTurns: true,
    stepGrouping: 'history',
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  verbose: {
    mode: 'verbose',
    foldCompletedTurns: false,
    stepGrouping: 'none',
    liveProcessDetail: false,
    settledReasoningPreview: true,
  },
}

function withTiming(
  wording: ChatWording,
  collapseTiming: CollapseTiming,
  foldedReplies: FoldedReplies,
): Readonly<Record<TranscriptViewMode, ChatPresentationPolicy>> {
  return {
    compact: { ...POLICIES.compact, wording, collapseTiming, foldedReplies },
    standard: { ...POLICIES.standard, wording, collapseTiming, foldedReplies },
    detailed: { ...POLICIES.detailed, wording, collapseTiming, foldedReplies },
    verbose: { ...POLICIES.verbose, wording, collapseTiming, foldedReplies },
  }
}

/** Cached policies of one copy set, indexed by collapse timing and then folded replies. */
type TimingPolicies = Readonly<
  Record<CollapseTiming, Readonly<Record<FoldedReplies, Readonly<Record<TranscriptViewMode, ChatPresentationPolicy>>>>>
>

function timingPoliciesFor(wording: ChatWording): TimingPolicies {
  return {
    completion: { all: withTiming(wording, 'completion', 'all'), final: withTiming(wording, 'completion', 'final') },
    'next-input': { all: withTiming(wording, 'next-input', 'all'), final: withTiming(wording, 'next-input', 'final') },
  }
}

/** Every stable policy: one table per copy set. */
const WORDING_POLICIES = {
  default: timingPoliciesFor('default'),
  learner: timingPoliciesFor('learner'),
} satisfies Record<ChatWording, TimingPolicies>

/**
 * Resolve a stable policy for one detail mode, collapse timing, folded-reply choice, and copy set.
 * @param mode - persisted work-details mode.
 * @param collapseTiming - persisted timing; defaults to immediate completion folding.
 * @param foldedReplies - persisted folded-reply choice; defaults to keeping every reply visible.
 * @param wording - configured copy set; defaults to the upstream wording.
 * @returns the same policy object for the same choices.
 */
export function presentationPolicyFor(
  mode: TranscriptViewMode,
  collapseTiming: CollapseTiming = 'completion',
  foldedReplies: FoldedReplies = DEFAULT_FOLDED_REPLIES,
  wording: ChatWording = DEFAULT_CHAT_WORDING,
): ChatPresentationPolicy {
  return WORDING_POLICIES[wording][collapseTiming][foldedReplies][mode]
}

/**
 * Combine Host-backed detail, persisted timing, folded replies, and copy set without owning subscriptions.
 * @param mode - live work-details mode.
 * @param collapseTiming - live Host-backed collapse timing.
 * @param foldedReplies - live Host-backed folded-reply choice.
 * @param wording - live Host-backed copy set.
 * @returns observable policy whose subscriptions follow all four preferences.
 */
export function derivePresentationPolicy(
  mode: ObservableSnapshot<TranscriptViewMode>,
  collapseTiming: ObservableSnapshot<CollapseTiming>,
  foldedReplies: ObservableSnapshot<FoldedReplies>,
  wording: ObservableSnapshot<ChatWording>,
): ObservableSnapshot<ChatPresentationPolicy> {
  return {
    getSnapshot: () => presentationPolicyFor(
      mode.getSnapshot(), collapseTiming.getSnapshot(), foldedReplies.getSnapshot(), wording.getSnapshot(),
    ),
    subscribe: (listener) => {
      const unsubscribeMode = mode.subscribe(listener)
      const unsubscribeTiming = collapseTiming.subscribe(listener)
      const unsubscribeReplies = foldedReplies.subscribe(listener)
      const unsubscribeWording = wording.subscribe(listener)
      return () => { unsubscribeMode(); unsubscribeTiming(); unsubscribeReplies(); unsubscribeWording() }
    },
  }
}
