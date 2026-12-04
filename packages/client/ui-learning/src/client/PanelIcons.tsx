/** The learning panels' glyphs in the sidebar's navigation rows. */
import { IconGoalOutlineRegular, IconPlayOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar shell's `sidebar.panellist` slot declaration.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/** A step to take now: the Today page. */
export function TodayIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconPlayOutlineRegular size={size} />
}

/** Where the learner is heading: the Goal page. */
export function GoalIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconGoalOutlineRegular size={size} />
}
