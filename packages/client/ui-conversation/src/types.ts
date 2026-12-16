/** Conversation plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'
import type { BusyEnterBehavior } from './submission-settings.ts'

/** Live preferences; the browser receives every field through its synced Config. */
export interface ConversationConfig {
  /** Enter key behavior while a turn is running. */
  busyEnter: Volatile<BusyEnterBehavior>
  /** Maximum generic-file uploads allowed to run concurrently in browser Workers. */
  maxConcurrentFileUploads: Volatile<number>
  /** Whether the composer shows the context-usage meter under itself. */
  contextMeter: Volatile<boolean>
  /**
   * Whether the composer takes attachments: the add button that opens the file picker and the command
   * menu, and picked, dropped, and pasted files.
   */
  attachments: Volatile<boolean>
  /**
   * How long a queued message no composer submitted stays unshown. The Host claims most such messages within
   * milliseconds, so a positive value keeps a claim that quick from flashing as a queued row; 0 shows every row at once.
   */
  queuedRowDelayMs: Volatile<number>
}
