/**
 * The learning status column's content: what the AI currently uses to judge the learner's progress,
 * and beside a conversation the controls of the step on screen. It reads the learning state through
 * the `useLearning` hook and changes it through the injected callbacks; which surface it sits
 * beside arrives as plain props. The column reports: one flat block a group, every line of text on
 * one axis, a hairline between blocks. The way to finish a step belongs to the end of its conversation;
 * the column offers only to finish ahead of the evidence. The conversation's end sends the learner across to
 * the sizes of the next step; the column brings them into view, sets the focus on the first of them, and glows.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import clsx from 'clsx'
import { Button, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {
  LearningAction, LearningDecisionStatus, LearningGoal, LearningKnowledgeItem, LearningSnapshot, LearningStepSize,
} from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GapCard, GoalProposalCard, PauseProposalCard, ReturnMainlineButton } from './decisions.tsx'
import type { LearningInjected } from './face.tsx'
import { KnowledgeList, PathList, StreamStatus, Working, actionStatusLabel, coveredIndexes, type LearningT } from './parts.tsx'
import { item, line } from './present.ts'
import { StepFacts, StepRows } from './step.tsx'
import css from './LearningPanel.module.css'
import shared from './shared.module.css'

/** What the content changes: every write except the two that only the column's occupant makes. */
export type PanelInjected = Omit<LearningInjected, 'presentColumn' | 'reportDockable'>

/** Full props of the status column's content. */
export type LearningPanelProps = PropsLocale<'learning'> & InjectFace<PanelInjected> & {
  /** Whether the conversation fills the main column; the column then carries the step's controls and the decision cards. */
  inConversation: boolean
  /** The conversation on screen while the conversation fills the main column. */
  onScreenSession: SessionId | null
  /** Whether the Today page fills the main column; it shows the decision cards and the next step itself. */
  onToday: boolean
  /** Whether the Goal page fills the main column; it shows the goal, the path, and the knowledge itself. */
  onGoal?: boolean | undefined
  /** Whether the column covers the conversation instead of sitting beside it. */
  overlay: boolean
}

/** The callbacks the content changes. */
type PanelActions = Omit<PanelInjected, 'hooks'>

/**
 * Render the learning status column's content.
 * @param props - the learning hook, copy, the injected callbacks, and which surface the column sits beside.
 * @returns the column's content.
 */
export function LearningPanel({
  useLearning, t, inConversation, onScreenSession, onToday, onGoal = false, overlay, ...actions
}: LearningPanelProps): ReactNode {
  const headingId = useId()
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const busy = useLearning(view => view.pending > 0)
  // The Today page and the Goal page say a failed request themselves; beside a conversation the column is
  // where the action was taken, so it says it there.
  const notice = useLearning(view => (inConversation ? view.notice : null))
  // Each time the conversation sends the learner across to the sizes of the next step, the column brings them into
  // view and takes the focus there, so that the keyboard and a screen reader arrive as well as the eye.
  const nextStepCall = useLearning(view => view.nextStepCall)
  const nextStep = useRef<HTMLElement>(null)
  useEffect(() => {
    const sizes = nextStep.current
    if (nextStepCall === 0 || sizes === null) return
    sizes.scrollIntoView({ block: 'nearest' })
    // While a request is under way the sizes take no input, and the focus stays where it is.
    sizes.querySelector<HTMLElement>('[data-rows] button:not([disabled])')?.focus()
  }, [nextStepCall])
  // The column glows once when the next step that was being decided is on show in it, and again on each call.
  const [flash, endFlash] = useColumnFlash(snapshot?.decision ?? null, nextStepCall)
  return (
    <div
      className={css.panel}
      data-flash={flash ? '' : undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) endFlash()
      }}
    >
      <header className={css.header}>
        <h2 className={css.heading} id={headingId}>{t('panel.heading')}</h2>
        {overlay && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('panel.close')}
            icon={<IconCloseOutlineRegular />}
            onClick={() => { actions.setOverlay(false) }}
          />
        )}
      </header>
      <div className={css.scroll}>
        <div className={css.notices}>
          <StreamStatus
            notice={notice}
            connection={connection}
            dismissNotice={actions.dismissNotice}
            reconnect={actions.reconnect}
            connecting={<p className={css.text} role="status">{t('status.loading')}</p>}
            t={t}
          />
        </div>
        {connection === 'live' && snapshot !== null && (
          <Body
            snapshot={snapshot}
            busy={busy}
            inConversation={inConversation}
            onScreenSession={onScreenSession}
            onToday={onToday}
            onGoal={onGoal}
            nextStepRef={nextStep}
            t={t}
            {...actions}
          />
        )}
      </div>
    </div>
  )
}

/** How many knowledge items the column lists; the Goal page lists them all. */
const KNOWLEDGE_SHOWN = 6

/**
 * The knowledge the column reports: what the learner has shown something of. An item nothing was ever
 * recorded against says only that it was never assessed; the Goal page lists it with the rest.
 * @param knowledge - the goal's knowledge.
 * @returns the items with a mastery beyond `unknown`.
 */
function shownKnowledge(knowledge: readonly LearningKnowledgeItem[]): LearningKnowledgeItem[] {
  return knowledge.filter(item => item.mastery !== 'unknown')
}

/** No standard of a step has evidence on show: the column keeps no evidence of a step that is not the one on hand. */
const NO_EVIDENCE: ReadonlySet<number> = new Set()

/**
 * How many of a step's standards no passing evidence covers.
 * @param step - the step.
 * @param covered - indexes of the standards passing evidence covers.
 * @returns the count of the standards left without evidence.
 */
function uncoveredCount(step: LearningAction, covered: ReadonlySet<number>): number {
  return step.successCriteria.filter((_criterion, index) => !covered.has(index)).length
}

/**
 * Glow the column once when the next-step decision that was running has landed: what it decided is on show now.
 * It glows once more each time the conversation sends the learner across to what was decided.
 * @param decision - the background decision; null before the first frame arrives.
 * @param call - how many times the conversation has sent the learner across.
 * @returns whether the column glows, and the way to say the glow has played.
 */
function useColumnFlash(decision: LearningDecisionStatus | null, call: number): [boolean, () => void] {
  const [flash, setFlash] = useState(false)
  const before = useRef(decision?.phase ?? null)
  useEffect(() => {
    const was = before.current
    before.current = decision?.phase ?? null
    if (was === 'running' && decision?.phase === 'idle') setFlash(true)
  }, [decision])
  useEffect(() => {
    if (call > 0) setFlash(true)
  }, [call])
  return [flash, () => { setFlash(false) }]
}

/**
 * Every group of the column for one learning state: what waits for the learner to decide, then the goal
 * and the step, then where the learner stands.
 */
function Body({ snapshot, busy, inConversation, onScreenSession, onToday, onGoal, nextStepRef, t, ...actions }: {
  snapshot: LearningSnapshot
  busy: boolean
  inConversation: boolean
  onScreenSession: SessionId | null
  onToday: boolean
  onGoal: boolean
  /** The sizes of the next step when the column offers them: the column scrolls here for the learner. */
  nextStepRef: RefObject<HTMLElement | null>
  t: LearningT
} & PanelActions): ReactNode {
  const stepHeadingId = useId()
  const visitedHeadingId = useId()
  const goal = snapshot.goal
  const current = snapshot.currentAction
  const recommended = snapshot.recommendedAction
  const focus = current ?? recommended
  // The conversation of another step on screen, opened from the list to be read again: the column shows that step
  // as it stands now, with nothing to do in it. The conversation of the step that finished last is no visit while
  // no other step is on hand: it is where the learner stands, and beside it the column shows what comes next.
  const opened = inConversation && onScreenSession !== null && onScreenSession !== focus?.sessionId
    ? snapshot.recentActions.find(action => action.sessionId === onScreenSession) ?? null
    : null
  const visited = opened !== null && (current !== null || opened.id !== snapshot.lastCompleted?.actionId) ? opened : null
  const covered = coveredIndexes(snapshot.evidence)
  // The learner sits in the conversation of the step that finished last; only then is that worth saying.
  const finished = snapshot.lastCompleted
  const inFinishedStep = finished !== null && snapshot.recentActions
    .find(action => action.id === finished.actionId)?.sessionId === onScreenSession
  // The step on hand is in the conversation on screen, and a standard of it has no evidence yet: the learner who
  // holds they are done anyway asks for the verification from the column; its questions are the conversation's.
  const finishEarly = inConversation && current !== null && current.sessionId === onScreenSession
    && current.status === 'in_progress' && uncoveredCount(current, covered) > 0
  const openGap = snapshot.gapFlags.find(flag => flag.status === 'open') ?? null
  const pauseReason = snapshot.pauseProposal
    ? snapshot.goalEvents.find(event => event.kind === 'pause' && event.status === 'proposed')?.changeReason ?? ''
    : null
  const dialogueOnScreen = snapshot.goalDialogue !== null && snapshot.goalDialogue.sessionId === onScreenSession
  const proposal = inConversation || !dialogueOnScreen ? snapshot.goalProposal : null
  const decisionCount = (proposal !== null ? 1 : 0) + (openGap !== null ? 1 : 0) + (pauseReason !== null ? 1 : 0)
  const branch = current?.branchId == null
    ? null
    : snapshot.branchStack.find(item => item.id === current.branchId) ?? null
  const decline = async (note: string): Promise<void> => {
    await actions.declineGoal(note)
    const target = snapshot.goalDialogue?.sessionId ?? current?.sessionId ?? null
    if (target !== null) actions.openSession(target)
  }
  // Beside the conversation of the step that finished last the line above says it; a page laid over that
  // conversation is not beside it, and there the path keeps the step.
  const justFinished = inConversation && inFinishedStep
  // The path says what the step on show does not: a step that still waits is no step walked, and a path
  // that holds the step in progress alone says nothing beyond the step's own card.
  const walked = snapshot.path
    .filter(step => step.status !== 'recommended' && step.actionId !== current?.id)
    .filter(step => !justFinished || step.actionId !== finished.actionId)
  // A step that waits is started only while the goal is active. The Today page shows it in cards of its own;
  // everywhere else the column offers its sizes.
  const canStart = goal?.status === 'active'
  const choosing = canStart && !onToday && current === null && recommended !== null && recommended.alternatives.length > 0
  // The way to a step that waits to be started, where the column offers its card alone.
  const wayOn = canStart && current === null && recommended !== null && !onToday && !choosing
    ? <div className={css.actions}><Button variant="outline" size="sm" onClick={actions.showToday}>{t('panel.goToday')}</Button></div>
    : null

  if (goal === null) {
    // A goal is written down only once the dialogue proposes one; until then the column explains the dialogue.
    const dialogue = snapshot.goalDialogue
    return (
      <div className={css.body}>
        {dialogue === null && <p className={css.text}>{t('goal.none')}</p>}
        {dialogue === null && !onToday && (
          <div className={css.actions}>
            <Button variant="outline" size="sm" onClick={actions.showToday}>{t('panel.goToday')}</Button>
          </div>
        )}
        {dialogue !== null && !(inConversation && dialogueOnScreen) && !onToday && (
          <section className={css.group}>
            <p className={css.text}>
              {t(dialogue.kind === 'revise' ? 'explore.reviseHeading' : 'explore.createHeading')}
            </p>
            <p className={css.muted}>{t('explore.panelBody')}</p>
            <div className={css.actions}>
              <Button variant="primary" size="sm" onClick={() => { actions.openSession(dialogue.sessionId) }}>
                {t('explore.resume')}
              </Button>
            </div>
          </section>
        )}
        {inConversation && dialogueOnScreen && <p className={clsx(css.text, css.block)}>{t('explore.panelBody')}</p>}
      </div>
    )
  }

  // Nothing waits for the learner and the step stands on screen: the column opens on the goal the step works towards.
  const nothingWaiting = decisionCount === 0 && snapshot.decision.phase !== 'failed' && focus !== null
  return (
    <div className={css.body}>
      {/* Decisions: beside the conversation the column is where they are made; on the Today page the page shows them. */}
      {inConversation && (proposal !== null || openGap !== null || pauseReason !== null) && (
        <div className={css.raised}>
          {proposal !== null && (
            <GoalProposalCard
              proposal={proposal}
              size="panel"
              busy={busy}
              onConfirm={() => { void actions.confirmGoal() }}
              onDecline={(note) => { void decline(note) }}
              t={t}
            />
          )}
          {openGap !== null && (
            <GapCard
              flag={openGap}
              size="panel"
              busy={busy}
              onAccept={() => { void actions.acceptGap(openGap.id) }}
              onDismiss={() => { void actions.dismissGap(openGap.id) }}
              t={t}
            />
          )}
          {pauseReason !== null && (
            <PauseProposalCard
              reason={pauseReason}
              size="panel"
              busy={busy}
              onPause={() => { void actions.confirmGoal() }}
              onContinue={() => { void decline('') }}
              t={t}
            />
          )}
        </div>
      )}
      {!inConversation && !onToday && decisionCount > 0 && (
        <section className={css.group}>
          <p className={css.text}>{t('panel.decide', { n: decisionCount })}</p>
          <div className={css.actions}>
            <Button variant="primary" size="sm" onClick={actions.showToday}>{t('panel.goToday')}</Button>
          </div>
        </section>
      )}
      {inConversation && !inFinishedStep && snapshot.decision.phase === 'running' && (
        <div className={css.block}><Working text={t('deciding.heading')} /></div>
      )}
      {inConversation && !inFinishedStep && snapshot.decision.phase === 'failed' && (
        <section className={css.group}>
          <p className={css.text}>{t('blocked.heading')}</p>
          <p className={css.muted}>{t('blocked.hint')}</p>
          <div className={css.actions}>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => { void actions.retryDecision() }}>
              {t('blocked.retry')}
            </Button>
          </div>
        </section>
      )}
      {nothingWaiting && !onGoal && <GoalLine goal={goal} snapshot={snapshot} showGoal={actions.showGoal} t={t} />}
      {/* In the conversation that just finished a step, the learner has not seen Today: say what became of it. */}
      {inConversation && current === null && recommended !== null && inFinishedStep && (
        <p className={clsx(shared.done, css.finished)}>{t('panel.completed', { title: item(finished.title) })}</p>
      )}
      {/* The choice comes first: the step's own card follows it, for the learner who wants to read on. */}
      {choosing && (
        <section ref={nextStepRef} className={css.block}>
          <StepRows
            action={recommended}
            depth={depthOf(snapshot, recommended)}
            busy={busy}
            onStart={() => { void actions.start() }}
            onChoose={(size: LearningStepSize) => { void actions.chooseStep(size) }}
            t={t}
          />
          {/* In the conversation, the way to the fuller choice on the Today page stays. */}
          {inConversation && (
            <div className={css.actions}>
              <Button variant="outline" size="sm" onClick={actions.showToday}>{t('panel.detailToday')}</Button>
            </div>
          )}
        </section>
      )}
      {/* The Today page shows the step in the main column, and a step that waits to be chosen is said by its rows:
          the column would say it twice. A step in progress is not said beside another step's conversation; a step
          that waits is, as the way to it names the step then. */}
      {focus !== null && !onToday && !choosing && (visited === null || current === null) && (
        <section className={css.step} aria-labelledby={stepHeadingId}>
          <StepFacts
            key={focus.id}
            action={focus}
            depth={depthOf(snapshot, focus)}
            state={current === null ? undefined : actionStatusLabel(t, current.status)}
            status={current === null ? undefined : current.status}
            covered={covered}
            density="panel"
            headingId={stepHeadingId}
            t={t}
          />
          {finishEarly && (
            <div className={css.actions}>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => { void actions.complete() }}>
                {t('panel.finishEarly')}
              </Button>
            </div>
          )}
        </section>
      )}
      {/* Beside another step's conversation, the way to the step that waits goes with that step's card, before the
          step on show. */}
      {visited !== null && wayOn}
      {visited !== null && (
        <section className={css.step} aria-labelledby={visitedHeadingId}>
          <StepFacts
            key={visited.id}
            action={visited}
            depth={depthOf(snapshot, visited)}
            state={actionStatusLabel(t, visited.status)}
            status={visited.status}
            covered={NO_EVIDENCE}
            density="panel"
            headingId={visitedHeadingId}
            standards={false}
            t={t}
          />
        </section>
      )}
      {/* While a decision is on show, being made, or failed, or while the goal is neither active nor over, a line
          about the step there is none of would only be noise. */}
      {focus === null && decisionCount === 0 && snapshot.decision.phase === 'idle' && (goal.status === 'active' || goal.status === 'paused') && (
        <p className={clsx(css.text, css.block)}>{t('panel.noAction')}</p>
      )}
      {/* The Today page shows a waiting step itself; anywhere else the way there is the one thing left to offer. */}
      {visited === null && wayOn}
      {/* The conversation of a verification carries the questions itself; the column explains only when it is elsewhere. */}
      {!inConversation && snapshot.state === 'awaiting_verification' && snapshot.verification !== null && (
        <p className={clsx(css.text, css.block)}>{t('progress.verifyingBody', { n: snapshot.verification.pendingCriteria.length })}</p>
      )}
      {branch !== null && (
        <section className={css.branch}>
          <p className={css.label}>{t('panel.branchTag', { depth: branch.depth })}</p>
          <p className={css.text}>{t('panel.branchGap', { gap: line(branch.knowledgeGap) })}</p>
          <p className={css.muted}>{t('panel.branchExit', { condition: line(branch.exitCondition) })}</p>
          <div className={css.actions}>
            <ReturnMainlineButton busy={busy} onConfirm={() => { void actions.returnToMainline() }} t={t} />
          </div>
        </section>
      )}
      {/* Where the learner stands: read when asked for, quiet otherwise; the Goal page says all of it itself. */}
      {!onGoal && walked.length > 0 && (
        <section className={css.group} aria-label={t('panel.path')}>
          <p className={css.label}>{t('panel.path')}</p>
          <PathList items={walked} limit={8} emptyLabel={t('panel.pathEmpty')} t={t} />
        </section>
      )}
      {!onGoal && shownKnowledge(snapshot.knowledge).length > 0 && (
        <section className={css.group} aria-label={t('panel.mastery')}>
          <p className={css.label}>{t('panel.mastery')}</p>
          <KnowledgeList items={shownKnowledge(snapshot.knowledge)} limit={KNOWLEDGE_SHOWN} emptyLabel={t('panel.masteryEmpty')} t={t} />
          {shownKnowledge(snapshot.knowledge).length > KNOWLEDGE_SHOWN && (
            <p className={css.muted}>{t('panel.masteryMore', { n: shownKnowledge(snapshot.knowledge).length - KNOWLEDGE_SHOWN })}</p>
          )}
        </section>
      )}
    </div>
  )
}

/** Depth of the branch a step lies in; null on the mainline. */
function depthOf(snapshot: LearningSnapshot, action: LearningAction): number | null {
  return action.branchId === null ? null : snapshot.branchStack.find(item => item.id === action.branchId)?.depth ?? null
}

/** The goal the step on screen works towards, with the way to its page. */
function GoalLine({ goal, snapshot, showGoal, t }: {
  goal: LearningGoal
  snapshot: LearningSnapshot
  showGoal: () => void
  t: LearningT
}): ReactNode {
  const done = snapshot.path.filter(step => step.status === 'completed').length
  return (
    <button type="button" className={css.goal} onClick={showGoal} title={t('done.viewGoal')}>
      <span className={css.goalLabel}>{t('panel.goal')}</span>
      <span className={css.goalTitle}>{item(goal.title)}</span>
      <span className={css.goalMeta}>
        {t('panel.stepsDone', { n: done })}
        {goal.status === 'paused' && <span>{t('goal.status.paused')}</span>}
      </span>
    </button>
  )
}
