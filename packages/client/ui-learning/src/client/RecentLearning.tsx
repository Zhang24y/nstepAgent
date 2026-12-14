/**
 * The sidebar's learning region: the goal the learner is on, with the step in hand and how far along it
 * is where nothing else on screen says it, then one row per learning conversation, newest first, opening
 * that conversation. The collapsed rail keeps the first few conversations as icons. It replaces the coding
 * product's session browser: every conversation the product has belongs to a learning step.
 */
import type { CSSProperties, ReactNode } from 'react'
import clsx from 'clsx'
import { Button, IconClockOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar shell's `sidebar.workspaces` slot, its owner share, and its scroller hook.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the `useSessions` root standard prop.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningAction, LearningGoal, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LearningInjected } from './face.ts'
import { actionStatusLabel, actionTypeLabel, coveredIndexes } from './parts.tsx'
import { item, when } from './present.ts'
import css from './RecentLearning.module.css'

/** How many conversations the collapsed rail keeps. */
const RAIL_ROWS = 4

/** Whether a step opened a conversation that can be returned to. */
function hasConversation(action: LearningAction): action is LearningAction & { sessionId: SessionId } {
  return action.sessionId !== null
}

/** Full props of the recent-learning region: the shell's scroller hook arrives with the runtime share. */
export type RecentLearningProps = PropsRuntime<'sidebar.workspaces'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

/** Full props of the goal the learner is on. */
type CurrentProps = {
  goal: LearningGoal
  snapshot: LearningSnapshot
  /** Whether the step in hand, and how far along it is, are on show elsewhere on screen. */
  stepOnShow: boolean
  showGoal: () => void
  t: RecentLearningProps['t']
}

/**
 * The goal the learner is on: its name, and where it stands in one line. How far the step in hand is along its
 * standards is said here only where nothing else on screen says it: beside the step's conversation the status
 * column has it, and on a page the main column has it.
 * @param props - the learning state, whether the step is on show elsewhere, the way to the goal's page, and copy.
 * @returns the goal as a small card.
 */
function Current({ goal, snapshot, stepOnShow, showGoal, t }: CurrentProps): ReactNode {
  const current = snapshot.currentAction
  const covered = coveredIndexes(snapshot.evidence)
  const total = current?.successCriteria.length ?? 0
  const done = current === null ? 0 : current.successCriteria.filter((_criterion, index) => covered.has(index)).length
  // Nothing is left to say of the step in hand once it is on show elsewhere.
  const stepOnHand = current !== null && !stepOnShow
  const body = goal.status === 'completed'
    ? t('goal.status.completed')
    : goal.status === 'exploring'
      ? t('sidebar.exploring')
      : current === null
        // A step that waits to be started is named as the next one; it is offered where it can be started.
        ? snapshot.recommendedAction !== null
          ? t('sidebar.next')
          : t('panel.stepsDone', { n: snapshot.path.filter(step => step.status === 'completed').length })
        : stepOnHand ? `${t('sidebar.step', { n: current.sequence })} · ${actionTypeLabel(t, current.actionType)}` : null
  return (
    <div className={css.current}>
      <p className={css.currentLabel}>{t(goal.status === 'exploring' ? 'sidebar.settling' : 'sidebar.current')}</p>
      <button type="button" className={css.currentTitle} onClick={showGoal} title={t('done.viewGoal')}>
        {item(goal.title)}
      </button>
      {(body !== null || goal.status === 'paused') && (
        <p className={css.currentBody}>
          {body}
          {goal.status === 'paused' && <span>{t('goal.status.paused')}</span>}
        </p>
      )}
      {/* How far the step in hand is along its standards; not while it is on show elsewhere, nor with no evidence yet. */}
      {stepOnHand && (
        <>
          <div
            className={css.currentBar}
            data-empty={done === 0 ? '' : undefined}
            aria-hidden="true"
            style={{ '--step-progress': `${total === 0 ? 0 : Math.round((done / total) * 100)}%` } as CSSProperties}
          >
            <span />
          </div>
          {total > 0 && <p className={css.currentNote}>{t('step.covered', { done, total })}</p>}
        </>
      )}
    </div>
  )
}

/** No goal yet: one quiet card that says how to start. */
function NoGoal({ showToday, t }: { showToday: () => void; t: RecentLearningProps['t'] }): ReactNode {
  return (
    <div className={css.current} data-static="">
      <p className={css.currentTitle}>{t('sidebar.noGoal')}</p>
      <p className={css.currentBody}>{t('sidebar.noGoalBody')}</p>
      <div>
        <Button variant="outline" size="sm" onClick={showToday}>{t('sidebar.noGoalAction')}</Button>
      </div>
    </div>
  )
}

/** The goal being settled in a dialogue that has proposed none yet: the card says so and opens nothing. */
function Settling({ t }: { t: RecentLearningProps['t'] }): ReactNode {
  return (
    <div className={css.current} data-static="">
      <p className={css.currentLabel}>{t('sidebar.settling')}</p>
      <p className={css.currentBody}>{t('sidebar.exploring')}</p>
    </div>
  )
}

/**
 * Render the recent-learning region.
 * @param props - the sidebar's column state, the scroller hook, the learning hook, copy, and the injected callbacks.
 * @returns the region.
 */
export function RecentLearning({
  wide, useSectionScroller, useLearning, useSessions, showToday, showGoal, openSession, t,
}: RecentLearningProps): ReactNode {
  const scroller = useSectionScroller()
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const onConversation = useLearning(view => view.onConversation)
  const dockable = useLearning(view => view.dockable)
  const onScreen = useSessions(list =>
    Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id ?? null)
  const rows = snapshot?.recentActions.filter(hasConversation) ?? []
  // A conversation is the one on screen only while it fills the main column: a page can cover it without closing it.
  const shown = onConversation ? onScreen : null
  // Where the status column has room to dock it shows the step in hand and how far along it is, except beside the
  // conversation of another step, where it shows that step. There, and on a frame too narrow to dock, this card is
  // the one place that says it.
  const onAnotherStep = rows.some(action => action.sessionId === shown && action.id !== snapshot?.currentAction?.id)
  const stepOnShow = dockable && (shown === null || !onAnotherStep)
  return (
    <section
      ref={scroller.bindScrollerRef}
      className={clsx(css.root, !wide && css.rail)}
      aria-label={t('recent.title')}
      data-learning-recent
    >
      {wide && connection === 'live' && snapshot !== null && (snapshot.goal !== null
        ? <Current goal={snapshot.goal} snapshot={snapshot} stepOnShow={stepOnShow} showGoal={showGoal} t={t} />
        : snapshot.goalDialogue === null ? <NoGoal showToday={showToday} t={t} /> : <Settling t={t} />)}
      {/* No conversation to return to, no list: the column keeps quiet rather than say it is empty. */}
      {wide && rows.length > 0 && <h2 className={css.heading}>{t('recent.title')}</h2>}
      {connection === 'connecting' && (
        <div className={css.skeleton} role="status" aria-label={t('status.loading')} />
      )}
      {wide && rows.length > 0 && (
        <ul className={css.list}>
          {rows.map(action => (
            <li key={action.id}>
              <button
                type="button"
                className={css.row}
                data-state={action.status}
                aria-current={shown !== null && shown === action.sessionId ? 'true' : undefined}
                title={item(action.title)}
                onClick={() => { openSession(action.sessionId) }}
              >
                <span className={css.rowTitle}>{item(action.title)}</span>
                <span className={css.rowMeta}>
                  <span className={css.rowState}>{actionStatusLabel(t, action.status)}</span>
                  <span className={css.rowTime}>{when(action.completedAt ?? action.startedAt ?? action.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!wide && (
        <ul className={css.list}>
          {rows.slice(0, RAIL_ROWS).map(action => (
            <li key={action.id}>
              <Tooltip label={item(action.title)} side="right" delayMs={500}>
                <button
                  type="button"
                  className={css.railIcon}
                  aria-label={t('recent.open', { title: item(action.title) })}
                  aria-current={shown !== null && shown === action.sessionId ? 'true' : undefined}
                  onClick={() => { openSession(action.sessionId) }}
                >
                  <IconClockOutlineRegular />
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
