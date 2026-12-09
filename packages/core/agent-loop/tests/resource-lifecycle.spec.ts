import { setImmediate } from 'node:timers/promises'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'

it.each([0, 1, 2])('retains Agent resources until all work exits with %i failed teardowns', async (failures) => {
  const ctx = new Context()
  const release = Promise.withResolvers<undefined>()
  onTestFinished(async () => {
    release.resolve(undefined)
    await ctx.fiber.dispose()
  })
  await mountAgentLoopTestDependencies(ctx)
  const loop = await ctx.plugin(AgentLoop, { agents: [] })
  const failed = []
  for (let index = 0; index < failures; index++) {
    const handle = await ctx.agents.create({ sessionId: brandString<SessionId>(`failed-cleanup-${index}`) })
    const error = new Error(`teardown failure ${index}`)
    vi.spyOn(handle.agent, 'cancel').mockImplementation(() => { throw error })
    failed.push({ handle, error })
  }
  let ownerCtx!: Context
  const owner = await ctx.plugin(Object.assign((inner: Context) => { ownerCtx = inner }, { inject: ['agents'] }))
  const { agent } = await ownerCtx.agents.create({ sessionId: brandString<SessionId>('pending-cleanup') })
  const aborted = Promise.withResolvers<undefined>()
  let workExited = false
  let scopeDisposedBeforeWorkExit = false
  let scopeDisposed = false
  let abortHandled = 0
  const controller = new AbortController()
  controller.signal.addEventListener('abort', () => {
    agent.cancel({ kind: 'parent' })
    agent.cancel({ kind: 'parent' })
    abortHandled++
  }, { once: true })
  agent.ctx.effect(() => () => {
    controller.abort()
    controller.abort()
    scopeDisposed = true
    scopeDisposedBeforeWorkExit = !workExited
  })
  const projections = ctx.sessionProjections
  const work = agent.runMaintenance(async (signal) => {
    signal.addEventListener('abort', () => { aborted.resolve(undefined) }, { once: true })
    await release.promise
    workExited = true
  })
  const disposal = loop.dispose()
  await aborted.promise
  const ownerDisposal = owner.dispose()
  // Drain runnable unload callbacks while the Agent is held at an explicit barrier.
  await setImmediate()
  release.resolve(undefined)
  await work
  await Promise.all([disposal, ownerDisposal])
  for (const { handle, error } of failed) await expect(handle.dispose()).rejects.toBe(error)
  expect(scopeDisposedBeforeWorkExit).toBe(false)
  expect(scopeDisposed).toBe(true)
  expect(abortHandled).toBe(1)
  // The released inbox unit keeps this Session's last row; a Session created after the unload gets none.
  expect(projections.checkpoint(agent.session)).toHaveProperty('inbox')
  expect(projections.checkpoint(ctx.sessions.create())).not.toHaveProperty('inbox')
  expect(projections.checkpoint(agent.session).turnBoundary).toBeDefined()
  expect(ctx.agents.get(agent.id)).toBeUndefined()
  expect(ctx.sessions.get(agent.session.id)).toBeUndefined()
})

it.each([false, true])('releases the Agent scope after cancel failure with scope failure %s', async (failScope) => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  let ownerCtx!: Context
  const owner = await ctx.plugin(Object.assign((inner: Context) => { ownerCtx = inner }, { inject: ['agents'] }))
  const handle = await ownerCtx.agents.create({ sessionId: brandString<SessionId>('failed-owner-cleanup') })
  let scopeDisposed = false
  handle.agent.ctx.effect(() => () => { scopeDisposed = true })
  const failure = new Error('teardown failure')
  vi.spyOn(handle.agent, 'cancel').mockImplementation(() => { throw failure })
  const scopeFailure = new Error('scope teardown failure')
  if (failScope) {
    const fiber = handle.agent.ctx.fiber
    const rawDispose = fiber.dispose
    vi.spyOn(fiber, 'dispose').mockImplementation(async () => {
      await rawDispose()
      throw scopeFailure
    })
  }
  await owner.dispose()
  if (failScope) await expect(handle.dispose()).rejects.toMatchObject({ errors: [failure, scopeFailure] })
  else await expect(handle.dispose()).rejects.toBe(failure)
  expect(scopeDisposed).toBe(true)
})
