/**
 * End-to-end tool-registry tests against the real local backend: the unconditional tools have no
 * policy-service dependency. Assertions read files back byte-for-byte rather than trusting tool
 * messages.
 */
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { executeToolFixture, executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'

import * as PtcToolRegistry from '@deepseek-ai/dsh-tool-registry-ptc'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { mountAgentLoopTestDependencies, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { PtcInspectableValue, PtcRuntime, type PtcRunRequest, type PtcRunResult, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { TOOL_ABORTED_BEFORE_DISPATCH } from '@deepseek-ai/dsh-tools'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import { brandString } from '@deepseek-ai/dsh-brand'

const testToolSignal = new AbortController().signal

let dir: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
// The consumer fixture supplies the configured temporary workspace.
const session = { header: { get cwd() { return dir } } }

let callCounter = 0
function call(name: string, args: unknown) {
  return executeToolFixture(ctx, {
    signal: testToolSignal,
    callId: brandString<ToolCallId>(`call-${++callCounter}`),
    name,
    arguments: args,
    agent: { session } as never,
  })
}

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(b => b.type === 'text').map(b => b.text).join('')
}

afterEach(async () => {
  await fiber.dispose()
  await rm(dir, { recursive: true, force: true })
})

// --------------------------------------------------------------------------
// The tool suite runs with no policy plugin: mutations are unconditional.
// --------------------------------------------------------------------------
describe('bare provider', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-tool-fs-bare-'))
    ctx = new Context()
    provideWorkingDirectoryFixture(ctx)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    fiber = await ctx.plugin(ToolFs)
  })

  it('read works', async () => {
    await writeFile(join(dir, 'a.txt'), 'alpha\nbeta')
    const result = await call('read', { file_path: 'a.txt' })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('1: alpha')
  })

  it('reports a host metadata fault as a typed filesystem failure', async () => {
    await symlink(join(dir, 'loop'), join(dir, 'loop'))
    const result = await call('read', { file_path: 'loop' })
    expect(result.isError).toBe(true)
    expect(result.error?.info).toEqual({ name: 'FsError', code: 'FS_IO_ERROR' })
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports unreadable content as FS_PERMISSION_DENIED', async () => {
    const file = join(dir, 'locked.txt')
    await writeFile(file, 'secret')
    await chmod(file, 0o000)
    try {
      const result = await call('read', { file_path: 'locked.txt' })
      expect(result.isError).toBe(true)
      expect(result.error?.info).toEqual({ name: 'FsError', code: 'FS_PERMISSION_DENIED' })
      expect(text(result)).toContain('permission denied')
    } finally {
      await chmod(file, 0o600)
    }
  })

  it('write unconditionally creates a new file', async () => {
    const result = await call('write', { file_path: 'new.txt', content: 'fresh' })
    expect(result.isError).toBe(false)
    expect(await readFile(join(dir, 'new.txt'), 'utf8')).toBe('fresh')
  })

  it('write unconditionally OVERWRITES an existing unread file', async () => {
    await writeFile(join(dir, 'a.txt'), 'original')
    const result = await call('write', { file_path: 'a.txt', content: 'clobbered' })
    expect(result.isError).toBe(false)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('clobbered')
  })

  it('edit unconditionally edits an UNREAD existing file', async () => {
    await writeFile(join(dir, 'a.txt'), 'hello world')
    const result = await call('edit', { file_path: 'a.txt', old_string: 'world', new_string: 'there' })
    expect(result.isError).toBe(false)
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('hello there')
  })

  it('edit of a MISSING target reports FS_STALE_VERSION', async () => {
    const result = await call('edit', { file_path: 'missing.txt', old_string: 'a', new_string: 'b' })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_STALE_VERSION' } })
    // The stale text carries the re-read remedy.
    expect(text(result)).toContain('file changed since it was read')
    expect(text(result)).toContain('re-read the file, then retry')
  })

  it('edit still enforces literal-match codes (FS_EDIT_NOT_FOUND), unrelated to freshness', async () => {
    await writeFile(join(dir, 'a.txt'), 'hello world')
    const result = await call('edit', { file_path: 'a.txt', old_string: 'absent', new_string: 'x' })
    expect(result.isError).toBe(true)
    expect(result.error).toMatchObject({ info: { code: 'FS_EDIT_NOT_FOUND' } })
  })

  it('neither write nor edit stats in the tool on the bare path', async () => {
    await writeFile(join(dir, 'a.txt'), 'hello world')
    const statSpy = vi.spyOn(ctx.fs, 'stat')
    expect((await call('write', { file_path: 'a.txt', content: 'x y' })).isError).toBe(false)
    expect((await call('edit', { file_path: 'a.txt', old_string: 'y', new_string: 'z' })).isError).toBe(false)
    expect(statSpy).not.toHaveBeenCalled()
    statSpy.mockRestore()
  })
})

// Per-session cwd: a relative file_path resolves against the calling session's workspace
// (`exec.agent.session.header.cwd`), not the backend's config.cwd, so the
// caller-selected session workspace wins, matching dsh-tool-bash.
describe('per-session cwd', () => {
  let sessionDir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-tool-fs-cfg-'))
    sessionDir = await mkdtemp(join(tmpdir(), 'dsh-tool-fs-session-'))
    ctx = new Context()
    provideWorkingDirectoryFixture(ctx)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(LocalFileSystem, { cwd: dir }) // config.cwd = dir, NOT sessionDir
    fiber = await ctx.plugin(ToolFs)
  })
  afterEach(async () => { await rm(sessionDir, { recursive: true, force: true }) })

  const callIn = (sessionObj: object, name: string, args: unknown) =>
    executeToolFixture(ctx, {
      signal: testToolSignal,
      callId: brandString<ToolCallId>(`call-${++callCounter}`),
      name,
      arguments: args,
      agent: { session: sessionObj } as never,
    })

  it('writes a relative path into the SESSION cwd, not config.cwd', async () => {
    const result = await callIn({ header: { cwd: sessionDir } }, 'write', { file_path: 'note.txt', content: 'hi' })
    expect(result.isError).toBe(false)
    // Verify the WORLD: the file is in the session dir, and NOT in config.cwd.
    expect(await readFile(join(sessionDir, 'note.txt'), 'utf8')).toBe('hi')
    await expect(readFile(join(dir, 'note.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('read + edit both resolve against the session cwd (end-to-end)', async () => {
    const session = { header: { cwd: sessionDir } }
    await writeFile(join(sessionDir, 'code.txt'), 'alpha')
    expect((await callIn(session, 'read', { file_path: 'code.txt' })).isError).toBe(false)
    const edited = await callIn(session, 'edit', { file_path: 'code.txt', old_string: 'alpha', new_string: 'beta' })
    expect(edited.isError).toBe(false)
    expect(await readFile(join(sessionDir, 'code.txt'), 'utf8')).toBe('beta')
  })
})

// --------------------------------------------------------------------------
// Abort-through-the-tool and the fs/observed contract — all through
// executeToolFixture() against the REAL backend.
// --------------------------------------------------------------------------
describe('signal and the fs/observed contract', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-tool-fs-'))
    ctx = new Context()
    provideWorkingDirectoryFixture(ctx)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    fiber = await ctx.plugin(ToolFs)
  })

  const session = { header: { get cwd() { return dir } } }
  const callSig = (signal: AbortSignal, name: string, args: unknown) =>
    executeToolFixture(ctx, { callId: brandString<ToolCallId>(`c-${++callCounter}`), name, arguments: args, agent: { session } as never, signal })
  const callOwned = (name: string, args: unknown) =>
    executeToolFixture(ctx, { signal: testToolSignal, callId: brandString<ToolCallId>(`c-${++callCounter}`), name, arguments: args, agent: { session } as never })

  it('a pre-aborted registry call skips read/write/edit with ABORTED_BEFORE_DISPATCH', async () => {
    await writeFile(join(dir, 'a.txt'), 'hello')
    const read = await callSig(AbortSignal.abort(), 'read', { file_path: 'a.txt' })
    expect(read.isError).toBe(true)
    expect(read.error).toMatchObject({ info: { name: 'AbortError', code: TOOL_ABORTED_BEFORE_DISPATCH } })

    const write = await callSig(AbortSignal.abort(), 'write', { file_path: 'new.txt', content: 'x' })
    expect(write.isError).toBe(true)
    expect(write.error).toMatchObject({ info: { name: 'AbortError', code: TOOL_ABORTED_BEFORE_DISPATCH } })
    await expect(readFile(join(dir, 'new.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })

    const edit = await callSig(AbortSignal.abort(), 'edit', { file_path: 'a.txt', old_string: 'hello', new_string: 'bye' })
    expect(edit.isError).toBe(true)
    expect(edit.error).toMatchObject({ info: { name: 'AbortError', code: TOOL_ABORTED_BEFORE_DISPATCH } })
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('hello') // unchanged
  })

  it('a throwing fs/observed listener surfaces as isError, but the mutation already hit disk', async () => {
    // fs/observed is a plain ctx.emit after the write succeeded; a throwing listener cannot
    // roll the write back — it only turns the tool result into isError.
    ctx.on('fs/observed', () => { throw new Error('recording bug') })
    const result = await callOwned('write', { file_path: 'w.txt', content: 'durable' })
    expect(result.isError).toBe(true)
    expect(await readFile(join(dir, 'w.txt'), 'utf8')).toBe('durable')
  })
})


describe('current working directory', () => {
  it('routes subsequent files to the new directory, and the permission root follows the directory there and back', async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-tool-fs-current-'))
    const next = join(dir, 'next')
    await mkdir(next)
    await writeFile(join(dir, 'note.txt'), 'original')
    await writeFile(join(next, 'note.txt'), 'current')
    ctx = new Context()
    try {
      await ctx.plugin(LocalFileSystem, { cwd: dir })
      await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
      await ctx.plugin(AgentLoop, { agents: [] })
      await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: dir })
      fiber = await ctx.plugin(ToolFs)
      const handle = await ctx.agents.create({
        sessionId: brandString<SessionId>('current-directory-files'), meta: { cwd: dir },
        agentOptions: { provider: 'mock', model: 'mock' },
      })
      const agent = handle.agent
      const session = agent.session
      await ctx.workingDirectory.set(agent, next)
      const current = ctx.workingDirectory.get(session)
      expect(ctx.sandboxPolicy.resolve({ session }).workspaceRoot).toBe(current)
      const read = await executeToolFixture(ctx, {
        signal: testToolSignal, callId: brandString<ToolCallId>('read-current'), name: 'read',
        arguments: { file_path: 'note.txt' }, agent,
      })
      expect(read.isError).toBe(false)
      expect(text(read)).toContain('current')
      expect(read.meta).toMatchObject({ path: join(current, 'note.txt') })
      const write = await executeToolFixture(ctx, {
        signal: testToolSignal, callId: brandString<ToolCallId>('write-current'), name: 'write',
        arguments: { file_path: 'created.txt', content: 'new' }, agent,
      })
      expect(write.isError).toBe(false)
      expect(write.meta).toEqual({ operation: 'create', path: join(current, 'created.txt'), diffs: [] })
      const edit = await executeToolFixture(ctx, {
        signal: testToolSignal, callId: brandString<ToolCallId>('edit-current'), name: 'edit',
        arguments: { file_path: 'created.txt', old_string: 'new', new_string: 'edited' }, agent,
      })
      expect(edit.isError).toBe(false)
      expect(edit.meta).toMatchObject({ path: join(current, 'created.txt'), diffs: [{ path: join(current, 'created.txt') }] })
      class ReadBindingRuntime extends PtcRuntime {
        readonly language = 'typescript'
        readonly isolation = 'fixture'
        resolve(request: PtcRunRequest): PtcRunSpec {
          return { ...request, cwd: current, timeoutMs: 120_000 }
        }
        async run(spec: PtcRunSpec): Promise<PtcRunResult> {
          const read = spec.bindings.find(binding => binding.global === 'tools')?.functions.read
          if (read === undefined) throw new Error('missing read binding')
          const resolved = await read({ file_path: 'note.txt' })
          const value = resolved instanceof PtcInspectableValue ? resolved.value : resolved
          expect(JSON.stringify(value)).toContain('current')
          return { output: [], value }
        }
      }
      await ctx.plugin(ReadBindingRuntime)
      await agent.ctx.plugin(PtcToolRegistry)
      const nested = await executeModelToolFixture(ctx, {
        signal: testToolSignal, callId: brandString<ToolCallId>('ptc-read-current'), name: 'run_code',
        arguments: { code: 'return await tools.read({file_path: "note.txt"})', description: 'Read the current note' }, agent,
      })
      expect(nested.isError).toBe(false)
      const dispatch = session.snapshotEvents().find(event => event.type === 'tool/ptc-dispatch')
      expect(dispatch?.data.meta).toMatchObject({ path: join(current, 'note.txt') })
      await ctx.workingDirectory.set(agent, dir)
      expect(dispatch?.data.meta).toMatchObject({ path: join(current, 'note.txt') })
      expect(write.meta).toMatchObject({ path: join(current, 'created.txt') })
      expect(await readFile(join(next, 'created.txt'), 'utf8')).toBe('edited')
      await expect(readFile(join(dir, 'created.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      expect(ctx.sandboxPolicy.resolve({ session }).workspaceRoot).toBe(ctx.workingDirectory.get(session))
      expect(ctx.workingDirectory.get(session)).not.toBe(current)
      expect(session.header.cwd).toBe(dir)
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
