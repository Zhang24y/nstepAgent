/**
 * What a learning conversation keeps of the coding product's controls. A learner picks no permission
 * preset and no model per conversation, reads no token statistics, and sets no display preference
 * for tool calls, so each of those controls gives way to an entry that renders nothing: a list
 * entry by its id, a single seat by priority, the lowest one rendering. What the product adds is
 * the composer's placeholder, which names what to write in the kind of conversation on screen, and the
 * caption that marks a message the product itself sent.
 */
import type { ReactNode } from 'react'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: declares the caption chain above a user message bubble in the chat transcript.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: the composer's seats, the placeholder chain, and the chain's owner props.
import type { InputPlaceholderOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: the settings shell's item lists.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { LearningInjected } from './face.ts'
import type { LearningKey } from './locales.ts'
import shared from './shared.module.css'

/**
 * Rank of every shadowing entry: below the entry it replaces, so the shadowing entry is the one
 * that renders.
 */
export const SHADOW = -10

/** Renders nothing. Registered below another entry, it takes that entry's place on screen. */
export function Nothing(): null {
  return null
}

/** The state the placeholder reads. */
export type LearningPlaceholderInjected = Pick<LearningInjected, 'hooks'>

/** Full props of the placeholder entry of one learning conversation. */
export type LearningPlaceholderProps = PropsLocale<'learning'> & InjectFace<LearningPlaceholderInjected> & {
  /** The conversation on screen; every conversation elects this entry. */
  matched: InputPlaceholderOwnerProps
}

/**
 * Copy key of the placeholder for one conversation.
 * @param snapshot - the learning state; null before the first frame arrives.
 * @param sessionId - the conversation on screen.
 * @returns which of the four conversations it is.
 */
export function placeholderKey(snapshot: LearningSnapshot | null, sessionId: SessionId): LearningKey {
  if (snapshot === null) return 'composer.step'
  if (snapshot.goalDialogue?.sessionId === sessionId) return 'composer.goal'
  if (snapshot.currentAction?.sessionId === sessionId) {
    return snapshot.state === 'awaiting_verification' ? 'composer.verify' : 'composer.step'
  }
  // A conversation of a step that is over: the learner came back to read or to ask.
  return 'composer.revisit'
}

/**
 * Say what to write in the conversation on screen.
 * @param props - the conversation on screen, the learning state, and copy.
 * @returns the placeholder text.
 */
export function LearningPlaceholder({ matched, useLearning, t }: LearningPlaceholderProps): ReactNode {
  const snapshot = useLearning(view => view.snapshot)
  return t(placeholderKey(snapshot, matched.sessionId))
}

/**
 * Whether a durable message source is one of the requests the product itself sends into a conversation.
 * @param source - the durable source of a user message.
 * @returns true for a message the learner did not type.
 */
export function isInstructionSource(source: unknown): boolean {
  return typeof source === 'object' && source !== null && 'kind' in source && source.kind === 'nstep-learning'
}

/** Full props of the caption above a message the product itself sent. */
export type InstructionCaptionProps = PropsLocale<'learning'> & {
  /** The election of this entry; the caption is the same for every message of that source. */
  matched: true
}

/**
 * Say above its bubble that the product sent a message: the request that starts, resumes, or verifies
 * a step would read as the learner's own words otherwise.
 * @param props - copy.
 * @returns the caption.
 */
export function InstructionCaption({ t }: InstructionCaptionProps): ReactNode {
  return <p className={shared.instruction}>{t('composer.instructionSent')}</p>
}
