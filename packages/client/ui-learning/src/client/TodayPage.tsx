/**
 * The Today page: the one thing to do next, and where every learning conversation starts. The
 * page opens on the goal in one of its states — no goal, being understood, being decided, waiting
 * to start, in progress, paused, or complete — and shows the cards where the learner decides.
 * Everything it reads arrives through the `useLearning` hook and everything it changes through
 * the injected callbacks.
 */
import { useId, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the frame's `main` keyed slot and the root standard props.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the SlotRegistry service merge the runtime share derives from.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the Session root standard-props merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningAction, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { LearningInjected } from './face.ts'
import { GapCard, GoalProposalCard, PauseProposalCard, ReturnMainlineButton } from './decisions.tsx'
import {
  CriteriaList, Skeleton, StreamStatus, TypeTag, Working, actionTypeLabel, actionStatusLabel, coveredIndexes,
  type LearningT,
} from './parts.tsx'
import css from './TodayPage.module.css'
import shared from './shared.module.css'

/** Full props of the Today page: the `main` runtime share, copy, and the injected learning face. */
export type TodayPageProps = PropsRuntime<'main', 'today'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

const NO_EVIDENCE: ReadonlySet<number> = new Set()

/** Submit on Enter the way a chat composer does; Shift+Enter breaks the line, and an IME confirm is not Enter. */
function submitOnEnter(submit: () => void): (event: KeyboardEvent<HTMLTextAreaElement>) => void {
  return (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }
}

/**
 * Render the Today page.
 * @param props - composed slot props: the learning hook, copy, and the injected callbacks.
 * @returns the page.
 */
export function TodayPage(props: TodayPageProps): ReactNode {
  const { useLearning, t, dismissNotice, reconnect, showGoal } = props
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const notice = useLearning(view => view.notice)
  const busy = useLearning(view => view.pending > 0)
  const goal = snapshot?.goal ?? null
  return (
    <div className={css.page} data-learning-today>
      <div className={css.column}>
        {goal !== null && snapshot?.state !== 'onboarding' && (
          <div className={css.top}>
            <span className={css.topLabel}>{t('today.goalLabel')}</span>
            <Button variant="ghost" size="sm" className={css.goalLink} onClick={showGoal}>
              <span className={css.goalTitle}>{goal.title}</span>
            </Button>
          </div>
        )}
        <StreamStatus
          notice={notice}
          connection={connection}
          dismissNotice={dismissNotice}
          reconnect={reconnect}
          connecting={<Skeleton label={t('status.loading')} />}
          t={t}
        />
        {connection === 'live' && snapshot !== null && <StateCards {...props} snapshot={snapshot} busy={busy} />}
      </div>
    </div>
  )
}

/** The card of the goal's state, with every card that waits for a decision above it. */
function StateCards({ snapshot, busy, t, ...actions }: { snapshot: LearningSnapshot; busy: boolean } & TodayPageProps): ReactNode {
  const openGap = snapshot.gapFlags.find(flag => flag.status === 'open') ?? null
  const pauseReason = snapshot.pauseProposal
    ? snapshot.goalEvents.find(event => event.kind === 'pause' && event.status === 'proposed')?.changeReason ?? ''
    : null
  // A declined note continues the conversation that proposed the change: go where the answer will be read.
  const decline = async (note: string): Promise<void> => {
    await actions.declineGoal(note)
    const target = snapshot.goalDialogue?.sessionId ?? snapshot.currentAction?.sessionId ?? null
    if (target !== null) actions.openSession(target)
  }
  const depthOf = (action: LearningAction): number | null =>
    action.branchId === null ? null : snapshot.branchStack.find(branch => branch.id === action.branchId)?.depth ?? null
  // A step finished last is worth naming only while the learner waits for what came after it.
  const lastDone = snapshot.state === 'waiting_for_action' || snapshot.state === 'awaiting_decision' ? snapshot.lastCompleted : null

  let main: ReactNode
  if (!snapshot.modelConfigured) {
    main = (
      <section className={shared.card}>
        <div className={shared.stack}>
          <div className={shared.stackSm}>
            <h1 className={shared.title}>{t('model.heading')}</h1>
            <p className={shared.body}>{t('model.body')}</p>
          </div>
          <div className={shared.actions}>
            <Button variant="primary" onClick={() => { actions.openSettings('models') }}>{t('model.open')}</Button>
          </div>
        </div>
      </section>
    )
  } else if (snapshot.goalProposal !== null) {
    main = (
      <GoalProposalCard
        proposal={snapshot.goalProposal}
        size="page"
        busy={busy}
        onConfirm={() => { void actions.confirmGoal() }}
        onDecline={(note) => { void decline(note) }}
        t={t}
      />
    )
  } else {
    switch (snapshot.state) {
      case 'onboarding':
        main = <AskCard busy={busy} heading={t('ask.heading')} onSay={(text) => { void actions.say(text) }} t={t} />
        break
      case 'exploring_goal': {
        const dialogue = snapshot.goalDialogue
        main = dialogue === null
          ? <AskCard busy={busy} heading={t('ask.heading')} onSay={(text) => { void actions.say(text) }} t={t} />
          : (
            <SimpleCard heading={t(dialogue.kind === 'revise' ? 'explore.reviseHeading' : 'explore.createHeading')}
              body={t('explore.body')}>
              <Button variant="primary" disabled={busy} onClick={() => { actions.openSession(dialogue.sessionId) }}>
                {t('explore.resume')}
              </Button>
            </SimpleCard>
          )
        break
      }
      case 'awaiting_decision':
        // A reported gap or a suggested pause is on the page for the learner to answer; no decision is
        // running beneath it, so the page does not say one is.
        main = snapshot.decision.phase === 'running' || (openGap === null && pauseReason === null)
          ? (
            <SimpleCard heading={t('deciding.heading')}>
              <Working text={t(snapshot.decision.phase === 'running' && snapshot.decision.trigger === 'adjust' ? 'deciding.afterAdjust' : 'deciding.body')} />
            </SimpleCard>
          )
          : null
        break
      case 'blocked':
        main = (
          <section className={shared.card}>
            <div className={shared.stack}>
              <div className={shared.stackSm}>
                <h1 className={shared.title}>{t('blocked.heading')}</h1>
                <p className={shared.body}>{t('blocked.hint')}</p>
                {snapshot.decision.phase === 'failed' && snapshot.decision.error.trim() !== '' && (
                  <div className={shared.errorBox}>
                    <p className={shared.errorText}>{snapshot.decision.error}</p>
                  </div>
                )}
              </div>
              <div className={shared.actions}>
                <Button variant="primary" disabled={busy} onClick={() => { void actions.retryDecision() }}>{t('blocked.retry')}</Button>
                <Button variant="outline" disabled={busy} onClick={() => { actions.openSettings('models') }}>
                  {t('blocked.settings')}
                </Button>
              </div>
            </div>
          </section>
        )
        break
      case 'waiting_for_action':
        main = snapshot.recommendedAction === null
          ? (
            <SimpleCard heading={t('deciding.heading')}>
              <Working text={t('deciding.body')} />
            </SimpleCard>
          )
          : (
            <StepCard
              action={snapshot.recommendedAction}
              depth={depthOf(snapshot.recommendedAction)}
              covered={NO_EVIDENCE}
              busy={busy}
              onStart={() => { void actions.start() }}
              onAdjust={(reason) => { void actions.adjust(reason) }}
              t={t}
            />
          )
        break
      case 'action_in_progress':
      case 'branch_in_progress':
      case 'awaiting_verification':
        main = snapshot.currentAction === null
          ? (
            <SimpleCard heading={t('deciding.heading')}>
              <Working text={t('deciding.body')} />
            </SimpleCard>
          )
          : (
            <ProgressCard
              action={snapshot.currentAction}
              depth={depthOf(snapshot.currentAction)}
              covered={coveredIndexes(snapshot.evidence)}
              verifying={snapshot.state === 'awaiting_verification' ? snapshot.verification : null}
              busy={busy}
              onStart={() => { void actions.start() }}
              onReturnMainline={() => { void actions.returnToMainline() }}
              t={t}
            />
          )
        break
      case 'revising_goal':
        main = (
          <SimpleCard heading={t('explore.reviseHeading')} body={t('explore.body')}>
            <Button variant="primary" disabled={busy} onClick={() => { void actions.say(t('goal.revisePrompt')) }}>
              {t('goal.revise')}
            </Button>
          </SimpleCard>
        )
        break
      case 'paused':
        main = (
          <SimpleCard heading={t('paused.heading')} body={t('paused.body')}>
            <Button variant="primary" disabled={busy} onClick={() => { void actions.resumeGoal() }}>{t('paused.resume')}</Button>
          </SimpleCard>
        )
        break
      case 'goal_completed':
        main = (
          <>
            <section className={shared.card}>
              <div className={shared.stack}>
                <div className={shared.stackSm}>
                  <h1 className={shared.title}>{t('done.heading')}</h1>
                  {snapshot.goal !== null && <p className={shared.body}>{snapshot.goal.title}</p>}
                  <p className={shared.body}>
                    {t('done.stats', { steps: snapshot.path.filter(item => item.status === 'completed').length, items: snapshot.knowledge.length })}
                  </p>
                </div>
                <div className={shared.actions}>
                  <Button variant="outline" onClick={actions.showGoal}>{t('done.viewGoal')}</Button>
                </div>
              </div>
            </section>
            <AskCard busy={busy} heading={t('done.new')} onSay={(text) => { void actions.say(text) }} t={t} />
          </>
        )
        break
    }
  }
  return (
    <>
      {lastDone !== null && <p className={shared.muted}>{t('action.lastDone', { title: lastDone.title })}</p>}
      {openGap !== null && (
        <GapCard
          flag={openGap}
          size="page"
          busy={busy}
          onAccept={() => { void actions.acceptGap(openGap.id) }}
          onDismiss={() => { void actions.dismissGap(openGap.id) }}
          t={t}
        />
      )}
      {pauseReason !== null && (
        <PauseProposalCard
          reason={pauseReason}
          size="page"
          busy={busy}
          onPause={() => { void actions.confirmGoal() }}
          onContinue={() => { void decline('') }}
          t={t}
        />
      )}
      {main}
    </>
  )
}

/** A heading, an optional sentence, and the one action that leaves the state. */
function SimpleCard({ heading, body, children }: { heading: string; body?: string; children: ReactNode }): ReactNode {
  const headingId = useId()
  return (
    <section className={shared.card} aria-labelledby={headingId}>
      <div className={shared.stack}>
        <div className={shared.stackSm}>
          <h1 className={shared.title} id={headingId}>{heading}</h1>
          {body !== undefined && <p className={shared.body}>{body}</p>}
        </div>
        <div className={shared.actions}>{children}</div>
      </div>
    </section>
  )
}

/** No goal to work on: the learner says what they want to learn and the goal dialogue opens in the conversation. */
function AskCard({ busy, heading, onSay, t }: {
  busy: boolean
  heading: string
  onSay: (text: string) => void
  t: LearningT
}): ReactNode {
  const headingId = useId()
  const [text, setText] = useState('')
  const submit = (): void => {
    const value = text.trim()
    if (value !== '' && !busy) onSay(value)
  }
  return (
    <section className={shared.card} aria-labelledby={headingId}>
      <div className={shared.stack}>
        <div className={shared.stackSm}>
          <h1 className={shared.title} id={headingId}>{heading}</h1>
          <p className={shared.body}>{t('ask.hint')}</p>
        </div>
        <textarea
          className={shared.field}
          rows={3}
          value={text}
          placeholder={t('ask.placeholder')}
          aria-labelledby={headingId}
          onChange={(event) => { setText(event.target.value) }}
          onKeyDown={submitOnEnter(submit)}
        />
        <div className={shared.actions}>
          <Button variant="primary" disabled={busy || text.trim() === ''} onClick={submit}>{t('ask.start')}</Button>
        </div>
      </div>
    </section>
  )
}

/** The kind, the step number, and the branch a step sits in. */
function StepEyebrow(
  { action, depth, state, t }: { action: LearningAction; depth: number | null; state?: string; t: LearningT },
): ReactNode {
  return (
    <p className={shared.eyebrow}>
      <TypeTag type={action.actionType} label={actionTypeLabel(t, action.actionType)} />
      <span>{t('action.step', { n: action.sequence })}</span>
      {depth !== null && <span>{t('action.branchTag', { depth })}</span>}
      {state !== undefined && <span>{state}</span>}
    </p>
  )
}

/** Time and tools a step takes. */
function StepMeta({ action, t }: { action: LearningAction; t: LearningT }): ReactNode {
  if (action.estimatedMinutes === null && action.toolTier === 'none') return null
  return (
    <p className={css.meta}>
      {action.estimatedMinutes !== null && <span>{t('action.minutes', { n: action.estimatedMinutes })}</span>}
      {action.toolTier !== 'none' && <span>{t('action.codeNote')}</span>}
    </p>
  )
}

/** The next step as the decision proposed it: start it, or ask for another with a reason. */
function StepCard({ action, depth, covered, busy, onStart, onAdjust, t }: {
  action: LearningAction
  depth: number | null
  covered: ReadonlySet<number>
  busy: boolean
  onStart: () => void
  onAdjust: (reason: string) => void
  t: LearningT
}): ReactNode {
  const headingId = useId()
  const adjustLabel = useId()
  const [adjusting, setAdjusting] = useState(false)
  const [reason, setReason] = useState('')
  return (
    <section className={shared.card} aria-labelledby={headingId}>
      <div className={shared.stack}>
        <div className={shared.stackSm}>
          <StepEyebrow action={action} depth={depth} t={t} />
          <h1 className={shared.title} id={headingId}>{action.title}</h1>
          {action.description.trim() !== '' && <p className={shared.body}>{action.description}</p>}
        </div>
        <div className={shared.group}>
          <p className={shared.label}>{t('action.whyHeading')}</p>
          <p className={shared.muted}>{action.rationale}</p>
        </div>
        <StepStandards action={action} covered={covered} t={t} />
        <div className={shared.actions}>
          <Button variant="primary" disabled={busy} onClick={onStart}>{t('action.start')}</Button>
          <Button variant="outline" disabled={busy} aria-expanded={adjusting} onClick={() => { setAdjusting(open => !open) }}>
            {t('action.adjust')}
          </Button>
        </div>
        {adjusting && (
          <div className={shared.stackSm}>
            <p className={shared.label} id={adjustLabel}>{t('action.adjustHeading')}</p>
            <textarea
              className={`${shared.field} ${shared.fieldSm}`}
              value={reason}
              placeholder={t('action.adjustPlaceholder')}
              aria-labelledby={adjustLabel}
              autoFocus
              onChange={(event) => { setReason(event.target.value) }}
              onKeyDown={submitOnEnter(() => { if (reason.trim() !== '' && !busy) onAdjust(reason.trim()) })}
            />
            <div className={shared.actions}>
              <Button variant="primary" size="sm" disabled={busy || reason.trim() === ''} onClick={() => { onAdjust(reason.trim()) }}>
                {t('action.adjustSend')}
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setAdjusting(false) }}>{t('action.cancel')}</Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * A step's completion standards with their evidence, then its time and tool note; the two step cards
 * on the Today page share them.
 * @param props.action - the step.
 * @param props.covered - the indexes of its standards that passing evidence covers.
 * @param props.t - the namespace translate seat.
 * @returns the standards and the note.
 */
function StepStandards({ action, covered, t }: { action: LearningAction; covered: ReadonlySet<number>; t: LearningT }): ReactNode {
  return (
    <>
      <div className={shared.group}>
        <p className={shared.label}>{t('action.criteriaHeading')}</p>
        <CriteriaList
          criteria={action.successCriteria}
          covered={covered}
          coveredLabel={t('panel.criterionCovered')}
          pendingLabel={t('panel.criterionPending')}
        />
      </div>
      <StepMeta action={action} t={t} />
    </>
  )
}

/** The step in progress: what it still needs, and the way back into its conversation. */
function ProgressCard({ action, depth, covered, verifying, busy, onStart, onReturnMainline, t }: {
  action: LearningAction
  depth: number | null
  covered: ReadonlySet<number>
  verifying: LearningSnapshot['verification']
  busy: boolean
  onStart: () => void
  onReturnMainline: () => void
  t: LearningT
}): ReactNode {
  const headingId = useId()
  return (
    <section className={shared.card} aria-labelledby={headingId}>
      <div className={shared.stack}>
        <div className={shared.stackSm}>
          <StepEyebrow action={action} depth={depth} state={actionStatusLabel(t, action.status)} t={t} />
          <h1 className={shared.title} id={headingId}>
            {verifying === null ? action.title : t('progress.verifyingHeading')}
          </h1>
          {verifying === null
            ? (action.description.trim() !== '' && <p className={shared.body}>{action.description}</p>)
            : <p className={shared.body}>{t('progress.verifyingBody', { n: verifying.pendingCriteria.length })}</p>}
        </div>
        <StepStandards action={action} covered={covered} t={t} />
        <div className={shared.actions}>
          <Button variant="primary" disabled={busy} onClick={onStart}>{t('progress.resume')}</Button>
          {depth !== null && <ReturnMainlineButton busy={busy} onConfirm={onReturnMainline} t={t} />}
        </div>
      </div>
    </section>
  )
}
