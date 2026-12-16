import SessionStore from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import {
  DEFAULT_BUSY_ENTER_BEHAVIOR,
} from '@deepseek-ai/dsh-client-ui-conversation'


describe('ui-conversation host', () => {
  it('registers, validates, and disposes the durable busy-Enter preference', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    const configuration = await liveConfig(ctx, HostPlugin)
    const { fiber } = configuration
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      busyEnter: DEFAULT_BUSY_ENTER_BEHAVIOR, maxConcurrentFileUploads: 2, contextMeter: true, attachments: true,
      queuedRowDelayMs: 0,
    })
    await configuration.update({ busyEnter: 'steer' })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({
      busyEnter: 'steer', maxConcurrentFileUploads: 2, contextMeter: true, attachments: true, queuedRowDelayMs: 0,
    })
    await expect(configuration.update({ busyEnter: 'invalid' })).rejects.toThrow()
    await fiber.dispose()
  })

  it('shows every queued row at once by default and bounds the settle time of an unsubmitted row', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    const configuration = await liveConfig(ctx, HostPlugin)
    const { fiber } = configuration
    expect(plainConfig(fiber.effectiveConfig)).toMatchObject({ queuedRowDelayMs: 0 })
    for (const delay of [400, 5_000]) {
      await configuration.update({ queuedRowDelayMs: delay })
      expect(plainConfig(fiber.effectiveConfig)).toMatchObject({ queuedRowDelayMs: delay })
    }
    for (const delay of [5_001, -1, 1.5, '400']) {
      await expect(configuration.update({ queuedRowDelayMs: delay })).rejects.toThrow()
    }
    // A refused update leaves the last value; a cleared one returns to the default.
    expect(plainConfig(fiber.effectiveConfig)).toMatchObject({ queuedRowDelayMs: 5_000 })
    await configuration.update({ queuedRowDelayMs: null })
    expect(plainConfig(fiber.effectiveConfig)).toMatchObject({ queuedRowDelayMs: 0 })
    await fiber.dispose()
  })
})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(async (ctx) => {
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  return ctx.plugin(HostPlugin)
}))
