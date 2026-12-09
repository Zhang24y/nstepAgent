/**
 * The ego lite gateway: finds the ego-browser command, runs one script in the browser, and reads back its report.
 * @module @deepseek-ai/dsh-ego-lite
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { brandNumber } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { EGO_LITE_REPORT_PREFIX, egoLiteScript } from './script.ts'
import type { EgoLiteOutcome, EgoLiteReport, EgoLiteRequest, EgoLiteSpaceId } from './types.ts'

export { EGO_LITE_REPORT_PREFIX, egoLiteMain, egoLiteScript } from './script.ts'
export type * from './types.ts'

/**
 * Every {@link EgoLiteError} code:
 * - `EGO_LITE_NOT_INSTALLED` — no ego-browser command was found; nothing ran.
 * - `EGO_LITE_FAILED` — the run ended in an error: ego lite's own, a failed start, or an unreadable report.
 * - `EGO_LITE_TIMEOUT` — the run did not end within its ceiling and was killed.
 */
export const EGO_LITE_ERROR_CODES = ['EGO_LITE_NOT_INSTALLED', 'EGO_LITE_FAILED', 'EGO_LITE_TIMEOUT'] as const

/** One code from {@link EGO_LITE_ERROR_CODES}. */
export type EgoLiteErrorCode = typeof EGO_LITE_ERROR_CODES[number]

/** A run that could not be completed, carrying a stable {@link EgoLiteErrorCode}. */
export class EgoLiteError extends HarnessError {
  override readonly code: EgoLiteErrorCode

  /**
   * @param message - What was asked and why it did not happen.
   * @param code - The failure class consumers route on.
   * @param options - Standard `cause` chaining.
   */
  constructor(message: string, code: EgoLiteErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'EgoLiteError'
    this.code = code
  }
}

/** How one run finds the browser and how long it may take. */
export interface EgoLiteOptions {
  /** The ego-browser command: a path, or a name looked up on the PATH and then in its usual install places. */
  readonly command?: string
  /** Ceiling for one run, in milliseconds; a page also waits this long for its navigation. Default 60000. */
  readonly timeoutMs?: number
}

/** The ceiling of a run that names none. */
export const DEFAULT_EGO_LITE_TIMEOUT_MS = 60_000

/** The name of the task space pages opened for the person are kept in. */
export const EGO_LITE_PERSON_SPACE = 'nstepAgent'

/** Where the ego-browser command is installed when it is not on the PATH. */
const INSTALL_DIRECTORIES = ['.local/bin', '/opt/homebrew/bin', '/usr/local/bin']

/** Most bytes kept from each output stream of a run; a longer stream loses its end. A report is one line. */
const OUTPUT_LIMIT_BYTES = 2 * 1024 * 1024

/**
 * Find the ego-browser command without running anything.
 * @param command - A path, or a command name.
 * @param environment - Where to look: the PATH, the home directory, and the platform.
 * @returns The command to run, or undefined when it is installed nowhere that is looked.
 */
export function findEgoLite(
  command = 'ego-browser',
  environment: { readonly path: string; readonly home: string; readonly platform: NodeJS.Platform } = {
    path: process.env.PATH ?? '', home: homedir(), platform: process.platform,
  },
): string | undefined {
  if (command.includes('/') || command.includes('\\')) return existsSync(command) ? command : undefined
  const name = environment.platform === 'win32' ? `${command}.exe` : command
  const directories = [
    ...environment.path.split(delimiter).filter(Boolean),
    ...INSTALL_DIRECTORIES.map(directory => resolve(environment.home, directory)),
  ]
  return [...new Set(directories.map(directory => join(directory, name)))].find(candidate => existsSync(candidate))
}

/** Every kind a report can have. */
const REPORT_KINDS = ['page', 'text', 'image', 'taken-over', 'closed', 'shown', 'failed'] as const

/**
 * Read the one report of a run out of everything it printed. A report is read only when its kind is known
 * and its text fields are text: the browser is another process, and what it prints is not trusted.
 * @param output - The standard output and the standard error of the run.
 * @returns The report, or undefined when the run printed none that reads.
 */
export function readEgoReport(output: string): EgoLiteReport | undefined {
  const line = output.split('\n').findLast(item => item.startsWith(EGO_LITE_REPORT_PREFIX))
  if (line === undefined) return undefined
  let value: unknown
  try {
    value = JSON.parse(line.slice(EGO_LITE_REPORT_PREFIX.length))
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (typeof value !== 'object' || value === null || !('kind' in value)) return undefined
  const { kind, ...fields } = value
  if (typeof kind !== 'string' || !REPORT_KINDS.some(known => known === kind)) return undefined
  if (Object.values(fields).some(field => field !== null && field !== undefined && typeof field !== 'string' && typeof field !== 'number')) return undefined
  if ('id' in fields && typeof fields.id !== 'number') return undefined
  const report = value as EgoLiteReport
  return 'id' in report ? { ...report, id: brandNumber<EgoLiteSpaceId>(report.id) } : report
}

/**
 * Run one request in ego lite.
 * @param request - What the browser does.
 * @param options - How the browser is found and how long the run may take.
 * @param signal - Ends the run when it fires; an action already sent to the browser is not withdrawn.
 * @returns What the browser reported.
 * @throws {EgoLiteError} When ego lite is not installed, failed, or did not end in time.
 */
export async function runEgoLite(request: EgoLiteRequest, options: EgoLiteOptions = {}, signal?: AbortSignal): Promise<EgoLiteOutcome> {
  signal?.throwIfAborted()
  const command = findEgoLite(options.command)
  if (command === undefined) {
    throw new EgoLiteError('ego lite is not installed: the ego-browser command was not found', 'EGO_LITE_NOT_INSTALLED')
  }
  const ceiling = options.timeoutMs ?? DEFAULT_EGO_LITE_TIMEOUT_MS
  const child = spawn(command, ['nodejs'], { stdio: ['pipe', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  // The two streams keep their beginning; a report comes before anything a long page prints after it.
  const keep = (stream: 'out' | 'err') => (chunk: string): void => {
    if (stream === 'out') out = (out + chunk).slice(0, OUTPUT_LIMIT_BYTES)
    else err = (err + chunk).slice(0, OUTPUT_LIMIT_BYTES)
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', keep('out'))
  child.stderr.on('data', keep('err'))
  // An object, because the assignment happens in a callback the type checker does not follow.
  const clock = { expired: false }
  const timer = setTimeout(() => { clock.expired = true; child.kill('SIGKILL') }, ceiling)
  const end = (): void => { child.kill('SIGKILL') }
  signal?.addEventListener('abort', end, { once: true })
  // A run that ended before it read its script closes this pipe; what it said is kept for its own report.
  child.stdin.on('error', (failure: Error) => { err += `${failure.message}\n` })
  child.stdin.end(egoLiteScript(request))
  type Exit = { readonly code: number | null; readonly signal: NodeJS.Signals | null; readonly failure?: Error }
  const exit = await new Promise<Exit>((resolve) => {
    child.once('error', (failure) => { resolve({ code: null, signal: null, failure }) })
    child.once('close', (code, signal) => { resolve({ code, signal }) })
  })
  clearTimeout(timer)
  signal?.removeEventListener('abort', end)
  signal?.throwIfAborted()
  // The last line of each stream, for a run that said something and reported nothing.
  const lastLine = (stream: string): string => stream.trim().split('\n').at(-1)?.slice(0, 500) ?? ''
  const tail = [out, err].map(lastLine).filter(Boolean).join(' | ')
  if (exit.failure !== undefined) throw new EgoLiteError(`ego lite could not be started: ${exit.failure.message}`, 'EGO_LITE_FAILED', { cause: exit.failure })
  if (clock.expired) throw new EgoLiteError(`ego lite did not answer within ${String(ceiling)} ms`, 'EGO_LITE_TIMEOUT')
  const report = readEgoReport(`${out}\n${err}`)
  if (report === undefined) {
    throw new EgoLiteError(`ego lite did not report a result (exit ${String(exit.code ?? exit.signal)}): ${tail}`, 'EGO_LITE_FAILED')
  }
  if (report.kind === 'failed') throw new EgoLiteError(`ego lite could not do it: ${report.message}`, 'EGO_LITE_FAILED')
  return report
}

/**
 * Open one page for the person: in ego lite, in a task space handed over to them with the page open. Pages
 * opened for them before stay open beside it.
 * @param url - The page to open.
 * @param options - How the browser is found and how long the run may take.
 * @param signal - Ends the wait when it fires.
 * @returns Where the page is.
 * @throws {EgoLiteError} When ego lite is not installed, failed, or did not end in time.
 */
export async function showInEgoLite(url: string, options: EgoLiteOptions = {}, signal?: AbortSignal): Promise<EgoLiteOutcome> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_EGO_LITE_TIMEOUT_MS
  return runEgoLite({ kind: 'show', spaceName: EGO_LITE_PERSON_SPACE, url, timeoutMs }, { ...options, timeoutMs }, signal)
}
