import { describe, expect, it, vi } from 'vitest'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { createNextStepTool } from '../src/runtime-tools.ts'
import type { NextStepSubmission } from '../src/types.ts'

const pause = { decision: 'pause', rationale: '先停一停', confidence: null, sessionSummary: '', knowledgeUpdates: [] }
const start = { decision: 'start_learning', rationale: 'x', confidence: 0.8, sessionSummary: '', knowledgeUpdates: [], nextAction: { actionType: 'learn', title: '理解变量', description: '读一节' } }

/** A run context for one direct call: the identity the executor would assign, and the two commands a tool may give. */
const runContext = () => {
  const concludeTurn = vi.fn<() => void>()
  const exec: ToolRunContext = {
    callId: 'call-1' as ToolRunContext['callId'],
    rootCallId: 'call-1' as ToolRunContext['callId'],
    name: 'submit_next_step',
    arguments: {},
    token: Symbol('tool-execution') as ToolExecutionToken,
    signal: new AbortController().signal,
    concludeTurn,
    deferContext: () => {},
  }
  return { exec, concludeTurn }
}

/** A port that stores every submission. */
const storing = () => {
  const accept = vi.fn<(submission: NextStepSubmission) => void>()
  const rejected = vi.fn<(message: string) => Error | null>(() => null)
  return { accept, rejected }
}

describe('submit_next_step', () => {
  it('stores a valid submission once and ends the turn', async () => {
    const { accept, rejected } = storing()
    const { exec, concludeTurn } = runContext()
    const result = await createNextStepTool({ accept, rejected }).execute(start, exec)
    expect(result).toEqual({ recorded: true })
    expect(accept).toHaveBeenCalledTimes(1)
    expect(accept.mock.calls[0]?.[0]).toMatchObject({ decision: 'start_learning', nextAction: { title: '理解变量', toolTier: 'none' } })
    expect(concludeTurn).toHaveBeenCalledTimes(1)
    expect(rejected).not.toHaveBeenCalled()
  })

  it('reports an argument the schema refuses, and lets the model try again', async () => {
    const { accept, rejected } = storing()
    const { exec, concludeTurn } = runContext()
    const attempt = createNextStepTool({ accept, rejected })
    await expect(attempt.execute({ ...pause, nextAction: null }, exec)).rejects.toMatchObject({ name: 'ToolArgsError' })
    await expect(attempt.execute({ ...start, nextAction: { actionType: 'learn', title: 'a', description: 'b', rationale: '放错了' } }, exec)).rejects.toBeInstanceOf(ToolArgsError)
    expect(rejected.mock.calls.map(call => call[0])).toEqual([
      '"nextAction" must be an object',
      '"nextAction.rationale" is not a declared property (additionalProperties: false)',
    ])
    expect(accept).not.toHaveBeenCalled()
    expect(concludeTurn).not.toHaveBeenCalled()
  })

  it('reports a submission the rules refuse the same way', async () => {
    const rejected = vi.fn<(message: string) => Error | null>(() => null)
    const accept = vi.fn<(submission: NextStepSubmission) => void>(() => { throw new ToolArgsError(['start_branch needs a branch proposal']) })
    const { exec } = runContext()
    await expect(createNextStepTool({ accept, rejected }).execute({ ...start, decision: 'start_branch' }, exec)).rejects.toThrow('start_branch needs a branch proposal')
    expect(rejected).toHaveBeenCalledWith('start_branch needs a branch proposal')
  })

  it('throws the error that ends the decision instead of the one the model could retry', async () => {
    const terminal = new Error('the next step was rejected 3 times')
    let attempts = 0
    const rejected = vi.fn<(message: string) => Error | null>(() => (attempts += 1) > 1 ? terminal : null)
    const { exec } = runContext()
    const attempt = createNextStepTool({ accept: vi.fn<(submission: NextStepSubmission) => void>(), rejected })
    const refusal = 'invalid arguments: "confidence" must match exactly one oneOf branch (matched 0)'
    await expect(attempt.execute({ ...pause, confidence: 'high' }, exec)).rejects.toMatchObject({ message: refusal })
    await expect(attempt.execute({ ...pause, confidence: 'high' }, exec)).rejects.toBe(terminal)
    expect(rejected).toHaveBeenCalledTimes(2)
  })

  it('leaves an unrelated failure alone', async () => {
    const failure = new RangeError('store is closed')
    const rejected = vi.fn<(message: string) => Error | null>(() => null)
    const { exec } = runContext()
    const attempt = createNextStepTool({ accept: () => { throw failure }, rejected })
    await expect(attempt.execute(start, exec)).rejects.toBe(failure)
    expect(rejected).not.toHaveBeenCalled()
  })
})
