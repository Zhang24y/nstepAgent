/**
 * What a learning conversation keeps of the coding product's controls. A learner picks no permission
 * preset and no model per conversation, reads no token statistics, and sets no display preference
 * for tool calls, so each of those controls gives way to an entry that renders nothing: a list
 * entry by its id, a single seat by priority, the lowest one rendering. What the product adds is
 * the composer's placeholder, which names what to write in the kind of conversation on screen, the
 * caption that marks a message the product itself sent, the row above a finished turn, which a turn
 * that ended well does not need, and the note under the conversation of a step that is over.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Button, StateDot, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the node of the row above a finished turn, the caption chain above a user message bubble, and
// the entries under a finished turn.
import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: the composer's seats, the placeholder chain, and the chain's owner props.
import type { InputPlaceholderOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: the Session root standard-props merge, which names the conversation on screen.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: the settings shell's item lists.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { LearningInjected } from './face.ts'
import type { LearningKey } from './locales.ts'
import { Working, coveredIndexes, type LearningT } from './parts.tsx'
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
 * @returns which of the five conversations it is.
 */
export function placeholderKey(snapshot: LearningSnapshot | null, sessionId: SessionId): LearningKey {
  if (snapshot === null) return 'composer.step'
  if (snapshot.goalDialogue?.sessionId === sessionId) return 'composer.goal'
  if (snapshot.currentAction?.sessionId === sessionId) {
    return snapshot.state === 'awaiting_verification' ? 'composer.verify' : 'composer.step'
  }
  // The conversation of a step a branch set aside: it is not over, it waits for the branch.
  if (snapshot.recentActions.some(action => action.sessionId === sessionId && action.status === 'paused')) return 'composer.setAside'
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

/** The node of the row above a finished turn. */
type TurnProcessNode = ChatNodeViewProps<'turn-process'>['node']

/** Why a turn ended, as the conversation records it; undefined while the turn is still open. */
function turnEndReason(node: TurnProcessNode): string | undefined {
  if (node.location.kind !== 'turn' && node.location.kind !== 'step') return undefined
  const turn = node.location.turn
  return turn.status === 'closed' ? turn.end?.data.reason.kind : undefined
}

/**
 * The row above a finished turn. A turn's process is the agent's own work, not something a learner opens,
 * so a turn that ended well leaves no row and is only announced. A turn that was stopped says so, and one
 * that ended any other way says that it did not finish: the reasons a turn can end are the harness's to add.
 * @param props - the turn's node and copy.
 * @returns nothing to see for a turn that ended well; a line for one that did not.
 */
export function LearningTurnProcess({ node, t }: { node: TurnProcessNode; t: LearningT }): ReactNode {
  const reason = turnEndReason(node)
  // A turn still running has no row yet.
  if (reason === undefined) return null
  if (reason === 'aborted' || reason === 'interrupted') return <p className={shared.turnEnd} role="status">{t('turn.stopped')}</p>
  // One that ended well is announced to a screen reader and nothing more.
  if (reason === 'completed') return <span className={shared.srOnly} role="status">{t('turn.done')}</span>
  return <p className={shared.turnEnd} role="status">{t('turn.failed')}</p>
}

/**
 * Where the learner stands in the conversation of a step: its standards are all met, its next step is being
 * decided, one waits to be started, or the goal ended with it.
 */
export type StepTailState =
  'ready' | 'deciding' | 'waiting' | 'over' | 'set-aside' | 'replaced' | 'branch-ended' | 'failed'

/** What the note says of the step for each state it speaks of. */
const STEP_TAIL_WORD: Record<StepTailState, LearningKey> = {
  ready: 'turn.stepReady', deciding: 'turn.stepDone', waiting: 'turn.stepDone', over: 'turn.goalDone',
  'set-aside': 'turn.stepSetAside', replaced: 'turn.stepReplaced', 'branch-ended': 'turn.branchEnded', failed: 'turn.nextFailed',
}

/** The dot beside what the note says: green for what is done, neutral for what is at rest, red for what went wrong. */
const STEP_TAIL_DOT: Record<StepTailState, StateDotState> = {
  ready: 'done', deciding: 'done', waiting: 'done', over: 'done',
  'set-aside': 'idle', replaced: 'idle', 'branch-ended': 'idle', failed: 'error',
}

/** The states that ask for the step to be finished, or follow what came of finishing it: the note is a card there. */
const STEP_TAIL_CARD: ReadonlySet<StepTailState> = new Set<StepTailState>(['ready', 'deciding', 'failed'])

/** What the note says under the card of a state that waits or went wrong. */
const STEP_TAIL_NOTE: Partial<Record<StepTailState, LearningKey>> = { deciding: 'turn.nextDecidingHint', failed: 'blocked.hint' }

/**
 * What the conversation of a step says about where the learner stands. While the step is in progress, it
 * says something only once passing evidence covers every standard: the step can be finished now. Once the
 * step is over, its last card still ends with the step itself, and what comes next waits elsewhere on the page.
 * The note stays from the moment the step is over until its next step is on show, through the frames in which
 * no decision runs yet: a note that left and came back would leave the conversation scrolled off its end.
 * @param snapshot - the learning state.
 * @param sessionId - the conversation on screen.
 * @returns the state of the conversation's step, or null for any other conversation, for a step that is being
 *   verified, for a step with a standard no passing evidence covers, and once the goal rests any other way.
 *   A step a branch set aside, a step another replaced, and a step that ended with its branch each say what
 *   became of them; a next step that was not decided says so, as on a narrow screen the column that reports it
 *   is out of sight. A decision the learner makes on what an agent proposed is the status column's to show.
 */
export function stepTailState(snapshot: LearningSnapshot | null, sessionId: SessionId): StepTailState | null {
  if (snapshot === null) return null
  const current = snapshot.currentAction
  if (current?.sessionId === sessionId) {
    if (current.status !== 'in_progress') return null
    const covered = coveredIndexes(snapshot.evidence)
    return current.successCriteria.some((_criterion, index) => !covered.has(index)) ? null : 'ready'
  }
  // A step a branch set aside comes back once the branch is done, while the goal goes on; a step another
  // replaced does not. Neither is finished, and each conversation says which it is, whatever step is on hand.
  const earlier = snapshot.recentActions.find(action => action.sessionId === sessionId)
  if (earlier?.status === 'paused' && snapshot.branchStack.length > 0 && snapshot.goal?.status === 'active') return 'set-aside'
  if (earlier?.status === 'replaced') {
    // A step of a branch that is no longer on the go ended with that branch; no step took its place.
    const ended = earlier.branchId !== null && !snapshot.branchStack.some(branch => branch.id === earlier.branchId)
    return ended ? 'branch-ended' : 'replaced'
  }
  const finished = snapshot.lastCompleted
  if (finished === null) return null
  const step = snapshot.recentActions.find(action => action.id === finished.actionId)
  if (step?.sessionId !== sessionId) return null
  if (snapshot.state === 'goal_completed') return 'over'
  if (snapshot.decision.phase === 'failed') return 'failed'
  if (snapshot.state === 'waiting_for_action') return snapshot.recommendedAction === null ? null : 'waiting'
  if (snapshot.state !== 'awaiting_decision') return null
  // A decision the learner makes on a proposal is no decision being made.
  const proposed = snapshot.pauseProposal || snapshot.goalProposal !== null || snapshot.gapFlags.some(flag => flag.status === 'open')
  return proposed ? null : 'deciding'
}

/**
 * What the note under a step's conversation changes: the way to finish the step, to decide the next step
 * again, to the Today page, and to the goal's.
 */
export type StepTailInjected = Pick<LearningInjected, 'hooks' | 'complete' | 'retryDecision' | 'showToday' | 'showGoal' | 'pointToNextStep'>

/** Full props of the note under the last turn of a step's conversation. */
export type StepTailNoteProps = PropsLocale<'learning'> & PropsRuntime<'conversation.chat.turnTail'> & InjectFace<StepTailInjected>

/**
 * Say under a step's conversation where the learner stands, and give the way on. The step's standards are all
 * met: the note is a card that asks for the step to be finished, and glows once as it arrives, from where the
 * learner has been reading and writing. Finishing is followed in the same place: the card says that it is under
 * way, then that the step is over and its next step is being decided, and how long that takes; a next step that
 * was not decided is said there with the way to ask for it again. The other states are a line: the goal is over,
 * or a step was set aside, replaced, or ended with its branch. A next step that waits is a line too: where the
 * status column shows its sizes beside the conversation, the line sends the learner across to them and the column
 * glows; where it cannot, or the step comes in one size, the Today page is the way. The note stands under the
 * last turn alone, so that a learner who reads on finds it once.
 * @param props - whether the turn is the conversation's last, the conversation on screen, the learning hook, copy,
 *   and the ways on.
 * @returns the note, or nothing.
 */
export function StepTailNote(props: StepTailNoteProps): ReactNode {
  // Only the conversation's last turn carries the note. Every other turn's reads no learning state, so that a
  // long conversation does not re-render a note under each of its turns on every learning frame.
  return props.last ? <StepTailOf {...props} /> : null
}

/** The note itself, for the turn it belongs to. */
function StepTailOf({
  sessionId, useLearning, complete, retryDecision, showToday, showGoal, pointToNextStep, t,
}: StepTailNoteProps): ReactNode {
  const snapshot = useLearning(view => view.snapshot)
  const busy = useLearning(view => view.pending > 0)
  const dockable = useLearning(view => view.dockable)
  const state = stepTailState(snapshot, sessionId)
  const [glow, endGlow] = useArrivalGlow(state === 'ready')
  if (state === null) return null
  // The sizes of the next step are on show in the status column: the note says what became of the step and sends
  // the learner across to them. Where the column cannot dock, or the step comes in one size, the Today page is the way on.
  const sizesOnShow = dockable && (snapshot?.recommendedAction?.alternatives.length ?? 0) > 0
  const card = STEP_TAIL_CARD.has(state)
  const note = STEP_TAIL_NOTE[state]
  return (
    <>
      <div
        className={clsx(shared.stepOver, card && shared.stepCard)}
        data-step-tail={state}
        data-glow={glow ? '' : undefined}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) endGlow()
        }}
      >
        <p className={shared.stepDone} role="status">
          <StateDot state={busy && state === 'ready' ? 'ongoing' : STEP_TAIL_DOT[state]} />
          {busy && state === 'ready' ? t('turn.completing') : t(STEP_TAIL_WORD[state])}
        </p>
        {state === 'ready' && <Button variant="primary" disabled={busy} onClick={() => { void complete() }}>{t('panel.complete')}</Button>}
        {state === 'deciding' && <Working text={t('turn.nextDeciding')} />}
        {state === 'failed' && <Button variant="primary" disabled={busy} onClick={() => { void retryDecision() }}>{t('blocked.retry')}</Button>}
        {state === 'waiting' && sizesOnShow && <Button variant="outline" size="sm" onClick={pointToNextStep}>{t('turn.chooseNext')}</Button>}
        {state === 'waiting' && !sizesOnShow && <Button variant="primary" size="sm" onClick={showToday}>{t('turn.nextChoose')}</Button>}
        {state === 'set-aside' && <Button variant="primary" size="sm" onClick={showToday}>{t('turn.nextChoose')}</Button>}
        {state === 'over' && <Button variant="outline" size="sm" onClick={showGoal}>{t('done.viewGoal')}</Button>}
      </div>
      {card && note !== undefined && <p className={shared.stepNote}>{t(note)}</p>}
    </>
  )
}

/**
 * Say once that the way to finish the step has arrived: the card glows as it appears, under a turn that closes
 * on a step already met and under one that meets it while the note stands, and not on any later frame.
 * @param arrived - whether the note asks for the step to be finished.
 * @returns whether the card glows, and the way to say the glow has played.
 */
function useArrivalGlow(arrived: boolean): [boolean, () => void] {
  const [glow, setGlow] = useState(arrived)
  const before = useRef(arrived)
  useEffect(() => {
    const was = before.current
    before.current = arrived
    if (!was && arrived) setGlow(true)
  }, [arrived])
  return [glow, () => { setGlow(false) }]
}
