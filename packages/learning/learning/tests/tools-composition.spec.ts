import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { createNextStepTool, createRunSnippetTool, createVerificationTool } from '../src/runtime-tools.ts'
import * as GoalTools from '../src/tools-goal.ts'
import * as TeachTools from '../src/tools-teach.ts'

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

/** A run context for one direct call: the identity the executor would assign, and the two commands a tool may give. */
function runContext(name: string): ToolRunContext {
  return {
    callId: 'call-1' as ToolRunContext['callId'],
    rootCallId: 'call-1' as ToolRunContext['callId'],
    name,
    arguments: {},
    token: Symbol('tool-execution') as ToolExecutionToken,
    signal: new AbortController().signal,
    concludeTurn: () => {},
    deferContext: () => {},
  }
}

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
      const exec = runContext('run_snippet')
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

describe('the goal-dialogue and tutoring tools', () => {
  /** The learning service as these tools see it: every call is recorded. */
  const recorded = () => ({
    submitGoalProposal: vi.fn(),
    recordEvidence: vi.fn(() => ({ coveredCriteria: [0], pendingCriteria: [1], allCovered: false })),
    flagGap: vi.fn(),
    proposeGoalChange: vi.fn(),
  })

  /** Mount both tool plugins over a recorded service. */
  async function mounted(): Promise<{ ctx: Context; learning: ReturnType<typeof recorded> }> {
    const ctx = await setup()
    const learning = recorded()
    ctx.provide('learning', learning as never)
    await ctx.plugin(GoalTools)
    await ctx.plugin(TeachTools)
    return { ctx, learning }
  }

  const CALLS = [
    ['submit_goal_proposal', { kind: 'create', title: '学会编程', description: '从零开始', understanding: '能写小程序', expectations: '能写脚本' }],
    ['record_evidence', { concept: '变量', evidenceType: 'recall', content: '用户原话', outcome: 'pass', criteria: [0, 2] }],
    ['flag_gap', { gap: '循环', whyItBlocks: '例子都用到', minimumNeeded: '会写 for' }],
    ['propose_goal_change', { title: '学会脚本', description: '只学写脚本', reason: '用户说范围太大' }],
  ] as const

  async function toolOf(ctx: Context, name: string) {
    const tool = ctx.tools.get(name)
    if (tool === undefined) throw new Error(`${name} is not registered`)
    return tool
  }

  it('run only inside a conversation', async () => {
    const { ctx, learning } = await mounted()
    try {
      for (const [name, args] of CALLS) {
        await expect((await toolOf(ctx, name)).execute(args, runContext(name))).rejects.toMatchObject({
          code: 'LEARNING_NOT_TEACHING', message: expect.stringContaining('runs only inside') as string,
        })
      }
      for (const call of Object.values(learning)) expect(call).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('hand the conversation and the parsed arguments to the learning service', async () => {
    const { ctx, learning } = await mounted()
    try {
      const session = { id: SessionId('session-42') }
      const exec = { ...runContext('record_evidence'), agent: { session } as never }
      for (const [name, args] of CALLS) await (await toolOf(ctx, name)).execute(args, exec)
      expect(learning.submitGoalProposal).toHaveBeenCalledWith('session-42', {
        kind: 'create', title: '学会编程', description: '从零开始', understanding: '能写小程序', baseline: '', expectations: '能写脚本', timeConstraint: '', changeReason: '',
      })
      expect(learning.recordEvidence).toHaveBeenCalledWith('session-42', CALLS[1][1])
      expect(learning.flagGap).toHaveBeenCalledWith('session-42', CALLS[2][1])
      expect(learning.proposeGoalChange).toHaveBeenCalledWith('session-42', { title: '学会脚本', description: '只学写脚本', reason: '用户说范围太大', reuseAnalysis: '' })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
