/**
 * The learning status column's content: where the learner stands, in three short parts, a line each — the goal,
 * the steps walked, and how well the knowledge is mastered. It reads the learning state through the `useLearning`
 * hook. Nothing is decided in the column: the next step is chosen and a step is completed at the end of its
 * conversation, and a decision, a way back to the mainline, and a retry are on the Today page. What a step is in
 * detail is on the Goal page, which the goal's line opens; a step that kept its conversation opens it from the path.
 */
import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button, IconCloseOutlineRegular, useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningGoal, LearningKnowledgeItem, LearningSnapshot } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LearningInjected } from './face.tsx'
import { KnowledgeList, PathList, StreamStatus, type LearningT } from './parts.tsx'
import { item } from './present.ts'
import css from './LearningPanel.module.css'

/** What the content changes: every write except the two that only the column's occupant makes. */
export type PanelInjected = Omit<LearningInjected, 'presentColumn' | 'reportDockable'>

/** Full props of the status column's content. */
export type LearningPanelProps = PropsLocale<'learning'> & InjectFace<PanelInjected> & {
  /**
   * Whether a conversation fills the main column: the column then says a request that failed, as the end of the
   * conversation is where the action was taken.
   */
  inConversation: boolean
  /** Whether the Goal page fills the main column; it lists the path and the knowledge itself. */
  onGoal?: boolean | undefined
  /** Whether the column covers the conversation instead of sitting beside it. */
  overlay: boolean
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
  return knowledge.filter(entry => entry.mastery !== 'unknown')
}

/**
 * Render the learning status column's content.
 * @param props - the learning hook, copy, the injected callbacks, and which surface the column sits beside.
 * @returns the column's content.
 */
export function LearningPanel({
  useLearning, t, inConversation, onGoal = false, overlay, setOverlay, dismissNotice, reconnect, showGoal, openSession,
}: LearningPanelProps): ReactNode {
  const headingId = useId()
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const notice = useLearning(view => (inConversation ? view.notice : null))
  // Over the conversation the column is the top layer: Escape closes it, and the focus returns to the control
  // that opened it.
  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, overlay, () => { setOverlay(false) })
  return (
    <div
      ref={panel}
      className={css.panel}
      role={overlay ? 'dialog' : undefined}
      aria-modal={overlay ? true : undefined}
      aria-labelledby={overlay ? headingId : undefined}
    >
      <header className={css.header}>
        <h2 className={css.heading} id={headingId}>{t('panel.heading')}</h2>
        {overlay && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('panel.close')}
            icon={<IconCloseOutlineRegular />}
            onClick={() => { setOverlay(false) }}
          />
        )}
      </header>
      <div className={css.scroll}>
        <div className={css.notices}>
          <StreamStatus
            notice={notice}
            connection={connection}
            dismissNotice={dismissNotice}
            reconnect={reconnect}
            connecting={<p className={css.text} role="status">{t('status.loading')}</p>}
            t={t}
          />
        </div>
        {connection === 'live' && snapshot !== null && snapshot.goal !== null && (
          <Body snapshot={snapshot} goal={snapshot.goal} onGoal={onGoal} showGoal={showGoal} openSession={openSession} t={t} />
        )}
      </div>
    </div>
  )
}

/**
 * The three parts of the column for one learning state.
 * @param props.snapshot - the learning state.
 * @param props.goal - the goal the steps work towards.
 * @param props.onGoal - whether the Goal page fills the main column, and lists the path and the knowledge itself.
 * @param props.showGoal - the way to the goal's page.
 * @param props.openSession - the way into a step's conversation.
 * @param props.t - the namespace translate seat.
 * @returns the goal's line, the path, and the knowledge.
 */
function Body({
  snapshot, goal, onGoal, showGoal, openSession, t,
}: {
  snapshot: LearningSnapshot
  goal: LearningGoal
  onGoal: boolean
  showGoal: () => void
  openSession: (sessionId: SessionId) => void
  t: LearningT
}): ReactNode {
  // A step that waits to be started has not been walked yet.
  const walked = snapshot.path.filter(step => step.status !== 'recommended')
  const knowledge = shownKnowledge(snapshot.knowledge)
  return (
    <div className={css.body}>
      <GoalLine goal={goal} snapshot={snapshot} showGoal={showGoal} t={t} />
      {!onGoal && walked.length > 0 && (
        <section className={css.group} aria-label={t('panel.path')}>
          <p className={css.label}>{t('panel.path')}</p>
          {/* A step that kept its conversation opens it; one that never opened one, or whose conversation was deleted, only reads. */}
          <PathList items={walked} limit={8} onOpen={openSession} t={t} />
        </section>
      )}
      {!onGoal && knowledge.length > 0 && (
        <section className={css.group} aria-label={t('panel.mastery')}>
          <p className={css.label}>{t('panel.mastery')}</p>
          <KnowledgeList items={knowledge} limit={KNOWLEDGE_SHOWN} t={t} />
          {knowledge.length > KNOWLEDGE_SHOWN && (
            <p className={css.muted}>{t('panel.masteryMore', { n: knowledge.length - KNOWLEDGE_SHOWN })}</p>
          )}
        </section>
      )}
    </div>
  )
}

/**
 * The goal the steps work towards, in one line, with the way to its page.
 * @param props.goal - the goal.
 * @param props.snapshot - the learning state, for how many steps are done.
 * @param props.showGoal - the way to the goal's page.
 * @param props.t - the namespace translate seat.
 * @returns the goal as one line that opens its page.
 */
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
