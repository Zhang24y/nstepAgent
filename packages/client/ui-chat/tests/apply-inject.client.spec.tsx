import { syncedConfig } from '@deepseek-ai/dsh-client-test-runtime'
import type { AssistantNodeInjected } from '../src/client/chat/AssistantNodeView.tsx'
import { apply as applyMenus, inject as injectMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
// @vitest-environment jsdom
/** Chat inject factories exercised over independently mounted Conversation and Chat plugins. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, vi } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ISession, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import {
  SlotTestRuntime, stubConfigForm, usePinnedBrowserLanguages,
} from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionBehaviorOverrides } from '@deepseek-ai/dsh-client-test-runtime'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import {
  apply as applyConversation, inject as injectConversation,
  type GroupKey,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  apply as applyChat, inject as injectChat, type ChatFlowDataInjected, type ChatViewInjected,
} from '@deepseek-ai/dsh-client-ui-chat/client'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { createChatStore } from '../src/client/stores.ts'
import { CHAT_SETTINGS_NAMESPACE, type ChatSettings } from '../src/chat-settings.ts'
import type { TranscriptViewRowInjected } from '../src/client/settings/TranscriptViewRow.tsx'

usePinnedBrowserLanguages('zh-CN')

const ROOT = 'root-1' as SessionId
const ATTACHMENT = {
  attachmentId: brandString<AttachmentId>('image-1'),
  mediaType: 'image/png',
  bytes: 1,
  width: 1,
  height: 1,
} as const

type ChatInstance = ReturnType<ReturnType<typeof createChatStore>['create']>
type ChatActions = ChatInstance['actions']

function sessionFakeFor() {
  return {
    loadOlder: vi.fn<ISession['loadOlder']>(() => Promise.resolve()),
    consumeOlder: vi.fn<ISession['consumeOlder']>(() => true),
    loadThrough: vi.fn<ISession['loadThrough']>(() => Promise.resolve()),
    readAttachment: vi.fn<ISession['readAttachment']>(() => Promise.resolve({
      ok: true,
      value: { attachment: ATTACHMENT, data: Uint8Array.of(1) },
    })),
    prompt: vi.fn<ISession['prompt']>(() => Promise.resolve({ ok: true, value: { accepted: true } })),
    cancel: vi.fn<ISession['cancel']>(() => Promise.resolve({ ok: true, value: { accepted: true } })),
  } satisfies SessionBehaviorOverrides
}

async function bench(initialSettings?: ChatSettings, withProcessGroups = true) {
  const runtime = await SlotTestRuntime.create()
  const chatSettings = stubConfigForm<ChatSettings>()
  if (initialSettings !== undefined) chatSettings.publish({ value: initialSettings })
  runtime.ctx.provide('configForms', {
    get: (id: string) => id === CHAT_SETTINGS_NAMESPACE ? chatSettings.scope : stubConfigForm().scope,
  } as never)
  const layout = { closeRightbar: vi.fn(), openRightbar: vi.fn() }
  runtime.ctx.provide('connection', { state: createSnapshotStore('connected') } as never)
  runtime.ctx.provide('fileDrag', { actions: fileDrag, read: () => undefined })
  runtime.ctx.provide('layout', layout as never)
  const sidebarRight = {
    openResource: vi.fn<typeof runtime.ctx.sidebarRight.openResource>(),
    openTab: vi.fn<(kind: string, options?: unknown) => void>(),
  }
  runtime.ctx.provide('sidebarRight', sidebarRight as never)
  runtime.ctx.provide('resources', { register: vi.fn(() => () => {}) } as never)
  const openWorkspacePath = vi.fn<ClientRemote['session']['openWorkspacePath']>(
    () => Promise.resolve({ ok: true, value: { opened: true } }),
  )
  runtime.remote.provideNamespaces({ session: { openWorkspacePath, events: vi.fn() } })
  const openSession = vi.fn<(id: SessionId) => void>()
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: vi.fn(async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => {
      beforeOpen(ROOT)
      openSession(ROOT)
    }),
    openSession,
    forkSession: (sessionId: SessionId, options: { atSeq: number }) =>
      runtime.sessions.fork({ sessionId, atSeq: options.atSeq, increaseTitle: true }),
  } as never)
  const session = sessionFakeFor()
  await runtime.sessions.add({
    id: ROOT,
    summary: { title: 'R', displayTitle: 'R', cwd: '/proj' },
    session,
  })
  const rootReference = runtime.sessions.retain(ROOT)
  await rootReference.ready
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await runtime.mount({ inject: [...injectMenus], apply: applyMenus }, syncedConfig({ resolutionTimeoutMs: 1000 }))
  await runtime.root.declare({
    'main': { kind: 'keyed', scope: 'root' },
    'settings.general.group.interaction.item': { kind: 'list', scope: 'root' },
    'settings.general.group.display.item': { kind: 'list', scope: 'root' },
  }, (_props: { renderSlot?: unknown }) => null)
  await runtime.mount({ inject: [...injectConversation], apply: applyConversation }, syncedConfig({ busyEnter: 'queue', maxConcurrentFileUploads: 2 }))
  const registerGroups = withProcessGroups ? undefined
    : vi.spyOn(runtime.ctx.uiConversation.groups, 'register').mockImplementation(() => () => {})
  const chat = await runtime.mount({ inject: [...injectChat], apply: applyChat })
  registerGroups?.mockRestore()
  runtime.renderRoot()

  const chatViewApi = (reference: SessionReference) => {
    const id = reference.sessionId
    const entry = runtime.slots.entries('conversation.view')[0]!
    const instance = runtime.storeOf('conversation.view', reference) as ChatInstance
    const injected = (entry.inject as unknown as (
      sessionId: SessionId,
      actions: ChatActions,
    ) => ChatViewInjected)(id, instance.actions)
    return { instance, injected }
  }
  const chatFlowApi = (reference: SessionReference) => {
    const entry = runtime.slots.entries('conversation.chat.flow')[0]!
    const instance = runtime.storeOf('conversation.chat.flow', reference) as ChatInstance
    const injectFlow = entry.inject as (sessionId: SessionId) => ChatFlowDataInjected
    return { instance, injected: injectFlow(reference.sessionId) }
  }
  return {
    runtime, chat, chatSettings,
    layout, openWorkspacePath, sidebarRight, session, chatViewApi, chatFlowApi, rootReference, openSession,
  }
}

describe('Chat inject API', () => {
  it('routes text gestures from each Chat view to the registered consumer with its own Session', async () => {
    const b = await bench()
    try {
      const secondId = await b.runtime.sessions.add({ id: 'second-chat' })
      using secondReference = b.runtime.sessions.retain(secondId)
      await secondReference.ready
      const first = b.chatViewApi(b.rootReference).injected
      const second = b.chatViewApi(secondReference).injected
      const received: { sessionId: SessionId; text: string | null }[] = []
      const dispose = b.runtime.ctx.uiConversation.interactions.register({
        id: 'selection-menu',
        onInteraction(request) {
          received.push({ sessionId: request.sessionId, text: request.readText() })
          if (request.trigger !== 'contextmenu') return
          request.preventDefault()
          request.open()
        },
      })
      expect(first.hooks.interactionIds.getSnapshot()).toEqual(['selection-menu'])
      expect(second.hooks.interactionIds.getSnapshot()).toEqual(['selection-menu'])
      const nativeMenu = vi.fn()
      expect(first.dispatchInteraction({
        trigger: 'selection', hasSelection: true, readText: () => 'first selection', preventDefault: nativeMenu,
      })).toBeNull()
      expect(nativeMenu).not.toHaveBeenCalled()
      const contextMenu = {
        trigger: 'contextmenu' as const, hasSelection: true,
        readText: () => 'second selection', preventDefault: nativeMenu,
      }
      expect(second.dispatchInteraction(contextMenu)).toBe('selection-menu')
      expect(nativeMenu).toHaveBeenCalledOnce()
      expect(received).toEqual([
        { sessionId: ROOT, text: 'first selection' },
        { sessionId: secondId, text: 'second selection' },
      ])
      dispose()
      expect(first.hooks.interactionIds.getSnapshot()).toEqual([])
      expect(second.dispatchInteraction(contextMenu)).toBeNull()
      expect(nativeMenu).toHaveBeenCalledOnce()
    } finally {
      await b.runtime.dispose()
    }
  })

  it('projects independent Settings choices and saves timing to Host settings', async () => {
    const b = await bench()
    try {
      const row = b.runtime.slots.entries('settings.general.group.display.item')
        .find(entry => entry.options.id === 'transcript-view')!
      const preference = row.inject!()
      const setCollapseTiming = preference.setCollapseTiming as TranscriptViewRowInjected['setCollapseTiming']
      const { injected } = b.chatViewApi(b.rootReference)
      const presentation = injected.hooks.presentation
      expect(presentation.getSnapshot()).toMatchObject({ mode: 'detailed', collapseTiming: 'completion' })
      setCollapseTiming('next-input')
      expect(presentation.getSnapshot()).toMatchObject({ mode: 'detailed', collapseTiming: 'next-input' })
      expect(b.chatSettings.set).toHaveBeenCalledWith('collapseTiming', 'next-input')
      b.chatSettings.publish({ status: 'ready', value: { transcriptView: 'standard', collapseTiming: 'next-input' }, revision: 1, writable: true })
      expect(presentation.getSnapshot()).toMatchObject({ mode: 'standard', collapseTiming: 'next-input' })
      setCollapseTiming('completion')
      expect(presentation.getSnapshot()).toMatchObject({ mode: 'standard', collapseTiming: 'completion' })
      expect(b.chatSettings.set).toHaveBeenLastCalledWith('collapseTiming', 'completion')
      const setFoldedReplies = preference.setFoldedReplies as TranscriptViewRowInjected['setFoldedReplies']
      expect(presentation.getSnapshot()).toMatchObject({ foldedReplies: 'all' })
      setFoldedReplies('final')
      expect(presentation.getSnapshot()).toMatchObject({ mode: 'standard', collapseTiming: 'completion', foldedReplies: 'final' })
      expect(b.chatSettings.set).toHaveBeenLastCalledWith('foldedReplies', 'final')
      expect(b.session.prompt).not.toHaveBeenCalled()
      expect(b.session.cancel).not.toHaveBeenCalled()
    } finally {
      await b.runtime.dispose()
    }
  })

  it('resolves keyed Group sources across registration, activation, and removal', async () => {
    const b = await bench(undefined, false)
    try {
      const { injected } = b.chatFlowApi(b.rootReference)
      const key = 'injected-group' as GroupKey
      expect(injected.keyedHooks.chatGroup(key)).toBeUndefined()
      const conversation = b.runtime.ctx.uiConversation
      const remove = conversation.groups.register({
        kind: 'test-group', target: 'chat',
        create: () => null,
        update: () => null,
        buildGroups: () => ({
          entries: [{ kind: 'group', key }],
          groups: { kind: 'replace', snapshots: [{
            key, data: { turn: 1, closed: true, summary: { counts: [], running: undefined, runningDetail: '' } }, members: [],
          }] },
        }),
      })
      await Promise.resolve()
      conversation.binding(b.rootReference.binding).activate('chat')
      const source = injected.keyedHooks.chatGroup(key)
      expect(source?.getSnapshot()?.data.turn).toBe(1)
      expect(injected.keyedHooks.chatGroup(key)).toBe(source)
      remove()
      await Promise.resolve()
      expect(source?.getSnapshot()).toBeUndefined()
      expect(injected.keyedHooks.chatGroup(key)).toBeUndefined()
    } finally {
      await b.runtime.dispose()
    }
  })

  it('loads older history and forks through Workspace navigation', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(b.rootReference)
    injected.loadOlder()
    expect(b.session.loadOlder).toHaveBeenCalledExactlyOnceWith({ deferConsumption: true })
    expect(injected.consumeOlder()).toBe(true)
    expect(b.session.consumeOlder).toHaveBeenCalledOnce()

    void injected.loadThrough(SessionSeq(42))
    expect(b.session.loadThrough).toHaveBeenCalledWith(42)

    injected.forkAt(17)
    await vi.waitFor(() => {
      expect(b.openSession).toHaveBeenCalledWith(ROOT)
    })
    expect(b.runtime.sessions.calls).toContainEqual({
      method: 'fork', args: [{ sessionId: ROOT, atSeq: 17, increaseTitle: true }],
    })

    const fork = vi.spyOn(b.runtime.sessions, 'fork').mockRejectedValueOnce(new Error('fork failed'))
    injected.forkAt(18)
    await vi.waitFor(() => {
      expect(fork).toHaveBeenCalledWith({
        sessionId: ROOT, atSeq: 18, increaseTitle: true,
      })
    })
    await b.runtime.dispose()
  })

  it('addresses file paths under the Session\'s scope and opens them in the right Sidebar', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(b.rootReference)
    await injected.openFile('src/a.ts')
    // Files stay in the product: a relative path is handed to the Sidebar as an
    // address under this session's scope, not to a desktop opener. The address
    // carries the path joined to the Session's directory.
    expect(b.sidebarRight.openResource).toHaveBeenCalledWith('dsh-resource://file/session/root-1//proj/src/a.ts')
    expect(b.openWorkspacePath).not.toHaveBeenCalled()

    // The absolute spelling of the same file is the same address, so the Sidebar reuses its tab.
    await injected.openFile('/proj/src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/src/a.ts')

    // A name a URL would otherwise mangle survives the round trip.
    await injected.openFile('src/a b#c.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/src/a%20b%23c.ts')

    // A line travels as the `file` type's navigation parameter, not in the address.
    await injected.openFile('src/a.ts', { line: 7 })
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/src/a.ts')
    await b.runtime.dispose()
  })

  it('resolves relative file paths against the Session\'s current working directory', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(b.rootReference)
    vi.spyOn(b.runtime.ctx.contextMenus, 'open')
    await b.runtime.sessions.setProjection(ROOT, 'workingDirectory', '/proj/.agents/worktrees/w')
    // The address carries the path joined to the directory the Session works in at the click.
    await injected.openFile('src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/.agents/worktrees/w/src/a.ts')
    expect(injected.resolveFilePath('src/a.ts')).toBe('/proj/.agents/worktrees/w/src/a.ts')
    await b.runtime.sessions.setProjection(ROOT, 'workingDirectory', null)
    expect(injected.resolveFilePath('file.ts')).toBe('/proj/file.ts')
    await b.runtime.sessions.setProjection(ROOT, 'workingDirectory', '/proj/.agents/worktrees/w')

    // A leading `./` names the same file, so the Sidebar reuses its tab.
    await injected.openFile('./src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/.agents/worktrees/w/src/a.ts')

    // An absolute path keeps naming its file, inside the Session's directory or outside it.
    await injected.openFile('/proj/src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/src/a.ts')
    await b.runtime.sessions.setProjection(ROOT, 'workingDirectory', '/elsewhere')
    await injected.openFile('/proj/.agents/worktrees/w/src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//proj/.agents/worktrees/w/src/a.ts')
    // A relative path follows the directory the Session works in at the click.
    await injected.openFile('src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-1//elsewhere/src/a.ts')
    await b.runtime.dispose()
  })

  it('opens message HTTP(S) links in a new tab of the browser', async () => {
    const b = await bench()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      const { injected } = b.chatViewApi(b.rootReference)
      injected.openExternalLink('http://example.test/path')
      injected.openExternalLink('https://example.test/path')
      expect(open.mock.calls).toEqual([
        ['http://example.test/path', '_blank', 'noopener,noreferrer'],
        ['https://example.test/path', '_blank', 'noopener,noreferrer'],
      ])
      expect(b.sidebarRight.openTab).not.toHaveBeenCalled()
    } finally {
      open.mockRestore()
      await b.runtime.dispose()
    }
  })

  it('leaves skill preview injection to the skill reference owner', async () => {
    const b = await bench()
    try {
      const { injected } = b.chatViewApi(b.rootReference)
      expect(injected).not.toHaveProperty('openSkill')
    } finally {
      await b.runtime.dispose()
    }
  })

  it('keeps a relative path under the Session without a cwd, and addresses a path outside the workspace absolutely', async () => {
    const b = await bench()
    const NO_CWD = 'root-2' as SessionId
    await b.runtime.sessions.add({
      id: NO_CWD,
      summary: { title: 'N', displayTitle: 'N' },
      session: sessionFakeFor(),
    })
    using reference = b.runtime.sessions.retain(NO_CWD)
    const { injected } = b.chatViewApi(reference)
    // The Host resolves the relative path against the root it holds for the
    // Session; the Client need not know it.
    await injected.openFile('src/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenCalledWith('dsh-resource://file/session/root-2/src/a.ts')
    // An absolute path outside every known root still names its Session.
    await injected.openFile('/abs/a.ts')
    expect(b.sidebarRight.openResource).toHaveBeenLastCalledWith('dsh-resource://file/session/root-2//abs/a.ts')
    await b.runtime.dispose()
  })

  it('fails loud when a Chat View inject resolves no Session', async () => {
    const b = await bench()
    const entry = b.runtime.slots.entries('conversation.view')[0]!
    const injectView = entry.inject as unknown as (
      sessionId: SessionId,
      actions: ChatActions,
    ) => ChatViewInjected
    expect(() => injectView('never-listed' as SessionId, {} as ChatActions))
      .toThrow(/unknown session/)
    const flowEntry = b.runtime.slots.entries('conversation.chat.flow')[0]!
    const injectFlow = flowEntry.inject as (sessionId: SessionId) => ChatFlowDataInjected
    expect(() => injectFlow('never-listed' as SessionId)).toThrow(/unknown session/)
    await b.runtime.dispose()
  })

  it('owns image loading, scroll memory, and optional closing-file mentions', async () => {
    const b = await bench()
    const { injected } = b.chatViewApi(b.rootReference)
    const owner = {} as never

    const flow = b.chatFlowApi(b.rootReference)
    expect(flow.instance).toBe(b.chatViewApi(b.rootReference).instance)
    expect(flow.injected.keyedHooks.chatNode('missing')).toBe(injected.keyedHooks.chatNode('missing'))
    expect(flow.injected.keyedHooks.chatNodeProcess('missing')).toBe(injected.keyedHooks.chatNodeProcess('missing'))
    expect(flow.injected.keyedHooks.chatNodeBottom('missing')).toBe(injected.keyedHooks.chatNodeBottom('missing'))
    expect(flow.injected.hooks.connectionState).toBe((b.runtime.ctx.get('connection') as ConnectionHandle).state)
    expect(flow.injected.hooks.presentation).toBe(injected.hooks.presentation)

    const entry = b.runtime.slots.entries('conversation.chat.node').find(entry => entry.options.key === 'assistant-step')!
    const assistant = entry.inject!(ROOT as never)
    const fileMentions = assistant.fileMentions as AssistantNodeInjected['fileMentions']
    const getFileTriggerProps = vi.fn(() => ({}))
    expect(fileMentions(owner, getFileTriggerProps)).toBeUndefined()
    const mentions = { resolve: vi.fn() } as never
    const forClosing = vi.fn(() => mentions)
    b.runtime.ctx.provide('chatFileMentions', { forClosing } as never)
    expect(fileMentions(owner, getFileTriggerProps)).toBe(mentions)
    expect(forClosing).toHaveBeenCalledWith(owner, ROOT, getFileTriggerProps)

    expect(injected.chatScroll.read()).toBeNull()
    const position = { anchorKey: 'node-1', anchorTop: 4, scrollTop: 12 }
    injected.chatScroll.save(position)
    expect(injected.chatScroll.read()).toEqual(position)
    injected.chatScroll.save(null)
    expect(injected.chatScroll.read()).toBeNull()
    await b.runtime.dispose()
  })
})

const fileDrag = { prepare: vi.fn(async () => ({ start: () => true, release: () => {} })), reportFailure: vi.fn() }
