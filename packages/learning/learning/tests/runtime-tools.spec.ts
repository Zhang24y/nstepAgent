import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { EVIDENCE_CONTENT_CHARS } from '../src/constants.ts'
import { pythonRunnerFor } from '../src/code-run.ts'
import { createNextStepTool, createRunSnippetTool, createVerificationTool } from '../src/runtime-tools.ts'
import type { RunSnippetOptions } from '../src/code-run.ts'
import type { VerificationPort } from '../src/runtime-tools.ts'
import type { NextStepSubmission } from '../src/types.ts'

const pause = { decision: 'pause', rationale: '先停一停', confidence: null, sessionSummary: '', knowledgeUpdates: [] }
// One step with every field the schema requires; the tool's port, not the tool, checks the rules.
const step = { actionType: 'learn', title: '理解变量', summary: '先弄懂变量', description: '读一节', size: 'standard', difficulty: 'moderate' }
const start = { decision: 'start_learning', rationale: 'x', confidence: 0.8, sessionSummary: '', knowledgeUpdates: [], nextAction: step }

/** A run context for one direct call: the identity the executor would assign, and the two commands a tool may give. */
const runContext = (name = 'submit_next_step') => {
  const concludeTurn = vi.fn<() => void>()
  const exec: ToolRunContext = {
    callId: 'call-1' as ToolRunContext['callId'],
    rootCallId: 'call-1' as ToolRunContext['callId'],
    name,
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
    await expect(attempt.execute({ ...start, nextAction: { ...step, rationale: '放错了' } }, exec)).rejects.toBeInstanceOf(ToolArgsError)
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

describe('submit_verification', () => {
  const VERDICT = { userAnswer: '它是一张表。', verdicts: [{ index: 0, concept: 'DataFrame', passed: true }] }

  /** A verification that has counted the given number of answers and records what is submitted. */
  const counting = (answers: number) => ({
    userAnswers: vi.fn<() => number>(() => answers),
    submit: vi.fn<VerificationPort['submit']>(async () => ({ completed: true, pendingCriteria: [] })),
  })

  it('takes a verdict only once the learner has answered', async () => {
    const answers = counting(0)
    const { exec } = runContext('submit_verification')
    await expect(createVerificationTool(answers).execute(VERDICT, exec)).rejects.toThrow('the learner has not answered yet')
    expect(answers.submit).not.toHaveBeenCalled()
    answers.userAnswers.mockReturnValue(1)
    expect(await createVerificationTool(answers).execute(VERDICT, exec)).toEqual({ completed: true, pendingCriteria: [] })
    expect(answers.submit).toHaveBeenCalledWith([{ index: 0, concept: 'DataFrame', passed: true, feedback: '' }], '它是一张表。')
  })

  it('refuses a verdict with no criteria, and an answer it does not quote', async () => {
    const { exec } = runContext('submit_verification')
    const tool = createVerificationTool(counting(1))
    await expect(tool.execute({ ...VERDICT, verdicts: [] }, exec)).rejects.toThrow('verdicts needs at least one entry')
    await expect(tool.execute({ ...VERDICT, userAnswer: ' ' }, exec)).rejects.toThrow('userAnswer must quote what the learner wrote')
    await expect(tool.execute({ ...VERDICT, userAnswer: '长'.repeat(EVIDENCE_CONTENT_CHARS + 1) }, exec)).rejects
      .toThrow(`userAnswer is longer than ${EVIDENCE_CONTENT_CHARS} characters`)
  })
})

describe('run_snippet', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'nstep-snippet-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  const tool = (options: Partial<RunSnippetOptions> = {}) => createRunSnippetTool({
    directory, defaultTimeoutSeconds: 10, maxTimeoutSeconds: 10, maxOutputChars: 1_000, ...options,
  })
  const run = (signal = new AbortController().signal): ToolRunContext => ({ ...runContext('run_snippet').exec, signal })

  it('runs each language it accepts and keeps only the end of what was printed', async () => {
    const trimmed = tool({ maxOutputChars: 200 })
    expect(await trimmed.execute({ language: 'python', code: "print('六七四十二')" }, run())).toEqual({
      language: 'python', exitCode: 0, timedOut: false, stdout: '六七四十二\n', stderr: '',
    })
    const bash = await trimmed.execute({ language: 'bash', code: "echo '开始'; printf 'x%.0s' {1..300}; echo; echo '结束' >&2" }, run())
    expect(bash).toMatchObject({ language: 'bash', exitCode: 0, stderr: '结束\n', stdout: expect.stringMatching(/^x{199}\n$/) as string })
  })

  it('keeps the run directory out of the paths a program names', async () => {
    // A runner names the file it runs by its full path, and that path is the product's own directory; the output
    // starts at the file's name, on either stream.
    expect(await tool().execute({ language: 'python', code: 'print(__file__)' }, run())).toMatchObject({ stdout: 'main.py\n', stderr: '' })
    expect(await tool().execute({ language: 'javascript', code: "console.log(require('node:path').resolve(__filename))" }, run()))
      .toMatchObject({ stdout: 'main.js\n', stderr: '' })
    const failed = await tool().execute({ language: 'python', code: 'print(__name__, __file__)\nraise NameError("x")' }, run())
    expect(failed).toMatchObject({ exitCode: 1, stdout: '__main__ main.py\n', stderr: expect.stringContaining('File "main.py", line 2') as string })
    expect(JSON.stringify(failed)).not.toContain(directory)
  })

  it('tells the model what happened as one line of JSON', () => {
    const run = { language: 'python', exitCode: 0, timedOut: false, stdout: '42\n', stderr: '' } as const
    expect(createRunSnippetTool({ directory: 'unused', defaultTimeoutSeconds: 1, maxTimeoutSeconds: 1, maxOutputChars: 1 }).output.render({}, run))
      .toEqual([{ type: 'text', text: '{"language":"python","exitCode":0,"timedOut":false,"stdout":"42\\n","stderr":""}' }])
  })

  it('refuses a blank program and a run time of nothing', async () => {
    await expect(tool().execute({ language: 'javascript', code: '   ' }, run())).rejects.toThrow('code must not be blank')
    await expect(tool().execute({ language: 'javascript', code: 'console.log(1)', timeoutSeconds: 0 }, run())).rejects.toThrow('timeoutSeconds must be at least 1')
  })

  it('stops a program that runs past its time, and reports one that was killed', async () => {
    const waiting = { language: 'javascript', code: 'setTimeout(() => {}, 5000)' } as const
    expect(await tool({ defaultTimeoutSeconds: 1 }).execute(waiting, run())).toEqual({ language: 'javascript', timedOut: true, stdout: '', stderr: '' })
    const killed = await tool().execute({ language: 'javascript', code: 'process.kill(process.pid, "SIGKILL")' }, run())
    expect(killed).toEqual({ language: 'javascript', timedOut: false, stdout: '', stderr: '' })
  }, 15_000)

  it('says why a program could not run to its end', async () => {
    const saved = process.env.PATH
    process.env.PATH = ''
    try {
      await expect(tool().execute({ language: 'python', code: 'print(1)' }, run())).rejects.toThrow('the python runner could not start (ENOENT)')
    } finally {
      process.env.PATH = saved
    }
    await expect(tool().execute({ language: 'javascript', code: "console.log('x'.repeat(5 * 1024 * 1024))" }, run()))
      .rejects.toThrow('the javascript runner printed more than could be kept')
  })

  it('finds the interpreter where the runtime keeps it on each platform, or takes the one on the PATH', () => {
    expect(pythonRunnerFor('/runtime', 'darwin')).toEqual({ program: '/runtime/dependencies/python/bin/python3', bundled: true })
    expect(pythonRunnerFor('/runtime', 'linux')).toEqual({ program: '/runtime/dependencies/python/bin/python3', bundled: true })
    expect(pythonRunnerFor('/runtime', 'win32')).toEqual({ program: join('/runtime', 'dependencies', 'python', 'python.exe'), bundled: true })
    expect(pythonRunnerFor('', 'darwin')).toEqual({ program: 'python3', bundled: false })
    expect(pythonRunnerFor(undefined, 'darwin')).toEqual({ program: 'python3', bundled: false })
  })

  it('runs Python on the interpreter the Host names, alone with its own packages', async () => {
    // A stand-in for the runtime the product ships: the interpreter where the payload keeps it says which one
    // started and whether the two settings that could point it at another installation reached it, then hands
    // the file to the real Python.
    const bin = join(directory, 'runtime', 'dependencies', 'python', 'bin')
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'python3'), [
      '#!/bin/sh',
      'printf "shipped\\n"',
      '[ -z "${PYTHONHOME-}" ] && [ -z "${PYTHONPATH-}" ] && printf "alone\\n"',
      'exec python3 main.py',
      '',
    ].join('\n'), { mode: 0o755 })
    vi.stubEnv('DSH_PRIMARY_RUNTIME', join(directory, 'runtime'))
    vi.stubEnv('PYTHONHOME', join(directory, 'elsewhere'))
    vi.stubEnv('PYTHONPATH', join(directory, 'elsewhere'))
    try {
      expect(await tool().execute({ language: 'python', code: "print('六七四十二')" }, run()))
        .toMatchObject({ exitCode: 0, stdout: 'shipped\nalone\n六七四十二\n', stderr: '' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('stops before it runs anything when the interpreter the Host names is not there', async () => {
    vi.stubEnv('DSH_PRIMARY_RUNTIME', join(directory, 'no-runtime'))
    try {
      await expect(tool().execute({ language: 'python', code: 'print(1)' }, run()))
        .rejects.toThrow("the python runner could not start (the product's Python is missing where DSH_PRIMARY_RUNTIME points)")
      expect(await readdir(directory)).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
    // An empty value means there is no shipped runtime: the run takes the Python on the PATH.
    vi.stubEnv('DSH_PRIMARY_RUNTIME', '')
    try {
      expect(await tool().execute({ language: 'python', code: 'print(1)' }, run())).toMatchObject({ exitCode: 0, stdout: '1\n', stderr: '' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ends with the reason it was cancelled, whether or not that is an Error', async () => {
    const errored = new AbortController()
    errored.abort(new Error('用户关了页面'))
    await expect(tool().execute({ language: 'javascript', code: 'setTimeout(() => {}, 5000)' }, run(errored.signal))).rejects.toThrow('用户关了页面')
    const stopped = new AbortController()
    stopped.abort('停')
    await expect(tool().execute({ language: 'javascript', code: 'setTimeout(() => {}, 5000)' }, run(stopped.signal))).rejects.toThrow('停')
  })
})
