/**
 * The sidebar's learning region: the goal the learner is on, with the step in hand and how far along it
 * is where nothing else on screen says it, then one row per learning conversation, newest first, opening
 * that conversation. Under 「管理」 the rows are picked instead of opened, and the conversations picked are
 * deleted together. The collapsed rail keeps the first few conversations as icons. It replaces the coding
 * product's session browser: every conversation the product has belongs to a learning step.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import clsx from 'clsx'
import { Button, Checkbox, IconClockOutlineRegular, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar shell's `sidebar.workspaces` slot, its owner share, and its scroller hook.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the `useSessions` root standard prop.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ActionId, LearningAction, LearningGoal, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LearningInjected } from './face.ts'
import { actionStatusLabel, actionTypeLabel, branchDepthOf, coveredIndexes, type LearningT } from './parts.tsx'
import type { DeletionRefusal } from './model.ts'
import { item, when } from './present.ts'
import shared from './shared.module.css'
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
  /** Whether the learner is beside a conversation, away from the Today page. */
  away: boolean
  showGoal: () => void
  showToday: () => void
  t: RecentLearningProps['t']
}

/**
 * The goal the learner is on: its name, and where it stands in one line. How far the step in hand is along its
 * standards is said here only where nothing else on screen says it: beside a conversation this card is the one
 * place, and on a page the main column has it. Beside a conversation the card also says when a decision waits on
 * the Today page, and is the way there: the conversation itself says nothing of it.
 * @param props - the learning state, whether the step is on show elsewhere, whether the learner is away from the
 *   Today page, the ways to the goal's page and to the Today page, and copy.
 * @returns the goal as a small card.
 */
function Current({ goal, snapshot, stepOnShow, away, showGoal, showToday, t }: CurrentProps): ReactNode {
  const current = snapshot.currentAction
  const covered = coveredIndexes(snapshot.evidence)
  const total = current?.successCriteria.length ?? 0
  const done = current === null ? 0 : current.successCriteria.filter((_criterion, index) => covered.has(index)).length
  // Nothing is left to say of the step in hand once it is on show elsewhere.
  const stepOnHand = current !== null && !stepOnShow
  // A step on a branch says so: the path in the status column names a branch only where it begins.
  // A reported gap and a suggested pause are answered on the Today page alone.
  const waiting = snapshot.gapFlags.some(flag => flag.status === 'open') || snapshot.pauseProposal
  const onBranch = current === null ? false : branchDepthOf(snapshot, current) !== null
  const body = goal.status === 'completed'
    ? t('goal.status.completed')
    : goal.status === 'exploring'
      ? t('sidebar.exploring')
      : current === null
        // A step that waits to be started is named as the next one; it is offered where it can be started.
        ? snapshot.recommendedAction !== null
          ? t('sidebar.next')
          : t('panel.stepsDone', { n: snapshot.path.filter(step => step.status === 'completed').length })
        : stepOnHand
          ? `${t('sidebar.step', { n: current.sequence })} · ${actionTypeLabel(t, current.actionType)}${onBranch ? ` · ${t('panel.branchTag')}` : ''}`
          : null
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
      {away && waiting && (
        <button type="button" className={css.currentWaiting} onClick={showToday} data-waiting-today="">{t('sidebar.waitingToday')}</button>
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
/**
 * Why the conversations were not deleted, in the words of the page: the code of the Host's refusal says which, and
 * its own message is kept for a refusal the page has no words for.
 * @param refusal - what the Host answered.
 * @param t - the namespace translate seat.
 * @returns the reason.
 */
function refusalText(refusal: DeletionRefusal, t: LearningT): string {
  if (refusal.code === 'learning/not-archived') return t('recent.deleteKept', { kept: refusal.kept })
  if (refusal.code === 'learning/conversation-in-hand') return t('recent.deleteInHand')
  if (refusal.code === 'learning/no-action') return t('recent.deleteGone')
  return t('recent.deleteFailed', { message: refusal.message })
}

export function RecentLearning({
  wide, useSectionScroller, useLearning, useSessions, showToday, showGoal, openSession, deleteConversations, t,
}: RecentLearningProps): ReactNode {
  const scroller = useSectionScroller()
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const pending = useLearning(view => view.pending)
  const [managing, setManaging] = useState(false)
  const [picked, setPicked] = useState<readonly ActionId[]>([])
  const [confirming, setConfirming] = useState(false)
  const [refusal, setRefusal] = useState<DeletionRefusal | null>(null)
  /** How many conversations the last deletion removed, said once to a reader of the list. */
  const [deleted, setDeleted] = useState<number | null>(null)
  const region = useRef<HTMLElement | null>(null)
  const manageButton = useRef<HTMLButtonElement | null>(null)
  const wasManaging = useRef(false)
  const onConversation = useLearning(view => view.onConversation)
  const onScreen = useSessions(list =>
    Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id ?? null)
  const rows = snapshot?.recentActions.filter(hasConversation) ?? []
  // A conversation is the one on screen only while it fills the main column: a page can cover it without closing it.
  const shown = onConversation ? onScreen : null
  // Beside a conversation nothing else on screen says the step in hand and how far along it is: the status column keeps
  // to the goal, the path, and the knowledge. On a page the main column says it.
  const stepOnShow = !onConversation
  const busy = pending > 0
  // Said once a deletion is done, to a reader of the list: the rows are gone, and nothing else on the page changes.
  const said = deleted === null ? null : t('recent.deleted', { n: deleted })
  // Only a conversation still listed is deleted: one that left the list since it was picked is left out.
  const chosen = rows.filter(action => picked.includes(action.id))
  const leave = useCallback((): void => {
    setManaging(false)
    setPicked([])
    setConfirming(false)
    setRefusal(null)
  }, [])
  // Once managing ends the focus goes back to where managing began; with nothing left to manage, to the list itself.
  useEffect(() => {
    if (wasManaging.current && !managing) (rows.length > 0 ? manageButton.current : region.current)?.focus()
    wasManaging.current = managing
  }, [managing, rows.length])
  // Nothing is left to manage once the last conversation is gone, wherever it went.
  useEffect(() => {
    if (managing && rows.length === 0) leave()
  }, [managing, rows.length, leave])
  // While the request is out the confirmation stays: a refusal is said in it.
  const closeConfirmation = (): void => {
    if (!busy) setConfirming(false)
  }
  const remove = async (): Promise<void> => {
    // When the request is refused the confirmation stays too: the reason is said in it, and the learner decides again.
    // A conversation that was on screen is not listed once it is deleted: the learner is taken to the Today page.
    const onShow = chosen.some(action => action.sessionId === shown)
    const count = chosen.length
    const why = await deleteConversations(chosen.map(action => action.id), chosen.flatMap(action => action.sessionId))
    if (why !== null) {
      setRefusal(why)
      return
    }
    setDeleted(count)
    if (onShow) showToday()
    leave()
  }
  return (
    <section
      ref={(element) => {
        region.current = element
        scroller.bindScrollerRef(element)
      }}
      className={clsx(css.root, !wide && css.rail)}
      aria-label={t('recent.title')}
      tabIndex={-1}
      data-learning-recent
    >
      {wide && connection === 'live' && snapshot !== null && (snapshot.goal !== null
        ? <Current goal={snapshot.goal} snapshot={snapshot} stepOnShow={stepOnShow} away={onConversation} showGoal={showGoal}
          showToday={showToday} t={t} />
        : snapshot.goalDialogue === null ? <NoGoal showToday={showToday} t={t} /> : <Settling t={t} />)}
      {/* No conversation to return to, no list: the column keeps quiet rather than say it is empty. */}
      {wide && rows.length > 0 && (
        <div className={css.headingRow}>
          <h2 className={css.heading}>{t('recent.title')}</h2>
          {!managing && (
            <Button ref={manageButton} variant="ghost" size="sm" onClick={() => { setManaging(true) }}>{t('recent.manage')}</Button>
          )}
        </div>
      )}
      {connection === 'connecting' && (
        <div className={css.skeleton} role="status" aria-label={t('status.loading')} />
      )}
      {/* Present from the moment managing begins, so that what it ends by doing is said as it happens. */}
      {wide && (managing || said !== null) && <p role="status" className={shared.srOnly}>{said}</p>}
      {wide && managing && (
        <>
          <ul className={css.list}>
            {rows.map(action => (
              <li key={action.id} className={css.pick} data-state={action.status}>
                <Checkbox
                  checked={picked.includes(action.id)}
                  onChange={(next) => {
                    setPicked(previous => next ? [...previous, action.id] : previous.filter(id => id !== action.id))
                  }}
                  label={item(action.title)}
                  disabled={busy}
                />
                <span className={css.rowMeta}>
                  <span className={css.rowState}>{actionStatusLabel(t, action.status)}</span>
                  <span className={css.rowTime}>{when(action.completedAt ?? action.startedAt ?? action.createdAt)}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className={css.manageBar}>
            <Button variant="outline" size="sm" disabled={busy} onClick={leave}>{t('dialog.cancel')}</Button>
            <Button variant="primary" size="sm" disabled={busy || chosen.length === 0} onClick={() => { setRefusal(null); setConfirming(true) }}>
              {t('recent.deleteSelected')}
            </Button>
          </div>
        </>
      )}
      <Modal
        open={confirming}
        title={t('recent.deleteConfirmTitle')}
        tone="warning"
        closeLabel={t('dialog.close')}
        onClose={closeConfirmation}
        footer={(
          <>
            <Button variant="outline" disabled={busy} onClick={closeConfirmation}>{t('dialog.cancel')}</Button>
            <Button variant="primary" disabled={busy} onClick={() => { void remove() }}>{t('recent.deleteConfirm')}</Button>
          </>
        )}
      >
        <p className={css.confirmBody}>{t('recent.deleteConfirmBody')}</p>
        {refusal !== null && <p className={css.refusal} role="alert">{refusalText(refusal, t)}</p>}
      </Modal>
      {wide && !managing && rows.length > 0 && (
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
