/**
 * Asks the learner before a command of a learning conversation, a snippet `run_snippet` is given, or a file a file
 * tool is given reads or writes outside the working directory or reaches the network. The command tools, `run_snippet`,
 * and the file tools of a conversation pass through here before they run; a call that keeps to the directory runs as
 * it did. The question reaches the learner on the approval card of the conversation, and the answer is written to the
 * session's log.
 * @module @deepseek-ai/dsh-learning/command-gate
 */
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
// Type-only: declares the `workingDirectory` service the gate reads the directory of a conversation from.
import type {} from '@deepseek-ai/dsh-working-directory'
import {
  classifyCommand, classifyFile, patchFiles,
  type CommandCrossing, type CommandScope, type Unreadable,
} from './command-classify.ts'

export const name = 'learning-command-gate'

export const inject = ['tools', 'workingDirectory']

/** The same words in English and in Chinese, as an approval shows its reason. */
type Wording = { readonly en: string; readonly zh: string }

/** How the card names what asks for approval: at the start of what it is told, and inside it. */
type Subject = { readonly start: Wording; readonly mid: Wording }

/** What an approval records in the session's log, and what it shows on the card. */
type Asking = { readonly reason: string; readonly displayReason: Wording }

/** What a call asks to do, as far as the review reads it. */
type Requested =
  /**
   * A command or a snippet. Its words are read unless `unread` says what is told instead: a shell whose words are
   * not read here, or code written in the call in a language whose words tell nothing.
   */
  | { readonly by: 'command'; readonly command: string; readonly workdir: string | undefined; readonly unread: CommandCrossing | null }
  | { readonly by: 'operation'; readonly way: 'read' | 'write'; readonly files: readonly string[] }

/** What is said of a command written in a shell whose words are not read. */
const SHELL_UNREAD: CommandCrossing = {
  kind: 'unknown', why: 'a command written in PowerShell is not read by its words', unreadable: { kind: 'shell' },
}

/**
 * What is said of code that `run_snippet` is given in a language other than the shell: it is written in the call
 * itself, and nothing in its words tells what it does.
 * @param language - the language named in the call; `unknown` when it names none.
 * @returns what the card says of it.
 */
function codeUnread(language: string): CommandCrossing {
  return {
    kind: 'unknown', why: `the ${language} code written in the call`, unreadable: { kind: 'code', program: `run_snippet (${language})` },
  }
}

/** What a call that belongs to no conversation is told: there is no one to ask about it. */
const NO_CONVERSATION = 'the call did not run: what a command, a snippet, or a file tool does outside the working directory'
  + ' is approved in the conversation it runs for, and this call belongs to none'

/** The tools that run a command of a shell, and what is said when the words of that shell are not read. */
const COMMANDED: ReadonlyMap<string, CommandCrossing | null> = new Map([['bash', null], ['pwsh', SHELL_UNREAD]])

/** The tool that runs written code in the conversation's working directory. */
const SNIPPET = 'run_snippet'

/** The language in which a snippet is a command like any other. */
const SNIPPET_SHELL = 'bash'

/** The tools that touch one file, and how they touch it. */
const TOUCHED: ReadonlyMap<string, 'read' | 'write'> = new Map([
  ['read', 'read'], ['read_image', 'read'], ['write', 'write'], ['edit', 'write'],
])

/** A command of a shell on the approval card. */
const COMMAND: Subject = {
  start: { en: 'This command', zh: '这条命令' }, mid: { en: 'this command', zh: '这条命令' },
}

/** What a file tool does on the approval card. */
const OPERATION: Subject = {
  start: { en: 'This operation', zh: '这个操作' }, mid: { en: 'this operation', zh: '这个操作' },
}

/** The tools that look through every file under a directory. */
const SEARCHED = new Set(['grep', 'glob'])

/**
 * The real path of what exists at `path`; null when nothing does, or it cannot be read.
 * @param path - an absolute path.
 * @returns the path with its links followed, or null.
 */
function realPath(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    // Nothing is at the path, or it cannot be read, as when a directory on the way is closed to the user.
    return null
  }
}

/**
 * One argument of a call, read at the boundary the model's arguments cross; a call without it is the tool's to refuse.
 * @param value - the call's arguments as parsed JSON.
 * @param key - the argument's name.
 * @returns the argument when it is a non-blank string; null when it is missing, blank, or of another type.
 */
function textOf(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return null
  const text: unknown = (value as Record<string, unknown>)[key]
  return typeof text === 'string' && text.trim() !== '' ? text : null
}

/**
 * What a call asks to do that is reviewed before it runs.
 * @param exec - the call.
 * @returns what it asks to do, or null when the call carries nothing to review and is the tool's to refuse.
 */
function requestedOf(exec: ToolExecution): Requested | null {
  const unread = COMMANDED.get(exec.name)
  if (unread !== undefined) {
    const command = textOf(exec.arguments, 'command')
    if (command === null) return null
    const workdir = typeof exec.arguments === 'object' && exec.arguments !== null && 'workdir' in exec.arguments
      && typeof exec.arguments.workdir === 'string' ? exec.arguments.workdir : undefined
    return { by: 'command', command, workdir, unread }
  }
  if (exec.name === SNIPPET) {
    const code = textOf(exec.arguments, 'code')
    if (code === null) return null
    const language = textOf(exec.arguments, 'language') ?? 'unknown'
    // A snippet of the shell is a command, read like one. Code in another language is asked about without being read.
    return {
      by: 'command', command: code, workdir: undefined, unread: language === SNIPPET_SHELL ? null : codeUnread(language),
    }
  }
  const way = TOUCHED.get(exec.name)
  if (way !== undefined) {
    const file = textOf(exec.arguments, 'file_path')
    return file === null ? null : { by: 'operation', way, files: [file] }
  }
  // A search that names no directory looks in the working directory.
  if (SEARCHED.has(exec.name)) return { by: 'operation', way: 'read', files: [textOf(exec.arguments, 'path') ?? '.'] }
  if (exec.name === 'apply_patch') {
    const patch = textOf(exec.arguments, 'input')
    return patch === null ? null : { by: 'operation', way: 'write', files: patchFiles(patch) }
  }
  return null
}

/**
 * What the learner is told of what cannot be read from the words of a call.
 * @param unreadable - what of the call its words do not tell.
 * @param subject - how the card names the call.
 * @returns the same thing said in English and in Chinese.
 */
function tellOf(unreadable: Unreadable, subject: Subject): Wording {
  const look = { en: '; look at it before allowing it.', zh: '，允许前请看一眼。' }
  switch (unreadable.kind) {
    case 'written':
      return {
        en: `${subject.start.en} is written in a way that is not read here (a command nested in it, a quote left open)${look.en}`,
        zh: `${subject.start.zh}的写法有读不懂的地方（括号里套着命令、引号没闭合这一类）${look.zh}`,
      }
    case 'code':
      return {
        en: `${subject.start.en} has ${unreadable.program} run code written in it${look.en}`,
        zh: `${subject.start.zh}里有现写的代码要交给 ${unreadable.program} 运行${look.zh}`,
      }
    case 'runner':
      return {
        en: `What ${subject.mid.en} has ${unreadable.program} do cannot be told from its words${look.en}`,
        zh: `${subject.start.zh}要通过 ${unreadable.program} 来做事，光看文字看不出会动到哪里${look.zh}`,
      }
    case 'place':
      return {
        en: `${subject.start.en} names a place that cannot be told from its words (a variable, a pattern, another user's directory)${look.en}`,
        zh: `${subject.start.zh}里有指向不明的地方（变量、通配符或别的用户的目录）${look.zh}`,
      }
    case 'elsewhere':
      return {
        en: `${subject.start.en} changes a place its words do not name${look.en}`,
        zh: `${subject.start.zh}会动到文字里没有写明的地方${look.zh}`,
      }
    case 'alias':
      return {
        en: `${subject.start.en} has a word of ${unreadable.program} in it that may be a command you defined yourself${look.en}`,
        zh: `${subject.start.zh}里 ${unreadable.program} 的这个子命令可能是你自己定义的别名${look.zh}`,
      }
    case 'argument':
      return {
        en: `A command is written inside an argument of ${subject.mid.en}${look.en}`,
        zh: `${subject.start.zh}的参数里还写着一条命令${look.zh}`,
      }
    case 'shell':
      return {
        en: `${subject.start.en} is written in PowerShell, whose words are not read here${look.en}`,
        zh: `${subject.start.zh}是 PowerShell 命令，不逐字检查${look.zh}`,
      }
  }
}

/**
 * The question the learner is asked.
 * @param crossing - what the call does that leaves the working directory.
 * @param subject - how the card names the call.
 * @returns what the approval records and what it shows.
 */
function askOf(crossing: CommandCrossing, subject: Subject): Asking {
  if (crossing.kind === 'network') {
    return {
      reason: `reaches the network through ${crossing.program}`,
      displayReason: {
        en: `${subject.start.en} reaches the network (${crossing.program}).`,
        zh: `${subject.start.zh}要联网（${crossing.program}）。`,
      },
    }
  }
  if (crossing.kind === 'unknown') {
    return {
      reason: `cannot be read with certainty: ${crossing.why}`,
      displayReason: tellOf(crossing.unreadable, subject),
    }
  }
  const does = crossing.kind === 'read' ? 'reads' : crossing.kind === 'write' ? 'writes' : 'uses'
  const word = crossing.kind === 'read' ? '读取' : crossing.kind === 'write' ? '写入' : '用到'
  return {
    reason: `${does} ${crossing.path}, outside the working directory`,
    displayReason: {
      en: `${subject.start.en} ${does} ${crossing.path}, outside the working directory.`,
      zh: `${subject.start.zh}要${word}工作目录以外的 ${crossing.path}。`,
    },
  }
}

/**
 * Review one call before it runs.
 * @param exec - the call.
 * @param directoryOf - the working directory of a session's conversation.
 * @returns the decision the review asks for, or null when the call is not one to ask about.
 */
function review(exec: ToolExecution, directoryOf: (session: Session) => string): PreToolDecision | null {
  const requested = requestedOf(exec)
  // A call with nothing to review is the tool's to refuse.
  if (requested === null) return null
  // A call with no conversation has no learner to ask, so it does not run.
  if (exec.agent === undefined) return { kind: 'deny', reason: NO_CONVERSATION }
  const scope: CommandScope = { directory: directoryOf(exec.agent.session), home: homedir(), realPath }
  const ask = (crossing: CommandCrossing, subject: Subject): PreToolDecision => ({ kind: 'ask', ...askOf(crossing, subject) })
  if (requested.by === 'command') {
    // The words of a PowerShell command are not read, nor those of code in another language: each asks unread.
    const verdict = requested.unread === null ? classifyCommand(requested.command, scope, requested.workdir)
      : { inside: false as const, crossing: requested.unread }
    return verdict.inside ? null : ask(verdict.crossing, COMMAND)
  }
  // The first file of the call that leaves the directory is the one the learner is told of.
  for (const file of requested.files) {
    const verdict = classifyFile(file, requested.way, scope)
    if (!verdict.inside) return ask(verdict.crossing, OPERATION)
  }
  return null
}

/**
 * Mount the gate on the tools of one scope.
 * @param ctx - the scope whose tool calls are reviewed, as a preset of an agent is.
 */
export function apply(ctx: Context): void {
  ctx.on('tools/pre-execute', async (exec, next) => review(exec, session => ctx.workingDirectory.get(session)) ?? next())
}
