/**
 * The sidebar's recent-learning region: one row per learning conversation, newest first, opening
 * that conversation. Expanded it lists titles with how each step stands; the collapsed rail keeps
 * the first few as icons. It replaces the coding product's session browser: every conversation
 * the product has belongs to a learning step.
 */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconClockOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar shell's `sidebar.workspaces` slot, its owner share, and its scroller hook.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the `useSessions` root standard prop.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningAction } from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LearningInjected } from './face.ts'
import { actionStatusLabel } from './parts.tsx'
import css from './RecentLearning.module.css'

/** How many conversations the collapsed rail keeps. */
const RAIL_ROWS = 4

/** Whether a step opened a conversation that can be returned to. */
function hasConversation(action: LearningAction): action is LearningAction & { sessionId: SessionId } {
  return action.sessionId !== null
}

/** Full props of the recent-learning region: the shell's scroller hook arrives with the runtime share. */
export type RecentLearningProps = PropsRuntime<'sidebar.workspaces'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

/**
 * Render the recent-learning region.
 * @param props - the sidebar's column state, the scroller hook, the learning hook, copy, and the injected callbacks.
 * @returns the region.
 */
export function RecentLearning({
  wide, useSectionScroller, useLearning, useSessions, openSession, t,
}: RecentLearningProps): ReactNode {
  const scroller = useSectionScroller()
  const snapshot = useLearning(view => view.snapshot)
  const connection = useLearning(view => view.connection)
  const onScreen = useSessions(list =>
    Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id ?? null)
  const rows = snapshot?.recentActions.filter(hasConversation) ?? []
  return (
    <section
      ref={scroller.bindScrollerRef}
      className={clsx(css.root, !wide && css.rail)}
      aria-label={t('recent.title')}
      data-learning-recent
    >
      {wide && <h2 className={css.heading}>{t('recent.title')}</h2>}
      {connection === 'connecting' && (
        <div className={css.skeleton} role="status" aria-label={t('status.loading')} />
      )}
      {connection !== 'connecting' && rows.length === 0 && wide && <p className={css.empty}>{t('recent.empty')}</p>}
      {wide && rows.length > 0 && (
        <ul className={css.list}>
          {rows.map(action => (
            <li key={action.id}>
              <button
                type="button"
                className={css.row}
                aria-current={onScreen !== null && onScreen === action.sessionId ? 'true' : undefined}
                onClick={() => { openSession(action.sessionId) }}
              >
                <span className={css.rowTitle}>{action.title}</span>
                <span className={css.rowState}>{actionStatusLabel(t, action.status)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!wide && (
        <ul className={css.list}>
          {rows.slice(0, RAIL_ROWS).map(action => (
            <li key={action.id}>
              <Tooltip label={action.title} side="right" delayMs={500}>
                <button
                  type="button"
                  className={css.railIcon}
                  aria-label={t('recent.open', { title: action.title })}
                  aria-current={onScreen !== null && onScreen === action.sessionId ? 'true' : undefined}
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
