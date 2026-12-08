/**
 * The frame's right column as the learning product occupies it. It docks the learning status
 * column beside the conversation when the frame is wide enough to keep the conversation readable,
 * covers the conversation with the column when the learner opens it on a narrower frame, and
 * stays out of the frame while there is no goal to show. Each presentation is reported to the
 * frame in the same commit that renders it.
 */
import { useLayoutEffect } from 'react'
import type { ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the frame's `rightbar` slot, its owner share, and the panel-selection hook.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the `useSessions` root standard prop.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { LearningPanel } from './LearningPanel.tsx'
import type { LearningInjected } from './face.ts'
import { GOAL_PANEL, TODAY_PANEL } from './panels.ts'
import css from './Rightbar.module.css'

/** Full props of the right column's occupant. */
export type LearningRightbarProps = PropsRuntime<'rightbar'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

const HIDDEN = { shown: false, track: false, fullscreen: false } as const

/**
 * Narrowest frame, in px, in which the status column docks. The frame itself lets a 300px column
 * beside a 400px conversation from 768px, but a conversation that narrow wraps every other word;
 * below this width the column covers the conversation when the learner asks for it.
 */
export const DOCK_MIN_VIEWPORT = 1024

/**
 * Occupy the frame's right column.
 * @param props - the frame's geometry, the panel and session hooks, copy, and the injected learning face.
 * @returns the status column, or nothing while it has no place on screen.
 */
export function LearningRightbar({
  width, viewportWidth, canShow, usePanelInfo, useSessions, presentColumn, reportDockable, ...panel
}: LearningRightbarProps): ReactNode {
  const { useLearning, setOverlay } = panel
  const state = useLearning(view => view.snapshot?.state ?? 'connecting')
  const overlayOpen = useLearning(view => view.overlayOpen)
  const conversation = usePanelInfo(info => info.activePanelId === null)
  const onToday = usePanelInfo(info => info.activePanelId === TODAY_PANEL)
  const onGoal = usePanelInfo(info => info.activePanelId === GOAL_PANEL)
  const onScreenSession = useSessions(list =>
    Object.values(list.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id ?? null)
  // With no goal there is nothing to show, and the question on the Today page is the one thing on screen.
  const roomToDock = canShow && viewportWidth >= DOCK_MIN_VIEWPORT
  const docked = roomToDock && state !== 'onboarding' && state !== 'connecting'
  const overlay = !roomToDock && overlayOpen

  // The corner control offers the column only where it cannot dock, and an overlay left open
  // has no meaning once the frame grows enough to dock.
  useLayoutEffect(() => { reportDockable(roomToDock) }, [roomToDock, reportDockable])
  useLayoutEffect(() => {
    if (roomToDock) setOverlay(false)
  }, [roomToDock, setOverlay])
  useLayoutEffect(() => {
    if (!docked) return
    presentColumn({ shown: true, track: true, fullscreen: false })
    return () => { presentColumn(HIDDEN) }
  }, [docked, presentColumn])
  useLayoutEffect(() => {
    if (!overlay) return
    presentColumn({ shown: true, track: false, fullscreen: true })
    return () => { presentColumn(HIDDEN) }
  }, [overlay, presentColumn])

  if (!docked && !overlay) return null
  return (
    <div
      className={css.column}
      data-learning-column={overlay ? 'overlay' : 'docked'}
      style={docked ? { width } : undefined}
    >
      <LearningPanel
        {...panel}
        inConversation={conversation}
        onScreenSession={onScreenSession}
        onToday={onToday}
        onGoal={onGoal}
        overlay={overlay}
      />
    </div>
  )
}
