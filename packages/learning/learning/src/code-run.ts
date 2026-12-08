/**
 * The one way the product runs written code: the agent's `run_snippet` and a code card's Run button both
 * come here. A run is confined to its directory and its time limit; nothing else confines it.
 * @module @deepseek-ai/dsh-learning/code-run
 */

import { execFile } from 'node:child_process'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { CodeLanguage, LearningCodeRun } from './types.ts'

/** Where and how long the code runner lets code run. */
export interface RunSnippetOptions {
  /** Directory the snippets run in; one action owns one directory. */
  directory: string
  /** Run time allowed when the model asks for none, in seconds. */
  defaultTimeoutSeconds: number
  /** Longest run time the model may ask for, in seconds. */
  maxTimeoutSeconds: number
  /** Most characters of stdout and of stderr kept; each is cut at the end. */
  maxOutputChars: number
}

/** What one run of the runner reports. */
export interface CodeRunResult {
  /** The language that ran. */
  readonly language: CodeLanguage
  /** The process's exit status; absent when it was stopped or could not start. */
  readonly exitCode?: number
  /** Whether the run was stopped at the time limit. */
  readonly timedOut: boolean
  /** What the process wrote to standard output, cut at its end when longer than the limit; a path inside the
   *  run directory is shown from the file's name on. */
  readonly stdout: string
  /** What the process wrote to standard error, cut and shortened as `stdout` is. */
  readonly stderr: string
}

/** Languages the code runner accepts and how each is launched: the program, then its arguments. */
interface Runner {
  /** The file the code is written to, in the run directory. */
  readonly file: string
  /** The program to start, then its arguments. */
  readonly command: () => readonly [string, ...string[]]
}

const RUNNERS: Record<CodeLanguage, Runner> = {
  python: { file: 'main.py', command: (): readonly [string, ...string[]] => ['python3', 'main.py'] },
  javascript: { file: 'main.js', command: (): readonly [string, ...string[]] => [process.execPath, 'main.js'] },
  bash: { file: 'run.sh', command: (): readonly [string, ...string[]] => ['bash', 'run.sh'] },
}

/**
 * Run one written piece of code and report its exit, timing, and output.
 * @param language - the language the code is written in.
 * @param code - the code to run.
 * @param timeoutSeconds - run time allowed.
 * @param options - run directory and limits.
 * @param signal - cancels the run.
 * @returns what the run printed and how it ended.
 */
export async function runSnippet(
  language: CodeLanguage, code: string, timeoutSeconds: number, options: RunSnippetOptions, signal: AbortSignal,
): Promise<CodeRunResult> {
  const runner = RUNNERS[language]
  const [program, ...arguments_] = runner.command()
  await mkdir(options.directory, { recursive: true })
  await writeFile(join(options.directory, runner.file), code, 'utf8')
  // A runner names the file it runs by the path the file system knows its directory as; the run starts in that
  // path, and the output is read against it.
  const directory = await realpath(options.directory)
  const home = `${directory}${sep}`
  return new Promise<CodeRunResult>((resolve, reject) => {
    // What a run prints keeps the file's name and loses the directory it lies in: that path is the product's,
    // long, and the learner's own elsewhere.
    const cut = (output: string): string => {
      const kept = output.length > options.maxOutputChars ? output.slice(output.length - options.maxOutputChars) : output
      return kept.replaceAll(home, '')
    }
    execFile(program, arguments_, {
      cwd: directory,
      timeout: timeoutSeconds * 1000,
      maxBuffer: 4 * 1024 * 1024,
      signal,
      env: process.env,
    }, (error, stdout, stderr) => {
      if (signal.aborted) {
        reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
        return
      }
      // execFile reports a non-zero exit as `error.code` holding the exit status, and a process that died
      // on a signal with no code. It kills the process itself when the run time runs out, and marks that by
      // `killed`; a process that dies on its own signal is not marked. A runner that could not start, or
      // whose output overgrew the buffer, names why with a text code.
      const failure = error as (NodeJS.ErrnoException & { killed?: boolean }) | null
      const exit = failure === null ? 0 : failure.code
      const timedOut = failure?.killed === true
      if (typeof exit === 'string' && !timedOut) {
        const why = exit === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'printed more than could be kept' : `could not start (${exit})`
        reject(new HarnessError(`the ${language} runner ${why}`, 'LEARNING_RUN_SNIPPET', { cause: failure }))
        return
      }
      resolve({
        language,
        ...(typeof exit === 'number' ? { exitCode: exit } : {}),
        timedOut,
        stdout: cut(stdout),
        stderr: cut(stderr),
      })
    })
  })
}

/**
 * Run the code the learner wrote on a code card, and time it.
 * @param language - the card's language.
 * @param code - the code as the learner wrote it.
 * @param options - run directory and limits.
 * @param timeoutSeconds - run time allowed.
 * @param signal - cancels the run.
 * @returns what the run printed, how it ended, and how long it took.
 */
export async function runLearningCode(
  language: CodeLanguage, code: string, options: RunSnippetOptions, timeoutSeconds: number, signal: AbortSignal,
): Promise<LearningCodeRun> {
  const startedAt = Date.now()
  const run = await runSnippet(language, code, timeoutSeconds, options, signal)
  return { ...run, exitCode: run.exitCode ?? null, code, durationMs: Date.now() - startedAt }
}
