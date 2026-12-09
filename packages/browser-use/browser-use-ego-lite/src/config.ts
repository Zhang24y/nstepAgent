/**
 * The browser tools' deployment-varying choices, and the value each takes when a deployment leaves it unsaid.
 * The Loader's schema in the plugin entry declares the same defaults and fills them before the tools are
 * registered; the tools read the filled-in configuration.
 * @module config
 */

import { DEFAULT_EGO_LITE_TIMEOUT_MS } from '@deepseek-ai/dsh-ego-lite'
import type { BrowserToolsConfig } from './types.ts'

/** Most characters of a page's structure one answer returns, when a deployment says otherwise nowhere. */
export const DEFAULT_SNAPSHOT_CHARS = 12_000

/** Most characters of a page's text `browser_read` returns, when a deployment says otherwise nowhere. */
export const DEFAULT_TEXT_CHARS = 40_000

/** Plugin config: each choice a deployment may set. */
export interface BrowserToolsPluginConfig {
  /** The ego-browser command: a path, or a name looked up on the PATH and then in its usual install places. */
  command?: string
  /** Ceiling for one browser action, in milliseconds. */
  timeoutMs?: number
  /** Most characters of a page's structure one answer returns. */
  snapshotChars?: number
  /** Most characters of a page's text `browser_read` returns. */
  textChars?: number
}

/**
 * Fill in what a deployment leaves unsaid.
 * @param config - The choices that were set.
 * @returns The configuration with every choice set.
 */
export function resolveConfig(config: BrowserToolsPluginConfig): BrowserToolsConfig {
  return {
    command: config.command,
    timeoutMs: config.timeoutMs ?? DEFAULT_EGO_LITE_TIMEOUT_MS,
    snapshotChars: config.snapshotChars ?? DEFAULT_SNAPSHOT_CHARS,
    textChars: config.textChars ?? DEFAULT_TEXT_CHARS,
  }
}
