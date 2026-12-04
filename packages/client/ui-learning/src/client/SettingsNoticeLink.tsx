/**
 * An invisible occupant of the settings shell's notice seat: it hands the shell's way of opening
 * a settings section to the learning model, so the learning pages can send the learner to the
 * Models page. It draws nothing.
 */
import { useLayoutEffect } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the settings shell's `settings.notice` slot and its owner share.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the SlotRegistry service merge.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

/** Full props of the notice seat's occupant. */
export type SettingsNoticeLinkProps = PropsRuntime<'settings.notice'> & {
  /** Record how the settings shell opens a section.
   * @param open - the shell's open action.
   */
  reportOpenSettings: (open: (sectionId?: string) => void) => void
}

/**
 * Hand the settings shell's open action to the learning model.
 * @param props.openSettings - the action the settings shell supplies.
 * @param props.reportOpenSettings - where the learning model receives it.
 * @returns nothing.
 */
export function SettingsNoticeLink({ openSettings, reportOpenSettings }: SettingsNoticeLinkProps): null {
  useLayoutEffect(() => { reportOpenSettings(openSettings) }, [openSettings, reportOpenSettings])
  return null
}
