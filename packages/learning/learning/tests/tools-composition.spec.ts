import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { createNextStepTool, createRunSnippetTool, createVerificationTool } from '../src/runtime-tools.ts'

/** Boot the real tool runtime with its native registry, as the learning service runs it. */
async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  return ctx
}

const nextStep = () => createNextStepTool({
  accept: () => {},
  rejected: () => null,
})
const verification = () => createVerificationTool({
  userAnswers: () => 0,
  submit: async () => ({ completed: false, pendingCriteria: [] }),
})
const snippet = (directory: string) => createRunSnippetTool({
  directory, defaultTimeoutSeconds: 10, maxTimeoutSeconds: 10, maxOutputChars: 1_000,
})

describe('the learning tools in the tool runtime', () => {
  it('register under the names the prompts give the model', async () => {
    const ctx = await setup()
    try {
      // The runtime refuses names it reserves and definitions it cannot hold; a refused tool would
      // fail the first conversation that needs it.
      ctx.tools.register(nextStep())
      ctx.tools.register(verification())
      ctx.tools.register(snippet(join(tmpdir(), 'nstep-snippet')))
      for (const name of ['run_snippet', 'submit_next_step', 'submit_verification']) {
        expect(ctx.tools.get(name)?.name, name).toBe(name)
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('runs a snippet and reports its exit and output', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nstep-snippet-'))
    try {
      const exec: ToolRunContext = {
        callId: 'call-1' as ToolRunContext['callId'],
        rootCallId: 'call-1' as ToolRunContext['callId'],
        name: 'run_snippet',
        arguments: {},
        token: Symbol('tool-execution') as ToolExecutionToken,
        signal: new AbortController().signal,
        concludeTurn: () => {},
        deferContext: () => {},
      }
      const tool = snippet(directory)
      expect(await tool.execute({ language: 'javascript', code: 'console.log(6 * 7)' }, exec))
        .toEqual({ language: 'javascript', exitCode: 0, timedOut: false, stdout: '42\n', stderr: '' })
      expect(await tool.execute({ language: 'javascript', code: 'process.exit(3)' }, exec))
        .toMatchObject({ exitCode: 3, timedOut: false })
      await expect(tool.execute({ language: 'javascript', code: '   ' }, exec)).rejects.toThrow('code must not be blank')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
