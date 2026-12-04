/**
 * The conversation header's control for the learning status column on a frame too narrow to
 * dock it: it opens the column over the conversation. Where the column docks, the control
 * renders nothing.
 */
import type { ReactNode } from 'react'
import { Button, IconPanelLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the conversation header's corner slot.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningInjected } from './face.ts'
import css from './StatusColumnToggle.module.css'

/** Full props of the corner control. */
export type StatusColumnToggleProps =
  PropsRuntime<'conversation.session.header.corner'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

/**
 * Render the control that opens the status column where it cannot dock.
 * @param props - the learning hook, copy, and the injected learning face.
 * @returns the control, or nothing while the column is docked or has nothing to show.
 */
export function StatusColumnToggle({ useLearning, setOverlay, t }: StatusColumnToggleProps): ReactNode {
  const dockable = useLearning(view => view.dockable)
  const state = useLearning(view => view.snapshot?.state ?? 'connecting')
  if (dockable || state === 'onboarding') return null
  return (
    <Tooltip label={t('panel.show')} side="bottom" delayMs={500}>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('panel.show')}
        data-learning-status-toggle
        onClick={() => { setOverlay(true) }}
      >
        {/* The left sidebar's collapse glyph mirrored: the same affordance, on the other edge. */}
        <IconPanelLeftOutlineRegular className={css.icon} />
      </Button>
    </Tooltip>
  )
}
