/**
 * Host loader entry for the browser-only sidebar plugin. Its Host behavior is
 * the plugin's configuration: volatile fields are the live values the browser
 * receives through its synced Config.
 */
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

/** Sidebar configuration shared by the Host and Client faces. */
export interface Config {
  /**
   * Whether the sidebar offers New Session: its own row, the brand button's shortcut, and the
   * window-chrome control. A product whose conversations start from its own pages sets false.
   */
  newSession: Volatile<boolean>
  /**
   * Whether a sidebar the frame has collapsed into nothing leaves the page: the macOS desktop shell keeps
   * no rail, so the shell then renders no toggle of its own and its hidden content leaves the tab order —
   * the window-chrome opener is the one control. Off keeps the rail controls mounted, as on Web.
   */
  hiddenCollapsed: Volatile<boolean>
}

/** Sidebar configuration projected to the browser. */
export const Config = z.object({
  newSession: z.boolean().default(true).volatile(),
  hiddenCollapsed: z.boolean().default(false).volatile(),
})

/** Register the browser plugin without further Host behavior. */
export function apply(): void {}
