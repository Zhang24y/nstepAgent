/**
 * Browser tools for an agent, each one run in the learner's ego lite browser: open a page, read it, click,
 * fill, and take a screenshot.
 * @module @deepseek-ai/dsh-browser-use-ego-lite
 */

import type { Context } from '@deepseek-ai/cordis'
import { DEFAULT_EGO_LITE_TIMEOUT_MS } from '@deepseek-ai/dsh-ego-lite'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_SNAPSHOT_CHARS, DEFAULT_TEXT_CHARS, resolveConfig } from './config.ts'
import type { BrowserToolsPluginConfig } from './config.ts'
import { registerBrowserTools } from './tools.ts'

export type * from './types.ts'

/** Cordis identity. */
export const name = 'browser-use-ego-lite'

/** The scoped tool registry of the agent these tools are given to. */
export const inject = ['tools']

/** The Loader's schema; it fills every choice the deployment leaves unsaid. */
export const Config: z<BrowserToolsPluginConfig> = z.object({
  command: z.string().pattern(/\S/u).description('The ego-browser command: a path, or a name looked up on the PATH.'),
  timeoutMs: z.number().min(1).default(DEFAULT_EGO_LITE_TIMEOUT_MS).description('Ceiling for one browser action, in milliseconds.'),
  snapshotChars: z.number().min(1).default(DEFAULT_SNAPSHOT_CHARS).description('Most characters of a page structure one answer returns.'),
  textChars: z.number().min(1).default(DEFAULT_TEXT_CHARS).description('Most characters of page text browser_read returns.'),
})

/**
 * Register the browser tools in the mounting agent's scope. The task space they use in ego lite is opened by
 * the agent's first browser action and closed when the agent is disposed.
 * @param ctx - The agent's scope.
 * @param config - The tools' deployment-varying choices.
 */
export function apply(ctx: Context, config: BrowserToolsPluginConfig = {}): void {
  registerBrowserTools(ctx, resolveConfig(config))
}
