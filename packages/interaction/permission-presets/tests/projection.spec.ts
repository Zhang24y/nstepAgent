/**
 * The `permissions` projection unit and the `/permission` command: mounting
 * the permission service beside the projection registry serves only the
 * effective current value folded from permission events over the composition
 * defaults; the process-level Remote catalog owns selectable options;
 * the command child registers `/permission` whose handler switches
 * through `permission.set` (bare invocation reports, unknown names error).
 * The service requires the projection registry, omits the command without its
 * registry, and removes the projection key on unload (HMR safety).
 */

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createScope } from '@deepseek-ai/dsh-scope'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import PermissionPresetService from '@deepseek-ai/dsh-permission-presets'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

async function harness(options: {
  withPermission?: boolean
  config?: NonNullable<Parameters<typeof PermissionPresetService.Config>[0]>
  ctx?: Context
} = {}): Promise<{ ctx: Context; session: Session }> {
  const ctx = options.ctx ?? new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(CommandRuntime)
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('permission tests do not execute bash') },
    run() { throw new Error('permission tests do not execute bash') },
    start() { throw new Error('permission tests do not execute bash') },
  })
  await ctx.plugin(ApprovalService)
  if (options.withPermission !== false) await ctx.plugin(PermissionPresetService, options.config ?? {})
  const { agent } = await ctx.agents.create({ sessionId: brandString<SessionId>('perm-projected') })
  return { ctx, session: agent.session }
}

/** Mint a scoped agent over a live session (the command executor's addressing shape). */
async function agentFor(ctx: Context, session: Session) {
  const inject = vi.fn<Agent['inject']>()
  const agent = { id: session.id, session, inject } as unknown as Agent
  await ctx.plugin(Object.assign((inner: Context) => { createScope(inner, agent) }, { inject: ['commands'] }))
  return { agent, inject }
}

describe('permissions projection unit', () => {
  it('serves only the pinned new-session current value', async () => {
    const { ctx, session } = await harness()
    const value = ctx.sessionProjections.snapshot(session).values.permissions
    expect(value).toEqual({ currentValue: 'workspace-write' })
    expect(value).not.toHaveProperty('options')
  })

  it('folds the knob events and notifies the change feed per knob append', async () => {
    const { ctx, session } = await harness()
    const changes: { key: string; value: unknown; seq: number }[] = []
    ctx.sessionProjections.onChanged((_session, key, value, seq) => {
      changes.push({ key, value, seq })
    })
    ctx.permissionPresets.set(session, 'danger-full-access')
    const permissionChanges = changes.filter(change => change.key === 'permissions')
    expect(permissionChanges).toHaveLength(3)
    expect(permissionChanges.at(-1)).toMatchObject({ key: 'permissions', value: { currentValue: 'danger-full-access' } })
    session.append('turn/start', { turn: 1 })
    expect(changes.filter(change => change.key === 'permissions')).toEqual(permissionChanges)
  })

  it('projects custom as a current value when the knobs match no preset', async () => {
    const { ctx, session } = await harness()
    session.append('sandbox/mode', { mode: 'read-only' })
    const value = ctx.sessionProjections.snapshot(session).values.permissions
    expect(value).toEqual({ currentValue: 'custom' })
  })

  it('serves the configured presets from the process catalog without touching the Session', async () => {
    const { ctx, session } = await harness()
    const beforeSeq = session.seq
    const beforeProjection = ctx.sessionProjections.snapshot(session)
    expect(ctx.permissionPresets.catalog()).toEqual({
      options: [
        {
          value: 'workspace-write',
          name: 'workspace-write',
          description: 'Write inside the workspace and permitted temporary directories; wider retries require approval.',
        },
        {
          value: 'danger-full-access',
          name: 'danger-full-access',
          description: 'Full file access without approval prompts.',
        },
      ],
      defaultPreset: 'workspace-write',
    })
    expect(session.seq).toBe(beforeSeq)
    expect(ctx.sessionProjections.snapshot(session)).toEqual(beforeProjection)
  })

  it('has no permissions key without the service, and drops it on unload (HMR safety)', async () => {
    const { ctx, session } = await harness({ withPermission: false })
    expect('permissions' in ctx.sessionProjections.snapshot(session).values).toBe(false)
    const fiber = await ctx.plugin(PermissionPresetService, {})
    expect(ctx.sessionProjections.snapshot(session).values.permissions)
      .toMatchObject({ currentValue: 'workspace-write' })
    await fiber.dispose()
    expect('permissions' in ctx.sessionProjections.snapshot(session).values).toBe(false)
  })
})

describe('/permission command', () => {
  it('switches through permission.set and logs the lifecycle pair', async () => {
    const { ctx, session } = await harness()
    const { agent, inject } = await agentFor(ctx, session)
    const execution = await ctx.commands.execute(agent, '/permission danger-full-access', [], new AbortController().signal)
    expect(execution?.result).toEqual({ kind: 'success', text: 'preset danger-full-access' })
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
    expect(inject.mock.calls[0]?.[0]).toMatchObject({
      content: [{
        type: 'text',
        text: 'The user changed the approval policy from "ask the user for approval" to "never ask the user for approval".',
      }],
    })
    const run = session.snapshotEvents().find(event => event.type === 'command/run')
    expect(run?.data).toMatchObject({ name: 'permission', args: ' danger-full-access' })
  })

  it('reports the current preset and the table on bare invocation', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)
    const execution = await ctx.commands.execute(agent, '/permission', [], new AbortController().signal)
    expect(execution?.result).toEqual({
      kind: 'success',
      text: 'current preset workspace-write (available: workspace-write, danger-full-access)',
    })
    expect(session.snapshotEvents().filter(event => event.type === 'permission/preset')).toHaveLength(1)
  })

  it('rejects an unknown preset without touching the log', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)
    const before = session.snapshotEvents().filter(event =>
      event.type !== 'command/run' && event.type !== 'command/done')
    const execution = await ctx.commands.execute(agent, '/permission yolo', [], new AbortController().signal)
    // The error text carries the same no-self-labelling rule as the success
    // texts: `permission · unknown preset "yolo" (…)`, not `unknown permission
    // preset`, which the row's own title already says.
    expect(execution?.result).toEqual({
      kind: 'error',
      text: 'unknown preset "yolo" (available: workspace-write, danger-full-access)',
    })
    expect(session.snapshotEvents().filter(event =>
      event.type !== 'command/run' && event.type !== 'command/done')).toEqual(before)
  })
})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(async (ctx) => {
  await harness({ ctx, withPermission: false })
  return ctx.plugin(PermissionPresetService, {})
}))
