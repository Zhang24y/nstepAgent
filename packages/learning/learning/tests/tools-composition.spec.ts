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

/** The registered tool of one name; a tool the composition did not register fails the test. */
async function toolOf(ctx: Context, name: string) {
  const tool = ctx.tools.get(name)
  if (tool === undefined) throw new Error(`${name} is not registered`)
  return tool
}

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
    showCard: vi.fn(),
  })

  /**
   * Mount the product's tool plugins the way conversations get them: each world in a scope of its own,
   * over one recorded service.
   */
  async function mounted(): Promise<{ goal: Context; teach: Context; learning: ReturnType<typeof recorded> }> {
    const learning = recorded()
    const world = async (tools: typeof GoalTools | typeof TeachTools): Promise<Context> => {
      const ctx = await setup()
      ctx.provide('learning', learning as never)
      await ctx.plugin(tools)
      return ctx
    }
    return { goal: await world(GoalTools), teach: await world(TeachTools), learning }
  }

  /** [the conversation world, the tool, what the model sends]. */
  const CALLS = [
    ['goal', 'submit_goal_proposal', { kind: 'create', title: '学会编程', description: '从零开始', understanding: '能写小程序', expectations: '能写脚本' }],
    ['teach', 'record_evidence', { concept: '变量', evidenceType: 'recall', content: '用户原话', outcome: 'pass', criteria: [0, 2] }],
    ['teach', 'flag_gap', { gap: '循环', whyItBlocks: '例子都用到', minimumNeeded: '会写 for' }],
    ['teach', 'propose_goal_change', { title: '学会脚本', description: '只学写脚本', reason: '用户说范围太大' }],
  ] as const

  const scopeOf = (m: Awaited<ReturnType<typeof mounted>>, world: 'goal' | 'teach'): Context => (world === 'goal' ? m.goal : m.teach)

  async function dispose(m: Awaited<ReturnType<typeof mounted>>): Promise<void> {
    await m.goal.fiber.dispose()
    await m.teach.fiber.dispose()
  }

  it('run only inside a conversation', async () => {
    const m = await mounted()
    try {
      for (const [world, name, args] of CALLS) {
        await expect((await toolOf(scopeOf(m, world), name)).execute(args, runContext(name))).rejects.toMatchObject({
          code: 'LEARNING_NOT_TEACHING', message: expect.stringContaining('runs only inside') as string,
        })
      }
      for (const call of Object.values(m.learning)) expect(call).not.toHaveBeenCalled()
    } finally {
      await dispose(m)
    }
  })

  it('hand the conversation and the parsed arguments to the learning service', async () => {
    const m = await mounted()
    try {
      const session = { id: SessionId('session-42') }
      const exec = { ...runContext('record_evidence'), agent: { session } as never }
      for (const [world, name, args] of CALLS) await (await toolOf(scopeOf(m, world), name)).execute(args, exec)
      expect(m.learning.submitGoalProposal).toHaveBeenCalledWith('session-42', {
        kind: 'create', title: '学会编程', description: '从零开始', understanding: '能写小程序', baseline: '', expectations: '能写脚本', timeConstraint: '', changeReason: '',
        scope: [], limits: [],
      })
      expect(m.learning.recordEvidence).toHaveBeenCalledWith('session-42', CALLS[1][2])
      expect(m.learning.flagGap).toHaveBeenCalledWith('session-42', CALLS[2][2])
      expect(m.learning.proposeGoalChange).toHaveBeenCalledWith('session-42', { title: '学会脚本', description: '只学写脚本', reason: '用户说范围太大', reuseAnalysis: '' })
    } finally {
      await dispose(m)
    }
  })
})

describe('the card tool', () => {
  /** The learning service as the card tool sees it. */
  const recorded = () => ({ showCard: vi.fn() })

  /** What the model sends for a single-choice question. */
  const CHOICE = {
    kind: 'choice', title: '小测', question: '熊猫主食是什么？', explanation: '熊猫几乎只吃竹子。',
    options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }, { text: '鱼', correct: false }], chips: ['继续'],
  }

  /** A run context inside a conversation, whose turn-ending command is recorded. */
  const inConversation = (name: string) => ({
    ...runContext(name), callId: 'call-7' as ToolRunContext['callId'], concludeTurn: vi.fn(), agent: { session: { id: SessionId('session-42') } } as never,
  })

  /** Mount one conversation world's tools over a recorded service. */
  async function mounted(tools: typeof GoalTools | typeof TeachTools): Promise<{ ctx: Context; learning: ReturnType<typeof recorded> }> {
    const ctx = await setup()
    const learning = recorded()
    ctx.provide('learning', learning as never)
    await ctx.plugin(tools)
    return { ctx, learning }
  }

  const itShowsIn = (tools: typeof GoalTools | typeof TeachTools, world: string): void => {
    it(`ends a turn of a ${world} conversation with the card it shows`, async () => {
      const { ctx, learning } = await mounted(tools)
      try {
        const exec = inConversation('show_card')
        // Surrounding blanks are the model's, not the card's.
        expect(await (await toolOf(ctx, 'show_card')).execute({ ...CHOICE, title: '  小测  ' }, exec)).toEqual({ recorded: true })
        expect(learning.showCard).toHaveBeenCalledWith(
          'session-42', { ...CHOICE, title: '小测', body: '', accepted: [], language: 'python', starter: '' }, 'call-7',
        )
        expect(exec.concludeTurn).toHaveBeenCalledOnce()
        // A code card carries the language it runs and the code it opens with, and ends the turn as every card does.
        await (await toolOf(ctx, 'show_card')).execute({ kind: 'code', body: '打印 hello', starter: 'print("hello")' }, exec)
        expect(learning.showCard).toHaveBeenLastCalledWith('session-42', {
          kind: 'code', title: '', body: '打印 hello', question: '', options: [], accepted: [], explanation: '', chips: [],
          language: 'python', starter: 'print("hello")',
        }, 'call-7')
        expect(exec.concludeTurn).toHaveBeenCalledTimes(2)
      } finally {
        await ctx.fiber.dispose()
      }
    })
  }

  itShowsIn(GoalTools, 'goal-dialogue')
  itShowsIn(TeachTools, 'tutoring')

  it('runs only inside a conversation', async () => {
    const { ctx, learning } = await mounted(TeachTools)
    try {
      await expect((await toolOf(ctx, 'show_card')).execute(CHOICE, runContext('show_card')))
        .rejects.toThrow('show_card runs only inside a learning conversation')
      expect(learning.showCard).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses a card that breaks its rules, and leaves the turn to the model to correct it', async () => {
    const { ctx, learning } = await mounted(TeachTools)
    try {
      const exec = inConversation('show_card')
      await expect((await toolOf(ctx, 'show_card')).execute({ ...CHOICE, options: [{ text: '竹子', correct: true }] }, exec))
        .rejects.toMatchObject({ name: 'ToolArgsError', violations: ['options needs 2 to 5 entries'] })
      // The schema refuses what no card can hold before the tool runs.
      await expect((await toolOf(ctx, 'show_card')).execute({ ...CHOICE, kind: 'quiz' }, exec)).rejects.toThrow('must be one of')
      expect(learning.showCard).not.toHaveBeenCalled()
      expect(exec.concludeTurn).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
