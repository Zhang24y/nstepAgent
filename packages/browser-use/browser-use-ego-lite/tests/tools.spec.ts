import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { EgoLiteError } from '@deepseek-ai/dsh-ego-lite'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserToolsPluginConfig } from '../src/config.ts'
import * as BrowserTools from '../src/index.ts'

/** The one boundary these tools cross: the browser is replaced, and what it was asked is kept. */
const gateway = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@deepseek-ai/dsh-ego-lite', async importOriginal => ({
  ...await importOriginal<typeof import('@deepseek-ai/dsh-ego-lite')>(),
  runEgoLite: gateway.run,
}))

/** The identifier of the conversation every call belongs to; its last six characters name its task space. */
const SESSION = SessionId('session-00000000-0000-4000-8000-000000000123456')
const SPACE_NAME = `nstepAgent · 对话 · ${SESSION.slice(-6)}`

/** Boot the real tool runtime with its native registry and mount the tools, as an agent's scope has them. */
async function setup(config: BrowserToolsPluginConfig = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(BrowserTools, config)
  return ctx
}

/** The same runtime with nothing mounted in it, for a test that mounts the tools itself. */
async function runtime(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  return ctx
}

/** A run context for one direct call of a conversation's agent. */
function runContext(name: string, inConversation = true): ToolRunContext {
  return {
    callId: 'call-1' as ToolRunContext['callId'],
    rootCallId: 'call-1' as ToolRunContext['callId'],
    name,
    arguments: {},
    token: Symbol('tool-execution') as ToolExecutionToken,
    signal: new AbortController().signal,
    concludeTurn: () => {},
    deferContext: () => {},
    ...(inConversation ? { agent: { session: { id: SESSION } } as never } : {}),
  }
}

/** The registered tool of one name. */
function toolOf(ctx: Context, name: string) {
  const tool = ctx.tools.get(name)
  if (tool === undefined) throw new Error(`${name} is not registered`)
  return tool
}

/** What the browser was last asked, and with what options. */
function lastRequest() {
  const call = gateway.run.mock.calls.at(-1)
  if (call === undefined) throw new Error('the browser was not asked anything')
  return { request: call[0] as Record<string, unknown>, options: call[1] as Record<string, unknown> }
}

afterEach(() => {
  gateway.run.mockReset()
})

describe('the ego lite browser tools', () => {
  it('give the agent five tools', async () => {
    const ctx = await setup()
    try {
      expect(['browser_open', 'browser_read', 'browser_click', 'browser_fill', 'browser_screenshot'].map(name => ctx.tools.get(name)?.name))
        .toEqual(['browser_open', 'browser_read', 'browser_click', 'browser_fill', 'browser_screenshot'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuse an address that is not a web page before the browser is asked', async () => {
    const ctx = await setup()
    try {
      await expect(toolOf(ctx, 'browser_open').execute({ url: 'file:///etc/hosts' }, runContext('browser_open')))
        .rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
      expect(gateway.run).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('name the task space after the conversation, and remember it from the second action on', async () => {
    gateway.run.mockResolvedValueOnce({ kind: 'page', id: 7, url: 'https://example.com/', title: 'Example Domain', snapshot: 'root\n  link "More"' })
      .mockResolvedValueOnce({ kind: 'page', id: 7, url: 'https://example.com/more', title: 'More', snapshot: 'root' })
    const ctx = await setup({ command: '/opt/ego-browser', timeoutMs: 12_000 })
    try {
      const opened = await toolOf(ctx, 'browser_open').execute({ url: 'https://example.com/' }, runContext('browser_open'))
      expect(opened).toEqual({ url: 'https://example.com/', title: 'Example Domain', snapshot: 'root\n  link "More"', truncated: false })
      expect(lastRequest()).toEqual({
        request: { kind: 'open', space: { name: SPACE_NAME, id: null }, url: 'https://example.com/', timeoutMs: 12_000 },
        options: { command: '/opt/ego-browser', timeoutMs: 12_000 },
      })
      await toolOf(ctx, 'browser_click').execute({ target: '@12' }, runContext('browser_click'))
      expect(lastRequest().request).toEqual({ kind: 'act', space: { name: SPACE_NAME, id: 7 }, action: 'click', target: '@12', timeoutMs: 12_000 })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('show the page as the model reads it, and cut a long structure where the configuration says', async () => {
    gateway.run.mockResolvedValue({ kind: 'page', id: 7, url: 'https://a/', title: 'A title', snapshot: 'x'.repeat(30) })
    const ctx = await setup({ snapshotChars: 10 })
    try {
      const tool = toolOf(ctx, 'browser_open')
      const value = await tool.execute({ url: 'https://a/' }, runContext('browser_open'))
      expect(value).toMatchObject({ truncated: true, snapshot: 'x'.repeat(10) })
      expect(tool.output.render({ url: 'https://a/' }, value as never)).toEqual([
        { type: 'text', text: `A title\nhttps://a/\n\n${'x'.repeat(10)}\n\n(页面结构到此被截断，后面还有；要读正文用 browser_read。)` },
      ])
      expect(tool.presentCall?.({ url: 'https://a/' })).toEqual({ card: 'generic', title: 'https://a/', kind: 'fetch' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('read the text of the page, or its structure when asked', async () => {
    gateway.run.mockResolvedValueOnce({ kind: 'text', id: 7, url: 'https://a/', title: 'A title', text: 'line one\nline two' })
      .mockResolvedValueOnce({ kind: 'page', id: 7, url: 'https://a/', title: 'A title', snapshot: 'root' })
    const ctx = await setup({ textChars: 8 })
    try {
      const tool = toolOf(ctx, 'browser_read')
      expect(await tool.execute({}, runContext('browser_read'))).toEqual({ url: 'https://a/', title: 'A title', kind: 'text', content: 'line one', truncated: true })
      // The first action of this conversation opened its task space: it has no identifier yet.
      expect(lastRequest().request).toEqual({ kind: 'read', space: { name: SPACE_NAME, id: null }, structure: false })
      expect(await tool.execute({ structure: true }, runContext('browser_read'))).toEqual({ url: 'https://a/', title: 'A title', kind: 'structure', content: 'root', truncated: false })
      expect(lastRequest().request).toMatchObject({ kind: 'read', structure: true })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('fill a field and confirm it without the structure of the page', async () => {
    gateway.run.mockResolvedValue({ kind: 'page', id: 7, url: 'https://a/', title: 'A title' })
    const ctx = await setup()
    try {
      const tool = toolOf(ctx, 'browser_fill')
      const value = await tool.execute({ target: 'loc=css:#q', text: 'two words' }, runContext('browser_fill'))
      expect(value).toEqual({ url: 'https://a/', title: 'A title', truncated: false })
      expect(lastRequest().request).toMatchObject({ kind: 'act', action: 'fill', target: 'loc=css:#q', text: 'two words' })
      expect(tool.output.render({ target: 'loc=css:#q', text: 'two words' }, value as never)).toEqual([{ type: 'text', text: '已填写。A title\nhttps://a/' }])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('take a screenshot into a file of its own under the temporary directory', async () => {
    const path = `${tmpdir()}/nstepAgent/1-abcdefgh.png`
    gateway.run.mockResolvedValue({ kind: 'image', id: 7, url: 'https://a/', title: 'A title', path })
    const ctx = await setup()
    try {
      const tool = toolOf(ctx, 'browser_screenshot')
      const value = await tool.execute({}, runContext('browser_screenshot'))
      expect(lastRequest().request).toMatchObject({ kind: 'screenshot' })
      expect(String(lastRequest().request.path)).toMatch(/^.*\/nstepAgent\/\d+-[0-9a-f]{8}\.png$/u)
      expect(value).toEqual({ url: 'https://a/', title: 'A title', path })
      expect(tool.output.render({}, value as never)).toEqual([{ type: 'text', text: `截图已存到 ${path}（A title）` }])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('stop with one code when the learner took the browser window over', async () => {
    gateway.run.mockResolvedValue({ kind: 'taken-over', id: 7 })
    const ctx = await setup()
    try {
      await expect(toolOf(ctx, 'browser_open').execute({ url: 'https://a/' }, runContext('browser_open'))).rejects.toMatchObject({ name: 'HarnessError', code: 'BROWSER_TAKEN_OVER' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('name why the browser could not act: not installed, too slow, or failed', async () => {
    gateway.run.mockRejectedValueOnce(new EgoLiteError('ego lite is not installed', 'EGO_LITE_NOT_INSTALLED'))
      .mockRejectedValueOnce(new EgoLiteError('ego lite did not answer within 1 ms', 'EGO_LITE_TIMEOUT'))
      .mockRejectedValueOnce(new EgoLiteError('ego lite could not do it: no such space', 'EGO_LITE_FAILED'))
    const ctx = await setup()
    try {
      const tool = toolOf(ctx, 'browser_open')
      const codes: unknown[] = []
      for (let call = 0; call < 3; call += 1) {
        codes.push(await tool.execute({ url: 'https://a/' }, runContext('browser_open')).catch((error: unknown) => (error as { code: unknown }).code))
      }
      expect(codes).toEqual(['BROWSER_UNAVAILABLE', 'BROWSER_TIMEOUT', 'BROWSER_FAILED'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuse a call that belongs to no conversation without asking the browser', async () => {
    const ctx = await setup()
    try {
      await expect(toolOf(ctx, 'browser_read').execute({}, runContext('browser_read', false))).rejects.toMatchObject({ code: 'BROWSER_FAILED' })
      expect(gateway.run).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('close the task space when the conversation ends, and say so when that fails', async () => {
    const ctx = await runtime()
    gateway.run.mockResolvedValueOnce({ kind: 'page', id: 7, url: 'https://a/', title: 'A title', snapshot: 'root' })
    try {
      await ctx.plugin(BrowserTools)
      await toolOf(ctx, 'browser_open').execute({ url: 'https://a/' }, runContext('browser_open'))
      await ctx.fiber.dispose()
      expect(lastRequest().request).toEqual({ kind: 'close', space: { name: SPACE_NAME, id: 7 } })
    } finally {
      await ctx.fiber.dispose()
    }

    // A conversation whose task space cannot be closed: the ending is logged, and the scope still ends.
    const other = await runtime()
    gateway.run.mockResolvedValueOnce({ kind: 'page', id: 9, url: 'https://a/', title: 'A title', snapshot: 'root' })
      .mockRejectedValueOnce(new EgoLiteError('ego lite is not installed', 'EGO_LITE_NOT_INSTALLED'))
    try {
      await other.plugin(BrowserTools)
      const warn = vi.spyOn(other.logger, 'warn').mockImplementation(() => {})
      await toolOf(other, 'browser_open').execute({ url: 'https://a/' }, runContext('browser_open'))
      await other.fiber.dispose()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).toContain('was not closed')
    } finally {
      await other.fiber.dispose()
    }
  })
})
