// @vitest-environment jsdom
import { syncedConfig } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyMenus, inject as injectMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'

import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ISession } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import {
  apply as applyChat, inject as injectChat, type ToolResultNode,
} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SlotTestRuntime, contextMenuHook, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { toolFileInject } from '../src/client/tool/file-menu.ts'
import { ReadRow } from '../src/client/tool/toolviews/read-row.tsx'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply as applyConversation, inject as injectConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { apply as applyTool, inject as injectTool } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { toolSessionEvents } from './tool-fixtures.client.ts'

const SID = 's1' as SessionId
// jsdom omits font loading events used by the resident composer.
const fonts = Object.getOwnPropertyDescriptor(document, 'fonts')

/** jsdom has no ResizeObserver; the composer seat publishes its height through one. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  if (fonts === undefined) Reflect.deleteProperty(document, 'fonts')
  else Object.defineProperty(document, 'fonts', fonts)
})
// The chat store persists under its declared key; clear between cases.
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() })
})

const toolResult = (
  seq: number,
  callId: string,
  name: string,
  args = '{"command":"make build","description":"Build"}',
  over: Partial<ToolResultNode> = {},
): ToolResultNode => {
  const call = over.call === undefined ? { name, argsRaw: args } : over.call
  return {
    kind: 'tool-result', seq, time: seq * 1_000, callId,
    name: call?.name ?? '', args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
    callTime: seq * 1_000 - 500,
    content: [], isError: false, subCalls: [], ...over,
  }
}

/** Test-owned AppFrame role: declares and renders the resident conversation area. */
type AppRootProps = PropsRenderSlots<'main'>
function AppRoot({ renderSlot }: AppRootProps) {
  return <>{renderSlot('main', {}, { entryKey: 'conversation' })}</>
}

const LAYOUT_CHILDREN = {
  'main': { kind: 'keyed', scope: 'root' },
} as const

/**
 * Real-stack bench: SlotTestRuntime with the session/layout doubles at the
 * service boundaries only, the package apply on its own
 * fiber, and the test AppFrame occupying 'root'.
 */
async function bench(nodes: ToolResultNode[]) {
  const runtime = await SlotTestRuntime.create()
  runtime.ctx.provide('fileDrag', { actions: { prepare: async () => ({ start: () => true, release: () => {} }), reportFailure: () => {} }, read: () => undefined } satisfies import('@deepseek-ai/cordis').Context['fileDrag'])
  const openWorkspacePath = vi.fn(async () => ({ ok: true, value: { opened: true } }))
  runtime.remote.provideNamespaces({ session: { openWorkspacePath } })
  runtime.ctx.provide('configForms', { get: () => stubConfigForm().scope } as never)
  const layout = { openDetails: vi.fn(), closeDetails: vi.fn() }
  runtime.ctx.provide('connection', { state: createSnapshotStore('connected') } as never)
  runtime.ctx.provide('layout', layout)
  const sidebarRight = { openResource: vi.fn<(address: string) => void>() }
  runtime.ctx.provide('sidebarRight', sidebarRight as never)
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: vi.fn(async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => {
      beforeOpen(SID)
    }),
    openSession: vi.fn(),
  } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await runtime.mount({ inject: [...injectMenus], apply: applyMenus }, syncedConfig({ resolutionTimeoutMs: 1000 }))
  await runtime.sessions.add({
    id: SID,
    summary: { title: 'S', displayTitle: 'S', cwd: '/w' },
    events: toolSessionEvents(nodes),
    session: {
      loadOlder: vi.fn<ISession['loadOlder']>(),
      prompt: vi.fn<ISession['prompt']>(async () => ({ ok: true, value: { accepted: true } })),
    },
  })
  await runtime.sessions.retainFor(runtime.ctx, SID, { source: 'mainView', facets: { conversation: true } }).ready
  await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)
  await runtime.mount({ inject: [...injectConversation], apply: applyConversation }, syncedConfig({ busyEnter: 'queue', maxConcurrentFileUploads: 2 }))
  await runtime.mount({ inject: [...injectChat], apply: applyChat })
  await runtime.mount({ inject: [...injectTool], apply: applyTool })
  return { runtime, slots: runtime.slots, layout, openWorkspacePath, sidebarRight }
}

describe('keyed toolview hole through the real machinery', () => {
  it('uses toolview Slot capabilities without a Markdown provider and resolves paths at the gesture', async () => {
    const b = await bench([])
    try {
      const opened = vi.spyOn(b.runtime.ctx.contextMenus, 'open')
      const block = toolResult(3, 'read-file', 'read', '{"file_path":"src/a.ts","offset":42}')
      const fileEntry = b.runtime.slots.entries('tool.call.toolview').find(entry => entry.options.key === 'read')!
      const resolveFilePath = fileEntry.inject!(SID as never).resolveFilePath as (path: string) => string
      const props = {
        sessionId: SID, toolName: 'read', callId: block.callId, phase: 'result', block, useDisclosure,
        useContextMenu: contextMenuHook((target, point) => { b.runtime.ctx.contextMenus.open(target, point) }),
        resolveFilePath, openFile: vi.fn(), t: b.runtime.ctx.locale.bind('conversation'),
      } as Parameters<typeof ReadRow>[0]
      const view = render(<ReadRow {...props} />)
      await b.runtime.sessions.setProjection(SID, 'workingDirectory', '/w/moved')
      const file = view.getByRole('button', { name: 'src/a.ts' })
      fireEvent.contextMenu(file, { clientX: 12, clientY: 34 })
      expect(opened).toHaveBeenLastCalledWith({ kind: 'file', value: { sessionId: SID, path: '/w/moved/src/a.ts', line: 42 } }, { x: 12, y: 34 })
      await b.runtime.sessions.setProjection(SID, 'workingDirectory', null)
      fireEvent.keyDown(file, { key: 'F10', shiftKey: true })
      expect(opened).toHaveBeenLastCalledWith({ kind: 'file', value: { sessionId: SID, path: '/w/src/a.ts', line: 42 } }, { x: 0, y: 0 })
      expect(props.openFile).not.toHaveBeenCalled()
      expect(opened).toHaveBeenCalledTimes(2)
      expect(view.container.querySelector('[aria-expanded="true"]')).toBeNull()
      const absent = toolFileInject(b.runtime.ctx)('missing' as SessionId)
      expect(absent.resolveFilePath('file.ts')).toBe('file.ts')
    } finally {
      await b.runtime.dispose()
    }
  })

  it('dispatches registered rows by entryKey and unregistered tools to the GenericToolCard fallback', async () => {
    const b = await bench([
      toolResult(3, 'c1', 'bash'),
      toolResult(4, 'c2', 'mystery', '{"n":1}'),
    ])
    const view = b.runtime.renderRoot()
    // bash: the sample plugin's keyed registration took the row (root
    // session → global arm, decided inside the component off useSessions).
    expect(view.container.querySelector('[data-sample="bash"]')).not.toBeNull()
    expect(view.getByText('Bash')).toBeTruthy()
    expect(view.getByText('Build')).toBeTruthy()
    // mystery: no registration under that key → render-site fallback.
    expect(view.getByText('Tool call')).toBeTruthy()
    await b.runtime.dispose()
  })

  it.each([
    ['job_list', 'List background jobs', 'j1 [bash] running — Build', '{}'],
    ['job_output', 'Read job output', 'hello\n[status: completed]', '{"job_id":"j1"}'],
    ['job_kill', 'Cancel background job', 'requested cancellation of job j1', '{"job_id":"j1"}'],
  ])('dispatches %s to its job row through the real call tree', async (name, title, text, args) => {
    const b = await bench([
      toolResult(3, 'job-call', name, args, { content: [{ type: 'text', text }] }),
    ])
    try {
      const view = b.runtime.renderRoot()
      expect(view.getByText(title)).toBeTruthy()
      expect(view.queryByText('Tool call')).toBeNull()
      fireEvent.click(view.container.querySelector('[data-expandable]')!)
      expect(view.container.querySelector('[data-caption]')).not.toBeNull()
    } finally { await b.runtime.dispose() }
  })

  it('file-path clicks travel owner openFile → chat inject → the right Sidebar', async () => {
    const b = await bench([toolResult(3, 'c1', 'read', '{"path":"src/a.ts"}')])
    const view = b.runtime.renderRoot()
    view.getByText('src/a.ts').click()
    await vi.waitFor(() => {
      expect(b.sidebarRight.openResource).toHaveBeenCalledWith('dsh-resource://file/session/s1//w/src/a.ts')
    })
    // Nothing on this path reaches the local machine any more.
    expect(b.openWorkspacePath).not.toHaveBeenCalled()
    await b.runtime.dispose()
  })

  it('bash summary clicks open nothing at all', async () => {
    const b = await bench([toolResult(3, 'c1', 'bash')])
    const view = b.runtime.renderRoot()
    view.getByText('Build').click()
    expect(b.sidebarRight.openResource).not.toHaveBeenCalled()
    expect(b.openWorkspacePath).not.toHaveBeenCalled()
    await b.runtime.dispose()
  })

  it('a live keyed registration takes over its tool row and unload reverts to the fallback', async () => {
    const b = await bench([toolResult(3, 'c2', 'mystery', '{"n":1}')])
    const view = b.runtime.renderRoot()
    expect(view.getByText('Tool call')).toBeTruthy()
    let dispose = (): void => {}
    dispose = b.slots.register(
      { name: 'tool.call.toolview', key: 'mystery' },
      () => <div data-testid="mystery-row" />)
    await b.runtime.flush()
    // Per-key version tick: the row flipped without a remount of the view.
    expect(view.getByTestId('mystery-row')).toBeTruthy()
    expect(view.queryByText('Tool call')).toBeNull()
    dispose()
    await b.runtime.flush()
    expect(view.queryByTestId('mystery-row')).toBeNull()
    expect(view.getByText('Tool call')).toBeTruthy()
    await b.runtime.dispose()
  })

  it('a duplicate key registration fails loud at load', async () => {
    const b = await bench([])
    expect(() => b.slots.register(
      { name: 'tool.call.toolview', key: 'bash' },
      () => null,
    )).toThrow(/key "bash"/)
    await b.runtime.dispose()
  })

  it('the inject channel feeds (sessionId) => I into the row component', async () => {
    const b = await bench([toolResult(3, 'c3', 'probe', '{"x":1}')])
    const poked: string[] = []
    b.slots.register({
      name: 'tool.call.toolview',
      key: 'probe',
      // Two-way business face: data derived from the session id out, a
      // callback closing over it back in — the askuser-pattern inject shape.
      inject: (sessionId: SessionId) => ({
        mark: `for:${sessionId}`,
        poke: () => { poked.push(sessionId) },
      }),
    }, ({ mark, poke }: ToolCallViewProps & { mark: string; poke: () => void }) => (
      <button data-testid="probe-row" onClick={poke}>{mark}</button>
    ))
    const view = b.runtime.renderRoot()
    const row = view.getByTestId('probe-row')
    expect(row.textContent).toBe(`for:${SID}`)
    row.click()
    expect(poked).toEqual([SID])
    await b.runtime.dispose()
  })
})

describe('registrant declaration injection', () => {
  it('runs a registrant before ui-tool and waits on the actual toolview declaration', async () => {
    const runtime = await SlotTestRuntime.create()
    runtime.ctx.provide('fileDrag', { actions: { prepare: async () => ({ start: () => true, release: () => {} }), reportFailure: () => {} }, read: () => undefined } satisfies import('@deepseek-ai/cordis').Context['fileDrag'])
    runtime.remote.provideNamespaces({
      session: {
        openWorkspacePath: vi.fn(async () => ({ ok: true, value: { opened: true } })),
      },
    })
    runtime.ctx.provide('configForms', { get: () => stubConfigForm().scope } as never)
    runtime.ctx.provide('connection', { state: createSnapshotStore('connected') } as never)
    runtime.ctx.provide('layout', { openDetails: vi.fn(), closeDetails: vi.fn() })
    runtime.ctx.provide('sidebarRight', { openResource: vi.fn() } as never)
    runtime.ctx.provide('uiWorkspace', {
      openWorkspace: vi.fn(async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => {
        beforeOpen(SID)
      }),
      openSession: vi.fn(),
    } as never)
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
    await runtime.mount({ inject: [...injectMenus], apply: applyMenus }, syncedConfig({ resolutionTimeoutMs: 1000 }))
    await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)

    // Third-party posture, mounted BEFORE ui-conversation. Plugin apply runs,
    // while slots.inject waits for the declaration itself.
    let applyRuns = 0
    const registrantApply = (registrantCtx: typeof runtime.ctx): void => {
      applyRuns += 1
      registrantCtx.slots.inject('tool.call.toolview', () => registrantCtx.slots.register(
        { name: 'tool.call.toolview', key: 'late' }, () => null))
    }
    const late = runtime.ctx.plugin({
      name: 'late-registrant',
      inject: ['slots'],
      apply: registrantApply,
    })
    await Promise.resolve()
    await late.await()
    expect(applyRuns).toBe(1)
    expect(runtime.slots.entries('tool.call.toolview')).toHaveLength(0)

    // Mounting the package declares the slot and activates the waiting entry.
    await runtime.mount({ inject: [...injectConversation], apply: applyConversation }, syncedConfig({ busyEnter: 'queue', maxConcurrentFileUploads: 2 }))
    await runtime.mount({ inject: [...injectChat], apply: applyChat })
    await runtime.mount({ inject: [...injectTool], apply: applyTool })
    expect(runtime.slots.entries('tool.call.toolview').map(e => e.options.key))
      .toEqual(expect.arrayContaining(['bash', 'late']))
    await runtime.dispose()
  })
})
