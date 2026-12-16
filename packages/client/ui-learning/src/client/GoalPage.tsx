/**
 * The Goal page: the goal and the agent's understanding of it, the step in hand or the one that waits, where the
 * learner started, the path taken so far, the knowledge recorded, and every recorded change of the goal; then the
 * goals finished before it. The page is where the learner pauses, resumes, completes, or adjusts the goal, and
 * where a step is read in detail: the status column keeps to where the learner stands.
 */
import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Modal, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the frame's `main` keyed slot and the root standard props.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the SlotRegistry service merge the runtime share derives from.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the Session root standard-props merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningGoal, LearningGoalEventKind, LearningGoalHistory, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { LearningInjected } from './face.ts'
import {
  KnowledgeList, PathList, Prose, Skeleton, StreamStatus, branchDepthOf, coveredIndexes, formatDate, type LearningT,
} from './parts.tsx'
import { item, line } from './present.ts'
import { StepFacts } from './step.tsx'
import css from './GoalPage.module.css'
import shared from './shared.module.css'

/** Full props of the Goal page: the `main` runtime share, copy, and the injected learning face. */
export type GoalPageProps = PropsRuntime<'main', 'goal'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

const STATUS_KEY = {
  exploring: 'goal.status.exploring', active: 'goal.status.active', paused: 'goal.status.paused', completed: 'goal.status.completed',
  archived: 'goal.status.completed',
} as const satisfies Record<LearningGoal['status'], string>

const STATUS_TONE = {
  exploring: 'neutral', active: 'solid', paused: 'neutral', completed: 'solid', archived: 'neutral',
} as const satisfies Record<LearningGoal['status'], TagTone>

const EVENT_KEY = {
  create: 'event.create', revise: 'event.revise', pause: 'event.pause', resume: 'event.resume', complete: 'event.complete',
  archive: 'event.archive',
} as const satisfies Record<LearningGoalEventKind, string>

/**
 * Render the Goal page.
 * @param props - composed slot props: the learning hook, copy, and the injected callbacks.
 * @returns the page.
 */
export function GoalPage(props: GoalPageProps): ReactNode {
  const { useLearning, t, dismissNotice, reconnect, pastGoals: readPastGoals } = props
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const notice = useLearning(view => view.notice)
  const busy = useLearning(view => view.pending > 0)
  const noneId = useId()
  const pastId = useId()
  // The goals finished before the current one are read once the page follows the backend, and again whenever the
  // current one changes: a finished goal becomes history the moment the next one starts.
  const [pastGoals, setPastGoals] = useState<LearningGoalHistory[]>([])
  const goalOnPage = connection === 'live' ? snapshot?.goal?.id ?? null : undefined
  useEffect(() => {
    // Nothing is read of a backend the page does not follow.
    if (goalOnPage === undefined) return
    let live = true
    void readPastGoals().then((goals) => { if (live) setPastGoals(goals) })
    return () => { live = false }
  }, [goalOnPage, readPastGoals])
  return (
    <div className={css.page}>
      <div className={css.column}>
        <StreamStatus
          notice={notice}
          connection={connection}
          dismissNotice={dismissNotice}
          reconnect={reconnect}
          connecting={<Skeleton label={t('status.loading')} />}
          t={t}
        />
        {connection === 'live' && snapshot !== null && snapshot.goal === null && (
          <section className={shared.card} aria-labelledby={noneId}>
            <div className={shared.stack}>
              <div className={shared.stackSm}>
                <h1 className={shared.title} id={noneId}>{t('goal.heading')}</h1>
                <p className={shared.body}>{t('goal.none')}</p>
              </div>
              <div className={shared.actions}>
                <Button variant="primary" onClick={props.showToday}>{t('goal.create')}</Button>
              </div>
            </div>
          </section>
        )}
        {connection === 'live' && snapshot?.goal != null && (
          <GoalDetail {...props} goal={snapshot.goal} snapshot={snapshot} busy={busy} />
        )}
        {/* Under the goal's own cards, and under the card that says there is no goal, the goals finished before it. */}
        {connection === 'live' && pastGoals.length > 0 && <PastGoals goals={pastGoals} id={pastId} t={t} />}
      </div>
    </div>
  )
}

/**
 * The goals the learner finished before the current one, newest first: each by its name, when it was completed,
 * and how far it got. The list is read-only.
 * @param props.goals - the finished goals.
 * @param props.id - the id of the heading the list is named by.
 * @param props.t - the namespace translate seat.
 * @returns the card.
 */
function PastGoals({ goals, id, t }: { goals: LearningGoalHistory[]; id: string; t: LearningT }): ReactNode {
  return (
    <section className={shared.card} aria-labelledby={id}>
      <div className={shared.stackSm}>
        <h2 className={shared.label} id={id}>{t('goal.pastHeading')}</h2>
        <ul className={shared.list}>
          {goals.map(({ goal, path, knowledge, completedAt }) => (
            <li key={goal.id} className={css.event}>
              <span className={css.eventKind}>{item(goal.title)}</span>
              <span className={css.eventMeta}>{t('goal.completedOn', { date: formatDate(completedAt) })}</span>
              <span className={css.eventMeta}>
                {t('done.stats', { steps: path.filter(step => step.status === 'completed').length, items: knowledge.length })}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

/**
 * Every card of one goal.
 * @param props.goal - the goal the page shows; the page mounts these cards only for a goal that exists.
 * @param props.snapshot - the learning state around it.
 * @param props.busy - whether a request is in flight.
 * @param props - the page's copy and the injected callbacks.
 * @returns the cards.
 */
function GoalDetail(
  { goal, snapshot, busy, t, ...actions }: { goal: LearningGoal; snapshot: LearningSnapshot; busy: boolean } & GoalPageProps,
): ReactNode {
  const titleId = useId()
  const profileId = useId()
  const pathId = useId()
  const knowledgeId = useId()
  const historyId = useId()
  const stepId = useId()
  const [completing, setCompleting] = useState(false)
  const dialogue = snapshot.goalDialogue
  const finished = goal.status === 'completed' || goal.status === 'archived'
  // The step to read in detail: the one in hand, or the one that waits to be started.
  const step = snapshot.currentAction ?? snapshot.recommendedAction
  const branch = snapshot.branchStack.at(-1) ?? null
  return (
    <>
      <section className={shared.card} aria-labelledby={titleId}>
        <div className={shared.stack}>
          <div className={shared.stackSm}>
            <p className={css.eyebrow}>
              <Tag tone={STATUS_TONE[goal.status]}>{t(STATUS_KEY[goal.status])}</Tag>
              {/* A version is one of several: the first is the goal itself. */}
              {goal.version > 1 && <span>{t('goal.version', { n: goal.version })}</span>}
              <span>{t('goal.since', { date: formatDate(goal.createdAt) })}</span>
            </p>
            <h1 className={css.title} id={titleId}>{item(goal.title)}</h1>
            <dl className={shared.facts}>
              {goal.aiUnderstanding.trim() !== '' && (
                <div className={shared.factGroup}>
                  <dt>{t('goal.understanding')}</dt>
                  <dd><Prose text={goal.aiUnderstanding} className={css.fact} t={t} /></dd>
                </div>
              )}
              {/* The description is the agent's brief for the stages that follow; the page shows what the learner confirmed. */}
            </dl>
          </div>
          <div className={css.actions}>
            {finished && (
              <Button variant="primary" disabled={busy} onClick={actions.showToday}>{t('done.new')}</Button>
            )}
            {!finished && dialogue !== null && (
              <Button variant="primary" disabled={busy} onClick={() => { actions.openSession(dialogue.sessionId) }}>
                {t('explore.resume')}
              </Button>
            )}
            {!finished && dialogue === null && goal.version > 0 && (
              <Button variant="outline" disabled={busy} onClick={() => { void actions.say(t('goal.revisePrompt')) }}>
                {t('goal.revise')}
              </Button>
            )}
            {goal.status === 'active' && (
              <Button variant="outline" disabled={busy} onClick={() => { void actions.pauseGoal() }}>{t('goal.pause')}</Button>
            )}
            {goal.status === 'paused' && (
              <Button variant="primary" disabled={busy} onClick={() => { void actions.resumeGoal() }}>{t('goal.resume')}</Button>
            )}
            {!finished && (
              <Button variant="outline" disabled={busy} onClick={() => { setCompleting(true) }}>{t('goal.complete')}</Button>
            )}
          </div>
          {finished && <p className={shared.muted}>{t('goal.completedNote')}</p>}
        </div>
      </section>

      {!finished && step !== null && (
        <section className={shared.card} aria-labelledby={stepId}>
          <div className={shared.stackSm}>
            <h2 className={shared.label} id={stepId}>{t('goal.stepHeading')}</h2>
            <StepFacts
              action={step}
              depth={branchDepthOf(snapshot, step)}
              covered={coveredIndexes(snapshot.evidence)}
              heading="h3"
              t={t}
            />
            {/* The branch the step lies in: what is missing, and what ends the detour. */}
            {branch !== null && (
              <div className={shared.group}>
                <p className={shared.label}>{t('panel.branchTag')}</p>
                <p className={shared.body}>{t('panel.branchGap', { gap: line(branch.knowledgeGap) })}</p>
                <p className={shared.muted}>{t('panel.branchExit', { condition: line(branch.exitCondition) })}</p>
              </div>
            )}
          </div>
        </section>
      )}

      <section className={shared.card} aria-labelledby={profileId}>
        <div className={shared.stackSm}>
          <h2 className={shared.label} id={profileId}>{t('goal.profileHeading')}</h2>
          {snapshot.profile === null ? (
            <p className={shared.muted}>{t('goal.profileEmpty')}</p>
          ) : (
            <dl className={shared.facts}>
              {snapshot.profile.baseline.trim() !== '' && (
                <div className={shared.factGroup}>
                  <dt>{t('goal.profile.baseline')}</dt>
                  <dd><Prose text={snapshot.profile.baseline} className={css.fact} t={t} /></dd>
                </div>
              )}
              {/* The same order as the understanding the learner confirmed: starting point, time, what they want. */}
              {snapshot.profile.timeConstraint.trim() !== '' && (
                <div className={shared.factGroup}>
                  <dt>{t('goal.profile.time')}</dt>
                  <dd><Prose text={snapshot.profile.timeConstraint} className={css.fact} t={t} /></dd>
                </div>
              )}
              {snapshot.profile.expectations.trim() !== '' && (
                <div className={shared.factGroup}>
                  <dt>{t('goal.profile.expectations')}</dt>
                  <dd><Prose text={snapshot.profile.expectations} className={css.fact} t={t} /></dd>
                </div>
              )}
            </dl>
          )}
        </div>
      </section>

      <section className={shared.card} aria-labelledby={pathId}>
        <div className={shared.stackSm}>
          <h2 className={shared.label} id={pathId}>{t('goal.pathHeading')}</h2>
          <PathList items={snapshot.path} emptyLabel={t('panel.pathEmpty')} t={t} />
        </div>
      </section>

      <section className={shared.card} aria-labelledby={knowledgeId}>
        <div className={shared.stackSm}>
          <h2 className={shared.label} id={knowledgeId}>{t('goal.masteryHeading')}</h2>
          <KnowledgeList items={snapshot.knowledge} emptyLabel={t('goal.masteryEmpty')} describe t={t} />
        </div>
      </section>

      <section className={shared.card} aria-labelledby={historyId}>
        <div className={shared.stackSm}>
          <h2 className={shared.label} id={historyId}>{t('goal.historyHeading')}</h2>
          {snapshot.goalEvents.length === 0 ? (
            <p className={shared.muted}>{t('goal.history.empty')}</p>
          ) : (
            <ul className={shared.list}>
              {snapshot.goalEvents.map(event => (
                <li key={event.id} className={css.event}>
                  <span className={css.eventKind}>{t(EVENT_KEY[event.kind])}</span>
                  {event.toVersion !== event.fromVersion && (
                    <span className={css.eventMeta}>
                      {t('event.version', { from: event.fromVersion, to: event.toVersion })}
                    </span>
                  )}
                  <span className={css.eventMeta}>{formatDate(event.confirmedAt ?? event.createdAt, true)}</span>
                  {event.status === 'proposed' && <Tag tone="solid">{t('event.proposed')}</Tag>}
                  {event.status === 'rejected' && <Tag tone="neutral">{t('event.rejected')}</Tag>}
                  {event.changeReason.trim() !== '' && <Prose text={event.changeReason} className={css.eventReason} t={t} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <Modal
        open={completing}
        title={t('goal.completeConfirmTitle')}
        tone="warning"
        closeLabel={t('dialog.close')}
        onClose={() => { setCompleting(false) }}
        footer={(
          <>
            <Button variant="outline" onClick={() => { setCompleting(false) }}>{t('dialog.cancel')}</Button>
            <Button variant="primary" disabled={busy} onClick={() => { setCompleting(false); void actions.completeGoal() }}>
              {t('goal.completeConfirm')}
            </Button>
          </>
        )}
      >
        <p className={shared.body}>{t('goal.completeConfirmBody')}</p>
      </Modal>
    </>
  )
}
