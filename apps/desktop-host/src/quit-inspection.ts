/** Quit-time inspection of interruptible work for the Electron shell. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'

/** What quitting the Host now would affect. */
export interface DesktopQuitInspection {
  /** Running agents, queued messages, and live jobs. */
  readonly activeTasks: boolean
}

/**
 * Whether stopping the Host now would interrupt work: a generating or tool-running
 * agent (including subagents and turns waiting for approval), queued inbox
 * messages, or a running or stopping background job.
 * @param liveAgents - Current agent roster.
 * @param jobs - Job registry queried for the global roster and each agent's own jobs; a profile that
 *   provides none runs no background jobs.
 * @returns true when any of those conditions holds.
 */
export function hasDesktopActiveTasks(
  liveAgents: ReturnType<Context['agents']['list']>, jobs: Context['jobs'] | undefined,
): boolean {
  return liveAgents.some(agent => agent.status === 'running'
    || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0)
    || (jobs !== undefined && [undefined, ...liveAgents].some(agent => jobs.list(agent?.id)
      .some(job => job.status === 'running' || job.status === 'stopping')))
}

/**
 * Register the quit inspector on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal makes the inspector reject.
 * @returns Inspector reporting the work a quit would interrupt. A profile that provides no job registry
 *   runs no background jobs, so only its loaded agents are read.
 */
export function installDesktopQuitInspection(ctx: Context): () => Promise<DesktopQuitInspection> {
  let stopped = false
  ctx.effect(() => () => { stopped = true })
  const inspect = (): DesktopQuitInspection => {
    if (stopped) throw new Error('desktop quit: Host is stopping')
    const agents = ctx.get('agents')
    if (agents === undefined) throw new Error('desktop quit: task services are unavailable')
    return { activeTasks: hasDesktopActiveTasks(agents.list(), ctx.get('jobs')) }
  }
  return () => Promise.resolve().then(inspect)
}
