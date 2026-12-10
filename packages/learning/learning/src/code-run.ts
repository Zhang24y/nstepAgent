/**
 * The one way the product runs written code: the agent's `run_snippet` and a code card's Run button both
 * come here. A run is confined to its directory and its time limit; nothing else confines it. Python runs on
 * the interpreter that ships with the product when the Host names it, otherwise on the `python3` on the PATH.
 * @module @deepseek-ai/dsh-learning/code-run
 */

import { execFile } from 'node:child_process'
import { access, constants, mkdir, realpath, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { CodeLanguage, LearningCodeRun } from './types.ts'

/** The Python interpreter one run starts. */
export interface PythonRunner {
  /** The program to start. */
  readonly program: string
  /** True when the program is the Python that ships with the product. Such a run gets an environment without
   *  `PYTHONHOME` and `PYTHONPATH`, so that the interpreter uses its own packages alone. */
  readonly bundled: boolean
}

/**
 * Name the Python interpreter of a run: the product's own when the Host names the runtime it ships, otherwise
 * the `python3` on the PATH. The Host sets `DSH_PRIMARY_RUNTIME` to the directory of that runtime; a value that
 * is unset or empty means there is none (a launch from source, or a caller that opted out).
 * @param runtime - Value of `DSH_PRIMARY_RUNTIME`.
 * @param platform - Platform the run starts on; it decides where the runtime keeps its interpreter.
 * @returns The interpreter to start.
 */
export function pythonRunnerFor(runtime: string | undefined, platform: NodeJS.Platform): PythonRunner {
  if (runtime === undefined || runtime === '') return { program: 'python3', bundled: false }
  return {
    program: join(runtime, 'dependencies', 'python', ...(platform === 'win32' ? ['python.exe'] : ['bin', 'python3'])),
    bundled: true,
  }
}

/**
 * Stop a run before anything is written when the interpreter the Host named is not there; another interpreter
 * would run the learner's code with packages the product does not know about.
 * @param program - Interpreter path inside the runtime.
 * @throws A `HarnessError` that names the setting, with the file system's reason as its cause.
 */
async function assertProductPython(program: string): Promise<void> {
  try {
    await access(program, constants.X_OK)
  } catch (error) {
    throw new HarnessError(
      'the python runner could not start (the product\'s Python is missing where DSH_PRIMARY_RUNTIME points)',
      'LEARNING_RUN_SNIPPET',
      { cause: error },
    )
  }
}

/** The run's environment without the two settings that would point the product's Python at another installation. */
function withoutPythonOverrides(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => name !== 'PYTHONHOME' && name !== 'PYTHONPATH'))
}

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

/** Languages the code runner accepts: the file each is written to, and how each is launched. */
interface Runner {
  /** The file the code is written to, in the run directory. */
  readonly file: string
  /** The program to start, then its arguments; Python's program is the interpreter of the run. */
  readonly command: (python: PythonRunner) => readonly [string, ...string[]]
}

const RUNNERS: Record<CodeLanguage, Runner> = {
  python: { file: 'main.py', command: (python): readonly [string, ...string[]] => [python.program, 'main.py'] },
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
  const python = pythonRunnerFor(process.env.DSH_PRIMARY_RUNTIME, process.platform)
  const [program, ...arguments_] = runner.command(python)
  if (python.bundled) await assertProductPython(program)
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
      env: python.bundled ? withoutPythonOverrides(process.env) : process.env,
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
