/**
 * The Today page: the one thing to do next, and where every learning conversation starts. The
 * page opens on the goal in one of its states — no goal, being understood, being decided, waiting
 * to start, in progress, paused, or complete — and shows the cards where the learner decides.
 * Everything it reads arrives through the `useLearning` hook and everything it changes through
 * the injected callbacks.
 */
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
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
import type { LearningAction, LearningSnapshot, LearningStepSize } from '@deepseek-ai/dsh-learning/types'
import type { LearningInjected } from './face.ts'
import { GapCard, GoalProposalCard, PauseProposalCard, ReturnMainlineButton } from './decisions.tsx'
import { Onboarding } from './Onboarding.tsx'
import {
  Prose, Skeleton, StreamStatus, Working, actionStatusLabel, branchDepthOf, coveredIndexes, submitOnEnter, type LearningT,
} from './parts.tsx'
import { item, lastDoneToName } from './present.ts'
import { StepChoices, StepCompare, StepFacts } from './step.tsx'
import css from './TodayPage.module.css'
import shared from './shared.module.css'

/** Full props of the Today page: the `main` runtime share, copy, and the injected learning face. */
export type TodayPageProps = PropsRuntime<'main', 'today'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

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
              {/* A long name is cut to the link’s width; the whole of it is read on hover. */}
              <span className={css.goalTitle} title={item(goal.title)}>{item(goal.title)}</span>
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
  // A declined note continues the conversation that proposed the change: go where the answer will be read, but only
  // when the backend took the decline. A refused decline stays on this page, where its failure is shown.
  const decline = async (note: string): Promise<void> => {
    if (!await actions.declineGoal(note)) return
    const target = snapshot.goalDialogue?.sessionId ?? snapshot.currentAction?.sessionId ?? null
    if (target !== null) actions.openSession(target)
  }
  const depthOf = (action: LearningAction): number | null => branchDepthOf(snapshot, action)
  // A step finished last is worth naming only while the learner waits for what came after it, and only
  // while it lies on the way to the step shown (lastDoneToName).
  const lastDone = snapshot.state === 'waiting_for_action' || snapshot.state === 'awaiting_decision' ? lastDoneToName(snapshot) : null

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
        // Before the goal exists, the welcome questionnaire runs once; after it is answered the
        // learner says what they want to learn and the goal dialogue opens in the conversation.
        main = snapshot.preferences === null
          ? <Onboarding t={t} face={actions} />
          : <AskCard busy={busy} heading={t('ask.heading')} onSay={(text) => { void actions.say(text) }} t={t} />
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
            <>
              <NextStep
                action={snapshot.recommendedAction}
                depth={depthOf(snapshot.recommendedAction)}
                covered={coveredIndexes(snapshot.evidence)}
                busy={busy}
                onStart={() => { void actions.start() }}
                onChoose={(size) => { void actions.chooseStep(size) }}
                onAdjust={(reason) => { void actions.adjust(reason) }}
                t={t}
              />
              {/* The next step lies in a branch: the learner can leave the branch from here, before starting it. */}
              {depthOf(snapshot.recommendedAction) !== null && (
                <section className={`${shared.card} ${css.beside}`}>
                  <div className={shared.actions}>
                    <ReturnMainlineButton busy={busy} onConfirm={() => { void actions.returnToMainline() }} t={t} />
                  </div>
                </section>
              )}
            </>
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
                  {snapshot.goal !== null && <p className={shared.body}>{item(snapshot.goal.title)}</p>}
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
      {lastDone !== null && <p className={shared.done}>{t('action.lastDone', { title: item(lastDone.title) })}</p>}
      {openGap !== null && (
        <GapCard
          flag={openGap}
          busy={busy}
          onAccept={() => { void actions.acceptGap(openGap.id) }}
          onDismiss={() => { void actions.dismissGap(openGap.id) }}
          t={t}
        />
      )}
      {pauseReason !== null && (
        <PauseProposalCard
          reason={pauseReason}
          busy={busy}
          onPause={() => { void actions.confirmGoal() }}
          onContinue={() => { void decline('') }}
          t={t}
        />
      )}
      {/* Said above the card whose action calls the model; that action stays usable, so the learner can still try. */}
      {snapshot.modelReachable === false && callsModelNext(snapshot) && (
        <p className={css.gatewayHint} role="status">{t('model.unreachable')}</p>
      )}
      {main}
    </>
  )
}

/** Whether the page's next action calls the model, which is what an unreachable gateway warns about. */
function callsModelNext(snapshot: LearningSnapshot): boolean {
  return snapshot.modelConfigured && snapshot.goalProposal === null && snapshot.state !== 'blocked'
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

/** The next step while it waits to be started: in its sizes when it comes in more than one, else as one card. */
function NextStep({ action, depth, covered, busy, onStart, onChoose, onAdjust, t }: {
  action: LearningAction
  depth: number | null
  /** Indexes of the action's success criteria that passing evidence covers: a step set aside and offered again keeps its evidence. */
  covered: ReadonlySet<number>
  busy: boolean
  onStart: () => void
  onChoose: (size: LearningStepSize) => void
  onAdjust: (reason: string) => void
  t: LearningT
}): ReactNode {
  const headingId = useId()
  if (action.alternatives.length === 0) {
    return (
      <section className={shared.card} aria-labelledby={headingId}>
        <div className={shared.stack}>
          <StepFacts action={action} depth={depth} covered={covered} headingId={headingId} t={t} />
          <div className={shared.actions}>
            <Button variant="primary" disabled={busy} onClick={onStart}>{t('action.start')}</Button>
          </div>
          <StepWhy action={action} busy={busy} onAdjust={onAdjust} t={t} />
        </div>
      </section>
    )
  }
  return (
    <>
      <StepChoices action={action} depth={depth} busy={busy} onStart={onStart} onChoose={onChoose} t={t} />
      <section className={`${shared.card} ${css.beside}`}>
        <div className={shared.stackSm}>
          <StepWhy action={action} busy={busy} onAdjust={onAdjust} t={t} />
        </div>
      </section>
    </>
  )
}

/**
 * Why the agent recommends the step it does — its sizes beside each other when it comes in more than one —
 * the step's whole reason and full brief for its tutor, and the way to ask for another step.
 */
function StepWhy({ action, busy, onAdjust, t }: {
  action: LearningAction
  busy: boolean
  onAdjust: (reason: string) => void
  t: LearningT
}): ReactNode {
  const adjustLabel = useId()
  const [adjusting, setAdjusting] = useState(false)
  const [reason, setReason] = useState('')
  // A step that comes in sizes is compared by them; one size is explained in a paragraph.
  const sized = action.alternatives.length > 0
  // The folded brief holds a sized step's whole reason, and the step's brief for its tutor.
  const brief = [sized ? action.rationale.trim() : '', action.description.trim()].filter(text => text !== '')
  return (
    <>
      {sized && (
        <div className={shared.group}>
          <p className={shared.label}>{t('offer.why')}</p>
          <StepCompare action={action} t={t} />
        </div>
      )}
      {!sized && action.rationale.trim() !== '' && (
        <div className={shared.group}>
          <p className={shared.label}>{t('offer.why')}</p>
          <Prose text={action.rationale} t={t} />
        </div>
      )}
      {brief.length > 0 && (
        <details className={css.detail}>
          <summary className={css.detailSummary}>{t('action.detail')}</summary>
          {brief.map((text, index) => <Prose key={index} text={text} className={css.detailBody} t={t} />)}
        </details>
      )}
      <div className={shared.group}>
        <div className={shared.actions}>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-expanded={adjusting}
            aria-controls={adjusting ? adjustLabel : undefined}
            onClick={() => { setAdjusting(open => !open) }}
          >
            {t('offer.another')}
          </Button>
        </div>
        {adjusting && (
          <div className={shared.stackSm} id={adjustLabel}>
            <p className={shared.label}>{t('action.adjustHeading')}</p>
            <textarea
              className={`${shared.field} ${shared.fieldSm}`}
              value={reason}
              placeholder={t('action.adjustPlaceholder')}
              aria-label={t('action.adjustHeading')}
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
        {verifying === null
          ? (
            <StepFacts
              action={action}
              depth={depth}
              state={actionStatusLabel(t, action.status)}
              covered={covered}
              headingId={headingId}
              t={t}
            />
          )
          : (
            <div>
              <p className={shared.eyebrow}>
                <span>{t('action.step', { n: action.sequence })}</span>
                {depth !== null && <span>{t('action.branchTag')}</span>}
                <span>{actionStatusLabel(t, action.status)}</span>
              </p>
              <h1 className={shared.title} id={headingId}>{t('progress.verifyingHeading')}</h1>
              <p className={shared.body}>{item(action.title)}</p>
              <p className={shared.body}>{t('progress.verifyingBody', { n: verifying.pendingCriteria.length })}</p>
            </div>
          )}
        <div className={shared.actions}>
          <Button variant="primary" disabled={busy} onClick={onStart}>{t('progress.resume')}</Button>
          {depth !== null && <ReturnMainlineButton busy={busy} onConfirm={onReturnMainline} t={t} />}
        </div>
      </div>
    </section>
  )
}
