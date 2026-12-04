/**
 * The learning status column's content: what the AI currently uses to judge the learner's progress,
 * and beside a conversation the controls of the step on screen. It reads the learning state through
 * the `useLearning` hook and changes it through the injected callbacks; which surface it sits
 * beside arrives as plain props.
 */
import { useId } from 'react'
import type { ReactNode } from 'react'
import { Button, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningAction, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GapCard, GoalProposalCard, PauseProposalCard, ReturnMainlineButton } from './decisions.tsx'
import type { LearningInjected } from './face.tsx'
import {
  CriteriaList, KnowledgeList, PathList, StreamStatus, TypeTag, Working, actionTypeLabel, coveredIndexes,
  type LearningT,
} from './parts.tsx'
import css from './LearningPanel.module.css'

/** What the content changes: every write except the two that only the column's occupant makes. */
export type PanelInjected = Omit<LearningInjected, 'presentColumn' | 'reportDockable'>

/** Full props of the status column's content. */
export type LearningPanelProps = PropsLocale<'learning'> & InjectFace<PanelInjected> & {
  /** Whether the conversation fills the main column; the column then carries the step's controls and the decision cards. */
  inConversation: boolean
  /** The conversation on screen while the conversation fills the main column. */
  onScreenSession: SessionId | null
  /** Whether the Today page fills the main column; it shows the decision cards itself. */
  onToday: boolean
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
  useLearning, t, inConversation, onScreenSession, onToday, overlay, ...actions
}: LearningPanelProps): ReactNode {
  const headingId = useId()
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const busy = useLearning(view => view.pending > 0)
  return (
    <div className={css.panel}>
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
        <StreamStatus
          notice={null}
          connection={connection}
          dismissNotice={actions.dismissNotice}
          reconnect={actions.reconnect}
          connecting={<p className={css.text} role="status">{t('status.loading')}</p>}
          t={t}
        />
        {connection === 'live' && snapshot !== null && (
          <Body
            snapshot={snapshot}
            busy={busy}
            inConversation={inConversation}
            onScreenSession={onScreenSession}
            onToday={onToday}
            t={t}
            {...actions}
          />
        )}
      </div>
    </div>
  )
}

/** Every group of the column for one learning state. */
function Body({ snapshot, busy, inConversation, onScreenSession, onToday, t, ...actions }: {
  snapshot: LearningSnapshot
  busy: boolean
  inConversation: boolean
  onScreenSession: SessionId | null
  onToday: boolean
  t: LearningT
} & PanelActions): ReactNode {
  const stepHeadingId = useId()
  const current = snapshot.currentAction
  const focus = current ?? snapshot.recommendedAction
  const covered = coveredIndexes(snapshot.evidence)
  const openGap = snapshot.gapFlags.find(flag => flag.status === 'open') ?? null
  const pauseReason = snapshot.pauseProposal
    ? snapshot.goalEvents.find(event => event.kind === 'pause' && event.status === 'proposed')?.changeReason ?? ''
    : null
  const dialogueOnScreen = snapshot.goalDialogue !== null && snapshot.goalDialogue.sessionId === onScreenSession
  const proposal = inConversation || !dialogueOnScreen ? snapshot.goalProposal : null
  const decisionCount = (proposal !== null ? 1 : 0) + (openGap !== null ? 1 : 0) + (pauseReason !== null ? 1 : 0)
  const branch = current?.branchId === null || current?.branchId === undefined
    ? null
    : snapshot.branchStack.find(item => item.id === current.branchId) ?? null
  const depthOf = (action: LearningAction): number | null =>
    action.branchId === null ? null : snapshot.branchStack.find(item => item.id === action.branchId)?.depth ?? null
  const decline = async (note: string): Promise<void> => {
    await actions.declineGoal(note)
    const target = snapshot.goalDialogue?.sessionId ?? current?.sessionId ?? null
    if (target !== null) actions.openSession(target)
  }
  // The learner sits in the conversation of the step that finished last; only then is that worth saying.
  const finished = snapshot.lastCompleted
  const inFinishedStep = finished !== null && snapshot.recentActions
    .find(action => action.id === finished.actionId)?.sessionId === onScreenSession
  const step = (action: LearningAction, label: string): ReactNode => (
    <section className={css.group} aria-labelledby={stepHeadingId}>
      <p className={css.label}>{label}</p>
      <p className={css.eyebrow}>
        <TypeTag type={action.actionType} label={actionTypeLabel(t, action.actionType)} />
        {depthOf(action) !== null && <span>{t('panel.branchTag', { depth: depthOf(action) })}</span>}
      </p>
      <h3 className={css.actionTitle} id={stepHeadingId}>{action.title}</h3>
      {action.description.trim() !== '' && <p className={css.text}>{action.description}</p>}
    </section>
  )

  if (snapshot.goal === null) {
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
        {inConversation && dialogueOnScreen && <p className={css.text}>{t('explore.panelBody')}</p>}
      </div>
    )
  }
  return (
    <div className={css.body}>
      {/* Decisions: beside the conversation the column is where they are made; on the Today page the page shows them. */}
      {inConversation && proposal !== null && (
        <GoalProposalCard
          proposal={proposal}
          size="panel"
          busy={busy}
          onConfirm={() => { void actions.confirmGoal() }}
          onDecline={(note) => { void decline(note) }}
          t={t}
        />
      )}
      {inConversation && openGap !== null && (
        <GapCard
          flag={openGap}
          size="panel"
          busy={busy}
          onAccept={() => { void actions.acceptGap(openGap.id) }}
          onDismiss={() => { void actions.dismissGap(openGap.id) }}
          t={t}
        />
      )}
      {inConversation && pauseReason !== null && (
        <PauseProposalCard
          reason={pauseReason}
          size="panel"
          busy={busy}
          onPause={() => { void actions.confirmGoal() }}
          onContinue={() => { void decline('') }}
          t={t}
        />
      )}
      {!inConversation && !onToday && decisionCount > 0 && (
        <section className={css.group}>
          <p className={css.text}>{t('panel.decide', { n: decisionCount })}</p>
          <div className={css.actions}>
            <Button variant="primary" size="sm" onClick={actions.showToday}>{t('panel.goToday')}</Button>
          </div>
        </section>
      )}
      {inConversation && snapshot.decision.phase === 'running' && <Working text={t('deciding.heading')} />}
      {inConversation && snapshot.decision.phase === 'failed' && (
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
      {/* In the conversation that just finished a step, the learner has not seen Today: say what became of it. */}
      {inConversation && current === null && snapshot.recommendedAction !== null && inFinishedStep && (
        <p className={css.text}>{t('panel.completed', { title: finished?.title ?? '' })}</p>
      )}
      {focus !== null && step(focus, current === null ? t('panel.nextAction') : t('panel.currentAction'))}
      {focus === null && <p className={css.text}>{t('panel.noAction')}</p>}
      {focus !== null && (
        <section className={css.group} aria-label={t('panel.criteria')}>
          <p className={css.label}>{t('panel.criteria')}</p>
          <CriteriaList
            criteria={focus.successCriteria}
            covered={covered}
            coveredLabel={t('panel.criterionCovered')}
            pendingLabel={t('panel.criterionPending')}
          />
        </section>
      )}
      {current === null && snapshot.recommendedAction !== null && !onToday && (
        <div className={css.actions}>
          <Button variant="primary" size="sm" onClick={actions.showToday}>{t('panel.goToday')}</Button>
        </div>
      )}
      {inConversation && current !== null && current.status === 'in_progress' && (
        <div className={css.group}>
          <Button variant="primary" className={css.wide} disabled={busy} onClick={() => { void actions.complete() }}>
            {t('panel.complete')}
          </Button>
          <p className={css.muted}>{t('panel.completeHint')}</p>
        </div>
      )}
      {inConversation && snapshot.state === 'awaiting_verification' && snapshot.verification !== null && (
        <section className={css.group}>
          <p className={css.text}>{t('progress.verifyingBody', { n: snapshot.verification.pendingCriteria.length })}</p>
        </section>
      )}
      {branch !== null && (
        <section className={css.group}>
          <p className={css.label}>{t('panel.branchTag', { depth: branch.depth })}</p>
          <p className={css.text}>{t('panel.branchGap', { gap: branch.knowledgeGap })}</p>
          <p className={css.muted}>{t('panel.branchExit', { condition: branch.exitCondition })}</p>
          <div className={css.actions}>
            <ReturnMainlineButton busy={busy} onConfirm={() => { void actions.returnToMainline() }} t={t} />
          </div>
        </section>
      )}
      {/* Nothing walked and nothing recorded yet: the column then keeps to what there is to decide. */}
      {snapshot.path.length > 0 && (
        <section className={css.group} aria-label={t('panel.path')}>
          <p className={css.label}>{t('panel.path')}</p>
          <PathList items={snapshot.path} limit={8} emptyLabel={t('panel.pathEmpty')} t={t} />
        </section>
      )}
      {snapshot.knowledge.length > 0 && (
        <section className={css.group} aria-label={t('panel.mastery')}>
          <p className={css.label}>{t('panel.mastery')}</p>
          <KnowledgeList items={snapshot.knowledge} emptyLabel={t('panel.masteryEmpty')} t={t} />
        </section>
      )}
      <p className={css.tip}>{t('panel.tip')}</p>
    </div>
  )
}
