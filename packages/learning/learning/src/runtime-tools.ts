/**
 * Tools the learning service registers into one agent's scope while that agent
 * runs: the card, the verification submitter, the next-step submitter, and the code runner.
 * @module @deepseek-ai/dsh-learning/runtime-tools
 */

import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { EVIDENCE_CONTENT_CHARS } from './constants.ts'
import {
  ACK_OUTPUT,
  NEXT_STEP_PARAMETERS,
  parseNextStep,
  parseShowCard,
  parseVerification,
  SHOW_CARD_PARAMETERS,
  VERIFICATION_OUTPUT,
  VERIFICATION_PARAMETERS,
} from './tool-schemas.ts'
import type { CardId, LearningCard, NextStepSubmission, VerificationVerdict } from './types.ts'

/** What the card tool needs from the service that stores the cards. */
export interface CardPort {
  /**
   * Store a card the agent showed.
   * @param sessionId - the conversation that showed it.
   * @param card - the card.
   * @param callId - the tool call that showed it.
   */
  show(sessionId: SessionId, card: LearningCard, callId: CardId): void
}

/**
 * Build `show_card`, the card a learning agent ends one of its turns with. The card ends the turn:
 * the learner reads it, answers it on the page, or clicks one of its replies.
 * @param port - the owning service.
 * @returns the tool definition.
 */
export function createShowCardTool(port: CardPort): ToolDefinition {
  return defineTool({
    name: 'show_card',
    description: '在对话里出一张卡片，放在这一轮的结尾：讲解用 explain；让用户在页面上作答用 choice（单选）或 fill（填空）；只给几个可点的回应用 replies。',
    parameters: SHOW_CARD_PARAMETERS,
    output: ACK_OUTPUT,
    // oxlint-disable-next-line typescript/require-await -- a tool's execute is a Promise by contract; a refusal thrown here must reject it
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new HarnessError('show_card runs only inside a learning conversation', 'LEARNING_NOT_TEACHING')
      port.show(session.id, parseShowCard(args), brandString<CardId>(exec.callId))
      exec.concludeTurn()
      return { recorded: true }
    },
  })
}

/** What the verification tool needs from the service that owns the verification. */
export interface VerificationPort {
  /** @returns how many learner-authored messages arrived since verification began. */
  userAnswers(): number
  /**
   * Record the verdicts.
   * @param verdicts - one verdict per verified criterion.
   * @param userAnswer - the learner's answer, quoted.
   * @returns whether the action completed and which criteria remain.
   */
  submit(verdicts: VerificationVerdict[], userAnswer: string): Promise<{ completed: boolean; pendingCriteria: number[] }>
}

/**
 * Build `submit_verification` for one tutoring agent.
 * @param port - the owning verification.
 * @returns the tool definition.
 */
export function createVerificationTool(port: VerificationPort): ToolDefinition {
  return defineTool({
    name: 'submit_verification',
    description: '用户作答之后提交验证结果。用户还没有回答时不要调用。',
    parameters: VERIFICATION_PARAMETERS,
    output: VERIFICATION_OUTPUT,
    async execute(args) {
      const parsed = parseVerification(args)
      if (port.userAnswers() < 1) {
        throw new ToolArgsError(['the learner has not answered yet; wait for the answer before submitting'])
      }
      if (parsed.verdicts.length === 0) throw new ToolArgsError(['verdicts needs at least one entry'])
      if (parsed.userAnswer.trim() === '') throw new ToolArgsError(['userAnswer must quote what the learner wrote'])
      if (parsed.userAnswer.length > EVIDENCE_CONTENT_CHARS) {
        throw new ToolArgsError([`userAnswer is longer than ${EVIDENCE_CONTENT_CHARS} characters`])
      }
      return port.submit(parsed.verdicts, parsed.userAnswer)
    },
  })
}

/** What the next-step tool needs from the service that owns the decision. */
export interface NextStepPort {
  /**
   * Store one submission.
   * @param submission - the parsed arguments.
   * @throws ToolArgsError when the submission cannot be stored.
   */
  accept(submission: NextStepSubmission): void
  /**
   * Report a submission the schema or the rules rejected.
   * @param message - what was wrong, in the model's terms.
   * @returns the error that ends the decision when the model has run out of attempts, or null to let it try again.
   */
  rejected(message: string): Error | null
}

/**
 * Build `submit_next_step` for one private decision agent.
 *
 * The schema's rejections and the rules' rejections reach the model the same way, and both count
 * towards the attempts the decision allows: an argument the schema refuses is a rejected submission
 * too, not a free retry.
 * @param port - the owning decision.
 * @returns the tool definition.
 */
export function createNextStepTool(port: NextStepPort): ToolDefinition {
  const tool = defineTool({
    name: 'submit_next_step',
    description: '提交你为用户选定的下一步。整个环节只调用一次。',
    parameters: NEXT_STEP_PARAMETERS,
    output: ACK_OUTPUT,
    // oxlint-disable-next-line typescript/require-await -- a tool's execute is a Promise by contract; a refusal thrown here must reject it
    async execute(args, exec) {
      port.accept(parseNextStep(args))
      exec.concludeTurn()
      return { recorded: true }
    },
  })
  return {
    ...tool,
    async execute(args, exec) {
      try {
        return await tool.execute(args, exec)
      } catch (error: unknown) {
        if (!(error instanceof ToolArgsError)) throw error
        const terminal = port.rejected(error.violations.join('; '))
        throw terminal ?? error
      }
    },
  }
}

/** Where and how long the code runner lets snippets run. */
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

/** Languages the code runner accepts and how each is launched: the program, then its arguments. */
const RUNNERS = {
  python: { file: 'main.py', command: (): readonly [string, ...string[]] => ['python3', 'main.py'] },
  javascript: { file: 'main.js', command: (): readonly [string, ...string[]] => [process.execPath, 'main.js'] },
  bash: { file: 'run.sh', command: (): readonly [string, ...string[]] => ['bash', 'run.sh'] },
} as const

type RunLanguage = keyof typeof RUNNERS

/** Result of one snippet run. */
interface RunSnippetValue {
  language: RunLanguage
  /** Absent when the process was killed or could not start. */
  exitCode?: number
  timedOut: boolean
  stdout: string
  stderr: string
}

const RUN_SNIPPET_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      language: { type: 'string', enum: ['python', 'javascript', 'bash'], required: true },
      exitCode: { type: 'integer' },
      timedOut: { type: 'boolean', required: true },
      stdout: { type: 'string', required: true },
      stderr: { type: 'string', required: true },
    },
  } as const,
  render: (_args: unknown, value: RunSnippetValue) => [{ type: 'text' as const, text: JSON.stringify(value) }],
}

/** Run one written snippet and report its exit, timing, and output. */
async function runSnippet(
  language: RunLanguage, code: string, timeoutSeconds: number, options: RunSnippetOptions, signal: AbortSignal,
): Promise<RunSnippetValue> {
  const runner = RUNNERS[language]
  const [program, ...arguments_] = runner.command()
  await mkdir(options.directory, { recursive: true })
  await writeFile(join(options.directory, runner.file), code, 'utf8')
  return new Promise<RunSnippetValue>((resolve, reject) => {
    const cut = (output: string): string => output.length > options.maxOutputChars
      ? output.slice(output.length - options.maxOutputChars)
      : output
    execFile(program, arguments_, {
      cwd: options.directory,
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
 * Build `run_snippet` for one action's tutoring agent. The snippet runs in the
 * action's own directory; nothing else confines it.
 * @param options - run directory and limits.
 * @returns the tool definition.
 */
export function createRunSnippetTool(options: RunSnippetOptions): ToolDefinition {
  return defineTool({
    name: 'run_snippet',
    description: '运行一段代码并返回输出。用来运行用户写的代码片段，根据结果判断对错。',
    parameters: {
      language: { type: 'string', enum: ['python', 'javascript', 'bash'], required: true, description: '代码的语言。' },
      code: { type: 'string', required: true, description: '要运行的完整代码。' },
      timeoutSeconds: { type: 'integer', description: '允许运行多少秒；不填用默认值。' },
    },
    output: RUN_SNIPPET_OUTPUT,
    async execute(args, exec) {
      if (args.code.trim() === '') throw new ToolArgsError(['code must not be blank'])
      const timeoutSeconds = args.timeoutSeconds ?? options.defaultTimeoutSeconds
      if (timeoutSeconds < 1) throw new ToolArgsError(['timeoutSeconds must be at least 1'])
      return runSnippet(
        args.language,
        args.code,
        Math.min(timeoutSeconds, options.maxTimeoutSeconds),
        options,
        exec.signal,
      )
    },
  })
}
