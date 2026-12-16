/**
 * What a learning conversation keeps of the coding product's controls. A learner picks no permission
 * preset and no model per conversation, reads no token statistics, and sets no display preference
 * for tool calls, so each of those controls gives way to an entry that renders nothing: a list
 * entry by its id, a single seat by priority, the lowest one rendering. What the product adds is
 * the composer's placeholder, which names what to write in the kind of conversation on screen, the
 * caption that marks a message the product itself sent, the row above a finished turn, which a turn
 * that ended well does not need, and the note under the conversation of a step: where the learner stands
 * in it, and where the step is finished and its next step chosen.
 */
import { useEffect, useState, type ReactNode } from 'react'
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
import { GoalProposalCard } from './decisions.tsx'
import type { LearningInjected } from './face.ts'
import type { LearningKey } from './locales.ts'
import { Working, branchDepthOf, coveredIndexes, type LearningT } from './parts.tsx'
import { item } from './present.ts'
import { StepRows } from './step.tsx'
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
 * Where the learner stands in the conversation of a step: its standards are all met, it is still being worked
 * on, its next step is being decided, one waits to be chosen, the goal ended with it, or a change of the goal
 * waits to be confirmed.
 */
export type StepTailState =
  'ready' | 'early' | 'deciding' | 'waiting' | 'over' | 'set-aside' | 'replaced' | 'branch-ended' | 'failed' | 'proposal' | 'resting'

/**
 * The first line of the note for each state that has one: what it says, and the dot beside it. A step still being
 * worked on, and a waiting change of the goal, are said by their cards.
 */
const STEP_TAIL_LINE: Partial<Record<StepTailState, { readonly word: LearningKey; readonly dot: StateDotState }>> = {
  ready: { word: 'turn.stepReady', dot: 'done' },
  deciding: { word: 'turn.stepDone', dot: 'done' },
  waiting: { word: 'turn.stepDone', dot: 'done' },
  over: { word: 'turn.goalDone', dot: 'done' },
  resting: { word: 'turn.stepDone', dot: 'idle' },
  'set-aside': { word: 'turn.stepSetAside', dot: 'idle' },
  replaced: { word: 'turn.stepReplaced', dot: 'idle' },
  'branch-ended': { word: 'turn.branchEnded', dot: 'idle' },
  failed: { word: 'turn.nextFailed', dot: 'error' },
}

/** The states whose note is a card: the step is finished, chosen, or decided here. */
const STEP_TAIL_CARD: ReadonlySet<StepTailState> = new Set<StepTailState>(['ready', 'early', 'deciding', 'failed', 'waiting'])

/** What the note says under the card of a state that waits or went wrong. */
const STEP_TAIL_NOTE: Partial<Record<StepTailState, LearningKey>> = { deciding: 'turn.nextDecidingHint', failed: 'blocked.hint' }

/**
 * What the conversation of a step says about where the learner stands. While the step is in progress, the note
 * offers to finish it ahead of the evidence, and becomes a card that asks for the step to be finished once passing
 * evidence covers every standard. Once the step is over, the card at the end of the conversation follows what
 * came of finishing it: the next step being decided, the next step waiting to be chosen, a decision that did not
 * come out. The other states are a line: the goal is over, a step was set aside, replaced, or ended with its
 * branch, or what came after a finished step waits on the Today page. A change of the goal waits where it was
 * proposed. The note stays from the moment the step is over until its next step is on show, through the frames in
 * which no decision runs yet: a note that left and came back would leave the conversation scrolled off its end.
 * @param snapshot - the learning state.
 * @param sessionId - the conversation on screen.
 * @returns the state of the conversation's step, or null for any other conversation, for a step that is being
 *   verified, and for a conversation of a step whose next step was not decided while a decision runs.
 */
export function stepTailState(snapshot: LearningSnapshot | null, sessionId: SessionId): StepTailState | null {
  if (snapshot === null) return null
  // A change of the goal is confirmed in the conversation that proposed it, or in the one of the step in hand.
  if (snapshot.goalProposal !== null
    && (snapshot.goalDialogue?.sessionId === sessionId || snapshot.currentAction?.sessionId === sessionId)) return 'proposal'
  const current = snapshot.currentAction
  if (current?.sessionId === sessionId) {
    if (current.status !== 'in_progress') return null
    const covered = coveredIndexes(snapshot.evidence)
    return current.successCriteria.some((_criterion, index) => !covered.has(index)) ? 'early' : 'ready'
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
  // A reported gap, a suggested pause, or a change of the goal proposed elsewhere is answered on the Today page: no
  // decision is running beneath it, and the note says only that the step is over.
  const proposed = snapshot.goalProposal !== null || snapshot.pauseProposal || snapshot.gapFlags.some(flag => flag.status === 'open')
  return proposed ? 'resting' : 'deciding'
}

/**
 * What the note under a step's conversation changes: the way to finish the step, to choose its next step, to
 * decide the next step again, to confirm a change of the goal, and to the Today page and the goal's.
 */
export type StepTailInjected = Pick<
  LearningInjected,
  'hooks' | 'complete' | 'start' | 'chooseStep' | 'retryDecision' | 'showToday' | 'showGoal' | 'confirmGoal' | 'declineGoal' | 'arrival'
>

/** Full props of the note under the last turn of a step's conversation. */
export type StepTailNoteProps = PropsLocale<'learning'> & PropsRuntime<'conversation.chat.turnTail'> & InjectFace<StepTailInjected>

/**
 * Say under a step's conversation where the learner stands, and give the way on. While the step is in progress,
 * the note offers to finish it ahead of the evidence; once its standards are all met, the card asks for the step
 * to be finished and glows once as it arrives, from where the learner has been reading and writing. Finishing is
 * followed in the same place: the card says that it is under way, then that the step is over and its next step is
 * being decided, and how long that takes; a next step that was not decided is said there with the way to ask for
 * it again; a next step that waits is chosen there, in its sizes, with the Today page as the way to read it in
 * full and to ask for another. A change of the goal waits in the conversation that proposed it, as the card the
 * learner confirms it on. The other states are a line: the goal is over, a step was set aside, replaced, or ended
 * with its branch. The note stands under the last turn alone, so that a learner who reads on finds it once.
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
  sessionId, useLearning, complete, start, chooseStep, retryDecision, showToday, showGoal, confirmGoal, declineGoal, arrival, t,
}: StepTailNoteProps): ReactNode {
  const snapshot = useLearning(view => view.snapshot)
  const busy = useLearning(view => view.pending > 0)
  const state = stepTailState(snapshot, sessionId)
  // The way to finish arrives, and so does a next step to choose: the card glows as it appears.
  const [glow, endGlow] = useArrivalGlow(sessionId, state === 'ready' || state === 'waiting', arrival)
  if (state === null || snapshot === null) return null
  // A change of the goal waits as the card it is confirmed on, and as nothing else.
  const proposal = state === 'proposal' ? snapshot.goalProposal : null
  if (proposal !== null) {
    return (
      <GoalProposalCard
        proposal={proposal}
        size="panel"
        busy={busy}
        onConfirm={() => { void confirmGoal() }}
        onDecline={(reason) => { void declineGoal(reason) }}
        t={t}
      />
    )
  }
  const card = STEP_TAIL_CARD.has(state)
  const line = STEP_TAIL_LINE[state]
  const note = STEP_TAIL_NOTE[state]
  const next = snapshot.recommendedAction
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
        {line !== undefined && (
          <p className={shared.stepDone} role="status">
            <StateDot state={busy && state === 'ready' ? 'ongoing' : line.dot} />
            {busy && state === 'ready' ? t('turn.completing') : t(line.word)}
          </p>
        )}
        {state === 'early' && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { void complete() }}>{t('panel.finishEarly')}</Button>
        )}
        {state === 'ready' && <Button variant="primary" disabled={busy} onClick={() => { void complete() }}>{t('panel.complete')}</Button>}
        {state === 'deciding' && <Working text={t('turn.nextDeciding')} />}
        {state === 'failed' && <Button variant="primary" disabled={busy} onClick={() => { void retryDecision() }}>{t('blocked.retry')}</Button>}
        {state === 'waiting' && next !== null && next.alternatives.length > 0 && (
          <div className={shared.stepTailWide}>
            <StepRows
              action={next}
              depth={branchDepthOf(snapshot, next)}
              busy={busy}
              onStart={() => { void start() }}
              onChoose={(size) => { void chooseStep(size) }}
              t={t}
            />
            <Button variant="outline" size="sm" className={shared.stepTailAcross} disabled={busy} onClick={showToday}>
              {t('panel.detailToday')}
            </Button>
          </div>
        )}
        {state === 'waiting' && next !== null && next.alternatives.length === 0 && (
          <>
            <p className={shared.stepTailTitle}>{item(next.title)}</p>
            <Button variant="primary" size="sm" disabled={busy} onClick={() => { void start() }}>{t('action.start')}</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={showToday}>{t('panel.detailToday')}</Button>
          </>
        )}
        {state === 'set-aside' && <Button variant="primary" size="sm" onClick={showToday}>{t('turn.nextChoose')}</Button>}
        {state === 'over' && <Button variant="outline" size="sm" onClick={showGoal}>{t('done.viewGoal')}</Button>}
      </div>
      {card && note !== undefined && <p className={shared.stepNote}>{t(note)}</p>}
    </>
  )
}

/** How long the glow plays, and a moment more: its animation takes 1.2 seconds. */
const GLOW_MS = 1300

/**
 * Say once that the way to finish the step has arrived: the card glows as it appears, under a turn that closes
 * on a step already met and under one that meets it while the note stands, and not on any later frame, nor when
 * the note is drawn again under a new turn while it still asks. The model says which arrival is a new one.
 * @param sessionId - the conversation.
 * @param arrived - whether the note asks for the step to be finished.
 * @param arrival - the model's memory of what asked under the conversation before.
 * @returns whether the card glows, and the way to say the glow has played.
 */
function useArrivalGlow(
  sessionId: SessionId, arrived: boolean, arrival: (sessionId: SessionId, arrived: boolean) => boolean,
): [boolean, () => void] {
  const [glow, setGlow] = useState(false)
  useEffect(() => {
    if (!arrival(sessionId, arrived)) return
    setGlow(true)
    // The glow ends with its animation; where the frame is set to less motion there is none, and time ends it.
    const clock = window.setTimeout(() => { setGlow(false) }, GLOW_MS)
    return () => { window.clearTimeout(clock) }
  }, [sessionId, arrived, arrival])
  return [glow, () => { setGlow(false) }]
}
