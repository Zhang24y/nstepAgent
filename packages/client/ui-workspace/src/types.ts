/** Workspace navigation configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Live Workspace navigation preferences; the browser receives every field through its synced Config. */
export interface WorkspaceNavigationConfig {
  /** Recently viewed Sessions needing no attention kept loaded besides the main-view Session. */
  recentViewLimit: Volatile<number>
  /**
   * Whether this deployment offers dsh's own session controls: restoring a Conversation when the page loads and the
   * session and Workspace keyboard commands. A product that replaces the session browser with navigation of its own
   * sets false; it is read once, when the browser plugin loads.
   */
  sessionControls: Volatile<boolean>
}
