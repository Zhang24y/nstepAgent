/**
 * The gate before a command of a learning conversation, and before a file a file tool is given: what keeps to the
 * working directory runs as it did, what leaves it asks the learner first, and it does not run while the learner
 * says no.
 */
import { realpathSync } from 'node:fs'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { defineContentToolFixture, executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime, { type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Gate from '../src/command-gate.ts'

const SESSION = SessionId('session-gate')

/** What the gate hands the approval, as far as the tests read it. */
type Asked = { toolName: string; callId: string; reason: string; displayReason: { en: string; zh: string }; signal: AbortSignal }

/**
 * The question the gate asked last.
 * @param w - the world the gate runs in.
 * @returns the last request the approval received.
 */
function lastAsked(w: Awaited<ReturnType<typeof world>>): Asked {
  const asked = w.request.mock.calls.at(-1)?.[0]
  if (asked === undefined) throw new Error('the gate asked nothing')
  return asked
}
/** A call as the agent loop makes it; the conversation it runs in is reduced to what the gate reads of it. */
const AGENT = { session: { id: SESSION } }

/** The real tool runtime with tools that only note that they ran, the gate, and a scripted answer to the question it asks. */
async function world(answer: 'allowed-once' | 'rejected' = 'allowed-once', asked = true) {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  const directory = await mkdtemp(join(tmpdir(), 'nstep-gate-'))
  ctx.provide('workingDirectory', { get: () => directory } as never)
  const ran = vi.fn(async () => [{ type: 'text', text: 'ran' } as const])
  ctx.tools.register(defineContentToolFixture({
    name: 'bash', description: 'Runs a command.',
    parameters: { command: { type: 'string', required: true }, workdir: { type: 'string' } },
    execute: ran,
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'pwsh', description: 'Runs a PowerShell command.',
    parameters: { command: { type: 'string', required: true } }, execute: ran,
  }))
  // A file outside the working directory, for a link of the directory to lead to.
  const outside = await mkdtemp(join(tmpdir(), 'nstep-gate-outside-'))
  await symlink(outside, join(directory, 'linked'))
  const file = { type: 'string', required: true } as const
  for (const [name, parameters] of [
    ['read', { file_path: file }], ['read_image', { file_path: file }], ['write', { file_path: file, content: file }],
    ['edit', { file_path: file, old_string: file, new_string: file }], ['apply_patch', { input: file }],
    ['grep', { pattern: file, path: { type: 'string' } }], ['glob', { pattern: file, path: { type: 'string' } }],
    // The language is optional here, to reach what the gate says of a call that names none.
    ['run_snippet', { language: { type: 'string' }, code: file, timeoutSeconds: { type: 'integer' } }],
  ] as const) {
    ctx.tools.register(defineContentToolFixture({ name, description: `Does ${name}.`, parameters, execute: ran }))
  }
  ctx.tools.register(defineContentToolFixture({
    name: 'read_file', description: 'Reads a file.', parameters: { path: { type: 'string', required: true } }, execute: ran,
  }))
  const request = vi.fn<(request: Asked) => Promise<'allowed-once' | 'rejected'>>(async () => answer)
  if (asked) ctx.provide('approval', { request } as never)
  const gate = await ctx.plugin(Gate)
  const call = (name: string, args: unknown) => executeToolFixture(ctx, {
    callId: brandString<ToolRunContext['callId']>('call-1'), name, arguments: args, agent: AGENT as never, signal: new AbortController().signal,
  })
  /** The same call made from no conversation at all. */
  const callFromNowhere = (name: string, args: unknown) => executeToolFixture(ctx, {
    callId: brandString<ToolRunContext['callId']>('call-1'), name, arguments: args, signal: new AbortController().signal,
  })
  const close = async (): Promise<void> => {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
  return { directory, outside, ran, request, gate, call, callFromNowhere, close }
}

afterEach(() => { vi.restoreAllMocks() })

describe('the gate before a command of a learning conversation', () => {
  it('lets a command that keeps to the working directory run, and asks before one that leaves it', async () => {
    const w = await world()
    try {
      for (const command of ['ls -la', 'cat notes.md', 'python3 main.py', 'echo hi > out.txt']) {
        expect((await w.call('bash', { command, description: 'x' })).isError).toBe(false)
      }
      expect(w.ran).toHaveBeenCalledTimes(4)
      expect(w.request).not.toHaveBeenCalled()
      // What the learner is asked names the file, and says that allowing it is what runs the command.
      expect((await w.call('bash', { command: 'cat ~/.ssh/id_rsa', description: 'x' })).isError).toBe(false)
      expect(w.request).toHaveBeenCalledTimes(1)
      const asked = lastAsked(w)
      expect(asked).toMatchObject({ toolName: 'bash', callId: 'call-1' })
      const home = asked.reason.replace(/^reads (.*)\/\.ssh\/id_rsa, outside the working directory$/u, '$1')
      const { signal, ...rest } = asked
      expect(rest).toEqual({
        agent: AGENT, toolName: 'bash', callId: 'call-1',
        reason: `reads ${home}/.ssh/id_rsa, outside the working directory`,
        displayReason: {
          en: `This command reads ${home}/.ssh/id_rsa, outside the working directory.`,
          zh: `这条命令要读取工作目录以外的 ${home}/.ssh/id_rsa。`,
        },
      })
      expect(signal).toBeInstanceOf(AbortSignal)
      // Allowed once: the command runs, and the next one that leaves is asked about again.
      expect(w.ran).toHaveBeenCalledTimes(5)
      expect((await w.call('bash', { command: 'ls /etc', description: 'x' })).isError).toBe(false)
      expect(w.request).toHaveBeenCalledTimes(2)
    } finally {
      await w.close()
    }
  })

  it('does not run the command while the learner refuses it', async () => {
    const w = await world('rejected')
    try {
      const result = await w.call('bash', { command: 'curl https://example.com', description: 'x' })
      expect(w.request).toHaveBeenCalledTimes(1)
      expect(lastAsked(w)).toMatchObject({ reason: 'reaches the network through curl' })
      expect(w.ran).not.toHaveBeenCalled()
      expect(result.isError).toBe(true)
      expect(result.content).toEqual([{ type: 'text', text: 'Error: the user rejected tool "bash"' }])
    } finally {
      await w.close()
    }
  })

  it('does not run it either when there is no one to ask', async () => {
    // No approval channel is mounted.
    const unasked = await world('allowed-once', false)
    try {
      const result = await unasked.call('bash', { command: 'find ~ -name "*.pem"', description: 'x' })
      expect(result.isError).toBe(true)
      expect(result.error?.info).toMatchObject({ code: 'APPROVAL_UNAVAILABLE' })
      expect(unasked.ran).not.toHaveBeenCalled()
    } finally {
      await unasked.close()
    }
    // The call belongs to no conversation.
    const w = await world()
    try {
      const result = await w.callFromNowhere('bash', { command: 'find ~', description: 'x' })
      expect(w.request).not.toHaveBeenCalled()
      expect(result.isError).toBe(true)
      expect(result.content).toEqual([{
        type: 'text',
        text: 'Error: the call did not run: what a command, a snippet, or a file tool does outside the working directory is approved in the conversation it runs for, and this call belongs to none',
      }])
      expect(w.ran).not.toHaveBeenCalled()
    } finally {
      await w.close()
    }
  })

  it('asks in the words of what the command does', async () => {
    const w = await world()
    try {
      const cards: [string, string, string, string][] = [
        ['touch ~/.zshrc', 'writes', '写入', 'This command writes'],
        ['tool /etc/x', 'uses', '用到', 'This command uses'],
      ]
      for (const [command, verb, word, begins] of cards) {
        await w.call('bash', { command, description: 'x' })
        const asked = lastAsked(w)
        expect(asked?.reason).toMatch(new RegExp(`^${verb} .*, outside the working directory$`, 'u'))
        expect(asked?.displayReason.en.startsWith(begins)).toBe(true)
        expect(asked?.displayReason.zh).toContain(`这条命令要${word}工作目录以外的 `)
      }
      await w.call('bash', { command: 'bash -c "ls"', description: 'x' })
      expect(lastAsked(w)).toMatchObject({
        reason: 'cannot be read with certainty: the code bash is told to run (-c)',
        displayReason: {
          en: 'This command has bash run code written in it; look at it before allowing it.',
          zh: '这条命令里有现写的代码要交给 bash 运行，允许前请看一眼。',
        },
      })
      await w.call('bash', { command: 'nohup curl -s https://x', description: 'x' })
      expect(lastAsked(w)).toMatchObject({
        reason: 'reaches the network through curl',
        displayReason: { en: 'This command reaches the network (curl).', zh: '这条命令要联网（curl）。' },
      })
    } finally {
      await w.close()
    }
  })

  it('asks before every command written in PowerShell, whose words it does not read', async () => {
    const w = await world()
    try {
      expect((await w.call('pwsh', { command: 'Get-ChildItem', description: 'x' })).isError).toBe(false)
      expect(lastAsked(w)).toMatchObject({
        reason: 'cannot be read with certainty: a command written in PowerShell is not read by its words',
        displayReason: {
          en: 'This command is written in PowerShell, whose words are not read here; look at it before allowing it.',
          zh: '这条命令是 PowerShell 命令，不逐字检查，允许前请看一眼。',
        },
      })
    } finally {
      await w.close()
    }
  })

  it('tells the learner, in the words of the language they read, what of a command cannot be told', async () => {
    const w = await world()
    try {
      const look = { en: '; look at it before allowing it.', zh: '，允许前请看一眼。' }
      const cards: [string, string, string, string][] = [
        ['(ls)', 'a command run in place of a word, or a group of commands',
          'This command is written in a way that is not read here (a command nested in it, a quote left open)', '这条命令的写法有读不懂的地方（括号里套着命令、引号没闭合这一类）'],
        ['sudo ls', 'what sudo is told to run',
          'What this command has sudo do cannot be told from its words', '这条命令要通过 sudo 来做事，光看文字看不出会动到哪里'],
        ['ls $HOME', 'where "$HOME" is',
          'This command names a place that cannot be told from its words (a variable, a pattern, another user\'s directory)', '这条命令里有指向不明的地方（变量、通配符或别的用户的目录）'],
        ['make install', 'where make install copies to', 'This command changes a place its words do not name', '这条命令会动到文字里没有写明的地方'],
        ['git x', 'the git word of command x, which may be an alias',
          'This command has a word of git in it that may be a command you defined yourself', '这条命令里 git 的这个子命令可能是你自己定义的别名'],
        ['tool "bash -c ls"', 'a command written inside an argument',
          'A command is written inside an argument of this command', '这条命令的参数里还写着一条命令'],
      ]
      for (const [command, why, en, zh] of cards) {
        await w.call('bash', { command, description: 'x' })
        expect(lastAsked(w)).toMatchObject({ reason: `cannot be read with certainty: ${why}`, displayReason: { en: en + look.en, zh: zh + look.zh } })
      }
    } finally {
      await w.close()
    }
  })

  it('reads the command from the directory it asks to start in', async () => {
    const w = await world()
    try {
      expect((await w.call('bash', { command: 'ls', workdir: 'sub', description: 'x' })).isError).toBe(false)
      expect(w.request).not.toHaveBeenCalled()
      await w.call('bash', { command: 'ls', workdir: '/tmp', description: 'x' })
      expect(lastAsked(w)).toMatchObject({ reason: 'reads /tmp, outside the working directory' })
    } finally {
      await w.close()
    }
  })

  it('leaves other tools, and calls that carry nothing to review, to the tools themselves', async () => {
    const w = await world()
    try {
      // A tool the gate does not know is not reviewed, wherever its argument points.
      expect((await w.call('read_file', { path: '/etc/hosts' })).isError).toBe(false)
      // A call the schema refuses is refused by the tool, not asked about.
      for (const [name, args] of [
        ['bash', { description: 'x' }], ['bash', { command: 42 }], ['bash', { command: 'ls', workdir: 7 }], ['bash', null], ['bash', 'ls'],
        ['read', {}], ['read', { file_path: 7 }], ['apply_patch', {}], ['grep', {}], ['grep', { pattern: 7 }],
      ] as const) {
        expect((await w.call(name, args)).isError).toBe(true)
      }
      // A blank command, file, or patch names nothing to review: the tool has it.
      for (const [name, args] of [
        ['bash', { command: '  ' }], ['read', { file_path: ' ' }], ['apply_patch', { input: '  ' }],
        ['apply_patch', { input: '*** Begin Patch\n*** End Patch' }],
      ] as const) {
        expect((await w.call(name, args)).isError).toBe(false)
      }
      expect(w.request).not.toHaveBeenCalled()
      expect(w.ran).toHaveBeenCalledTimes(5)
    } finally {
      await w.close()
    }
  })

  it('asks before a file tool reads or writes outside the working directory, and lets what stays inside run', async () => {
    const w = await world()
    try {
      for (const [name, args] of [
        ['read', { file_path: 'notes.md' }], ['read_image', { file_path: 'img/screen.png' }], ['write', { file_path: 'src/new.ts', content: 'x' }],
        ['edit', { file_path: 'src/new.ts', old_string: 'a', new_string: 'b' }], ['grep', { pattern: 'todo' }],
        ['grep', { pattern: 'todo', path: 'src' }], ['glob', { pattern: '**/*.ts', path: 'src/deep' }],
        ['apply_patch', { input: '*** Begin Patch\n*** Add File: a.txt\n+x\n*** Delete File: b.txt\n*** End Patch' }],
      ] as const) {
        expect((await w.call(name, args)).isError).toBe(false)
      }
      expect(w.ran).toHaveBeenCalledTimes(8)
      expect(w.request).not.toHaveBeenCalled()
      // Each tool is asked about in the words of what it does, and allowed once: it runs, and the next one is asked about again.
      const parent = dirname(w.directory)
      const asked: [string, unknown, string, string, string][] = [
        ['read', { file_path: '/etc/hosts' }, 'reads /etc/hosts, outside the working directory',
          'This operation reads /etc/hosts, outside the working directory.', '这个操作要读取工作目录以外的 /etc/hosts。'],
        ['read_image', { file_path: `${homedir()}/Pictures/a.png` }, `reads ${homedir()}/Pictures/a.png, outside the working directory`,
          `This operation reads ${homedir()}/Pictures/a.png, outside the working directory.`, `这个操作要读取工作目录以外的 ${homedir()}/Pictures/a.png。`],
        ['write', { file_path: `${homedir()}/.zshrc`, content: 'x' }, `writes ${homedir()}/.zshrc, outside the working directory`,
          `This operation writes ${homedir()}/.zshrc, outside the working directory.`, `这个操作要写入工作目录以外的 ${homedir()}/.zshrc。`],
        ['edit', { file_path: '../x.txt', old_string: 'a', new_string: 'b' }, `writes ${parent}/x.txt, outside the working directory`,
          `This operation writes ${parent}/x.txt, outside the working directory.`, `这个操作要写入工作目录以外的 ${parent}/x.txt。`],
        ['grep', { pattern: 'key', path: '..' }, `reads ${parent}, outside the working directory`,
          `This operation reads ${parent}, outside the working directory.`, `这个操作要读取工作目录以外的 ${parent}。`],
        ['glob', { pattern: '**/*', path: '/private' }, 'reads /private, outside the working directory',
          'This operation reads /private, outside the working directory.', '这个操作要读取工作目录以外的 /private。'],
        // The first file of the patch that leaves the directory is the one the learner is told of.
        ['apply_patch', { input: '*** Begin Patch\n*** Update File: src/a.ts\n*** Move to: /tmp/a.ts\n*** Update File: /tmp/b.ts\n*** End Patch' },
          'writes /tmp/a.ts, outside the working directory', 'This operation writes /tmp/a.ts, outside the working directory.', '这个操作要写入工作目录以外的 /tmp/a.ts。'],
      ]
      for (const [name, args, reason, en, zh] of asked) {
        expect((await w.call(name, args)).isError).toBe(false)
        expect(lastAsked(w)).toMatchObject({ toolName: name, callId: 'call-1', reason, displayReason: { en, zh } })
      }
      expect(w.ran).toHaveBeenCalledTimes(8 + asked.length)
      expect(w.request).toHaveBeenCalledTimes(asked.length)
    } finally {
      await w.close()
    }
  })

  it('asks before a file tool follows a link of the directory to a file outside it', async () => {
    const w = await world()
    try {
      // The card names where the link leads, as it is on disk; that is not a path the tool was given.
      const leads = realpathSync(w.outside)
      await w.call('write', { file_path: 'linked/new.txt', content: 'x' })
      expect(lastAsked(w)).toMatchObject({
        reason: `writes ${leads}/new.txt, outside the working directory`,
        displayReason: { zh: `这个操作要写入工作目录以外的 ${leads}/new.txt。` },
      })
    } finally {
      await w.close()
    }
  })

  it('reads a snippet of the shell as a command, and asks about code in another language without reading it', async () => {
    const w = await world()
    try {
      // A snippet of the shell that keeps to the directory runs, as such a command does.
      for (const code of ['cat notes.md', 'ls -la']) {
        expect((await w.call('run_snippet', { language: 'bash', code })).isError).toBe(false)
      }
      expect(w.request).not.toHaveBeenCalled()
      await w.call('run_snippet', { language: 'bash', code: 'cat /etc/hosts' })
      expect(lastAsked(w)).toMatchObject({
        toolName: 'run_snippet', reason: 'reads /etc/hosts, outside the working directory',
        displayReason: { zh: '这条命令要读取工作目录以外的 /etc/hosts。' },
      })
      // Code in another language is written in the call: its words do not tell what it does. A real model had read a
      // file outside the directory with a snippet of the shell, past the gate that watched the shell tool alone.
      const unread: [object, string][] = [
        [{ language: 'python', code: 'print(1)' }, 'python'], [{ language: 'javascript', code: '1' }, 'javascript'],
        [{ code: 'print(1)' }, 'unknown'],
      ]
      for (const [args, language] of unread) {
        await w.call('run_snippet', args)
        expect(lastAsked(w)).toMatchObject({
          toolName: 'run_snippet',
          reason: `cannot be read with certainty: the ${language} code written in the call`,
          displayReason: {
            en: `This command has run_snippet (${language}) run code written in it; look at it before allowing it.`,
            zh: `这条命令里有现写的代码要交给 run_snippet (${language}) 运行，允许前请看一眼。`,
          },
        })
      }
      // A call without its code is refused by the tool; one whose code is blank names nothing to review, and the tool has it.
      for (const args of [{}, { language: 'python' }]) {
        expect((await w.call('run_snippet', args)).isError).toBe(true)
      }
      expect((await w.call('run_snippet', { language: 'python', code: ' ' })).isError).toBe(false)
      expect(w.request).toHaveBeenCalledTimes(1 + unread.length)
    } finally {
      await w.close()
    }
  })

  it('does not run a snippet the learner refuses', async () => {
    const refused = await world('rejected')
    try {
      const result = await refused.call('run_snippet', { language: 'python', code: "print(open('/etc/hosts').read())" })
      expect(refused.request).toHaveBeenCalledTimes(1)
      expect(result.content).toEqual([{ type: 'text', text: 'Error: the user rejected tool "run_snippet"' }])
      expect(refused.ran).not.toHaveBeenCalled()
    } finally {
      await refused.close()
    }
  })

  it('asks about a file whose place it cannot tell', async () => {
    const w = await world()
    try {
      await w.call('edit', { file_path: '$HOME/x.txt', old_string: 'a', new_string: 'b' })
      expect(lastAsked(w)).toMatchObject({
        reason: 'cannot be read with certainty: where "$HOME/x.txt" is',
        displayReason: {
          en: "This operation names a place that cannot be told from its words (a variable, a pattern, another user's directory); look at it before allowing it.",
          zh: '这个操作里有指向不明的地方（变量、通配符或别的用户的目录），允许前请看一眼。',
        },
      })
    } finally {
      await w.close()
    }
  })

  it('does not run what a file tool is given outside the working directory while there is no one to ask', async () => {
    const refused = await world('rejected')
    try {
      const result = await refused.call('read', { file_path: '/etc/hosts' })
      expect(refused.request).toHaveBeenCalledTimes(1)
      expect(result.content).toEqual([{ type: 'text', text: 'Error: the user rejected tool "read"' }])
      expect(refused.ran).not.toHaveBeenCalled()
    } finally {
      await refused.close()
    }
    // The call belongs to no conversation.
    const w = await world()
    try {
      const result = await w.callFromNowhere('read', { file_path: '/etc/hosts' })
      expect(w.request).not.toHaveBeenCalled()
      expect(result.content).toEqual([{
        type: 'text',
        text: 'Error: the call did not run: what a command, a snippet, or a file tool does outside the working directory is approved in the conversation it runs for, and this call belongs to none',
      }])
      expect(w.ran).not.toHaveBeenCalled()
    } finally {
      await w.close()
    }
  })

  it('asks no more once it is unmounted', async () => {
    const w = await world()
    try {
      await w.call('bash', { command: 'ls /etc', description: 'x' })
      expect(w.request).toHaveBeenCalledTimes(1)
      await w.gate.dispose()
      expect((await w.call('bash', { command: 'ls /etc', description: 'x' })).isError).toBe(false)
      expect(w.request).toHaveBeenCalledTimes(1)
    } finally {
      await w.close()
    }
  })
})
