/** Agent creation completes only after the permission projection is registered. */
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import PermissionPresetService from '@deepseek-ai/dsh-permission-presets'
import type { SessionId } from '@deepseek-ai/dsh-session'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'

async function setup() {
  const ctx = new Context()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  onTestFinished(async () => {
    release.resolve(undefined)
    await ctx.fiber.dispose()
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(ApprovalService, { policy: 'ask' })
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('permission admission tests do not execute shell commands') },
    run() { throw new Error('permission admission tests do not execute shell commands') },
    start() { throw new Error('permission admission tests do not execute shell commands') },
  })
  const register = ctx.sessionProjections.register.bind(ctx.sessionProjections)
  const spy = vi.spyOn(ctx.sessionProjections, 'register').mockImplementation(async (definition) => {
    const handle = await register(definition)
    if (definition.key === 'permissions') {
      entered.resolve(undefined)
      await release.promise
    }
    return handle
  })
  onTestFinished(() => { spy.mockRestore() })
  const fiber = ctx.plugin(PermissionPresetService)
  await entered.promise
  return { ctx, fiber, release }
}

describe('permission registration during activation', () => {
  it('keeps Session creation read-only while permission registration is pending', async () => {
    const { ctx, fiber, release } = await setup()
    const id = brandString<SessionId>('pending-session')
    const session = ctx.sessions.create(id)
    expect(ctx.sessions.get(id)).toBe(session)
    expect(session.snapshotEvents()).toEqual([])

    release.resolve(undefined)
    await fiber
    expect(ctx.permissionPresets.current(session)).toBe('workspace-write')
    expect(ctx.approval.overrideOf(session)).toBeUndefined()
    expect(session.snapshotEvents()).toEqual([])
  })

  it('rolls back Agent creation before publication while registration is pending', async () => {
    const { ctx, fiber, release } = await setup()
    const id = brandString<SessionId>('pending-agent')
    const published = vi.fn()
    ctx.on('agent/created', published)

    await expect(ctx.agents.create({ sessionId: id }).then(() => 'published')).rejects.toThrow(/permission:.*not ready/)
    expect(published).not.toHaveBeenCalled()
    expect(ctx.agents.get(id)).toBeUndefined()
    expect(ctx.sessions.get(id)).toBeUndefined()

    release.resolve(undefined)
    await fiber
    expect(ctx.agents.get(id)).toBeUndefined()
    expect(ctx.sessions.get(id)).toBeUndefined()

    const { agent } = await ctx.agents.create({ sessionId: id })
    expect(ctx.permissionPresets.current(agent.session)).toBe('workspace-write')
    expect(ctx.approval.overrideOf(agent.session)).toBe('ask')
    expect(published).toHaveBeenCalledTimes(1)
  })
})
