// @vitest-environment jsdom
/**
 * The learning surfaces plugin: which pages, regions, and rows it registers, which of the coding
 * product's controls it replaces, and what it adds to a learning conversation.
 */
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { BrowserFileActions } from '@deepseek-ai/dsh-client-ui-file-actions/src/client/files.ts'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import { apply as hostApply } from '../src/index.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Learning from '../src/client/index.ts'
import { LearningBrandMark, LearningBrandName } from '../src/client/Brand.tsx'
import { InstructionCaption, LearningPlaceholder, LearningTurnProcess, Nothing, SHADOW, StepTailNote } from '../src/client/chrome.tsx'
import { DataSettings } from '../src/client/DataSettings.tsx'
import type { CardFace } from '../src/client/card-board.ts'
import { GoalPage } from '../src/client/GoalPage.tsx'
import { LearningCardView } from '../src/client/LearningCard.tsx'
import { LicenseSettings } from '../src/client/LicenseSettings.tsx'
import { ModelPicker } from '../src/client/ModelPicker.tsx'
import { GoalIcon, TodayIcon } from '../src/client/PanelIcons.tsx'
import { RecentLearning } from '../src/client/RecentLearning.tsx'
import { LearningRightbar } from '../src/client/Rightbar.tsx'
import { SettingsNoticeLink } from '../src/client/SettingsNoticeLink.tsx'
import { StatusColumnToggle } from '../src/client/StatusColumnToggle.tsx'
import { TodayPage } from '../src/client/TodayPage.tsx'
import type { LearningInjected } from '../src/client/face.ts'
import { learningRemote, settle, t } from './bench.client.ts'

/** Every seat the plugin registers into, as its owner declares it. */
const SEATS = {
  'main': { kind: 'keyed', scope: 'root' }, 'rightbar': { kind: 'single', scope: 'root' },
  'sidebar.brand.mark': { kind: 'single', scope: 'root' }, 'sidebar.brand.name': { kind: 'single', scope: 'root' },
  'sidebar.workspaces': { kind: 'single', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' },
  'settings.notice': { kind: 'single', scope: 'root' }, 'settings.section': { kind: 'list', scope: 'root' },
  'settings.models.footer': { kind: 'list', scope: 'root' }, 'settings.general.group.display.item': { kind: 'list', scope: 'root' },
  'conversation.session.header.corner': { kind: 'single', scope: 'session' },
  'conversation.input.overlay': { kind: 'list', scope: 'session' }, 'conversation.chat.user.before': { kind: 'chain', scope: 'session' },
  'conversation.input.placeholder': { kind: 'chain', scope: 'session', inline: true },
  'tool.call.toolview': { kind: 'keyed', scope: 'session' }, 'conversation.chat.node': { kind: 'keyed', scope: 'session' },
  'conversation.chat.turnTail': { kind: 'list', scope: 'session' },
} as const

/** A mount of the plugin over a bare slot registry and a scripted backend. */
interface Mounted {
  readonly slots: SlotRegistry
  readonly learning: ReturnType<typeof learningRemote>
  readonly layout: {
    selectPanel: ReturnType<typeof vi.fn>
    openRightbar: ReturnType<typeof vi.fn>
    closeRightbar: ReturnType<typeof vi.fn>
    panelInfo: { getSnapshot: () => { activePanelId: string | null }; subscribe: (listener: () => void) => () => void }
    /** Put another page in the main column, as the frame would, and tell whoever listens. */
    show: (panelId: string | null) => void
    /** How many listeners the frame's page state has. */
    listenerCount: () => number
  }
  readonly uiWorkspace: { openSession: ReturnType<typeof vi.fn> }
  /** The session scopes: whether one exists, and what each resolves. */
  readonly sessions: { scope: ReturnType<typeof vi.fn> }
  /** The way a card's reply goes into a conversation. */
  readonly conversation: { send: ReturnType<typeof vi.fn> }
  readonly chatTurnTools: { keepInTurn: ReturnType<typeof vi.fn> }
  /** The frame's file saving, as a browser's. */
  readonly fileActions: BrowserFileActions
  readonly stopped: ReturnType<typeof vi.fn>
  readonly plugin: Fiber
}

const owners = new Set<Fiber>()
afterEach(async () => {
  for (const owner of owners) await owner.dispose()
  owners.clear()
  // A code draft an earlier test left in the browser would open the next test's card.
  localStorage.clear()
})

/** The plugin's one entry in a seat. */
function entry(mounted: Mounted, seat: string): StoredEntry {
  const entries = mounted.slots.entries(seat as never)
  const found = entries.find(item => item.component !== Nothing && item.select === undefined)
  if (found === undefined) throw new Error(`nothing of the learning plugin is registered in ${seat}`)
  return found
}

/** An entry as the specs compare it: its id, then its label, then its component. */
function shown(item: StoredEntry): [string | undefined, string | undefined, unknown] {
  return [item.options.id, resolveSlotLabel(item.options.label), item.component]
}

/** Mount the plugin over a bare slot registry and a scripted backend. */
async function mounted(): Promise<Mounted> {
  const root = new Context()
  let ctx: Context | undefined
  const owner = root.plugin((owned: Context) => { ctx = owned })
  owners.add(owner)
  await owner.await()
  if (ctx === undefined) throw new Error('the fixture owner did not activate')
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: SEATS } as never, () => null)
  const learning = learningRemote()
  learning.follow.mockImplementation(() => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }) }))
  new TestRemote(ctx, { learning, session: { modelCatalog: vi.fn(async () => ({ ok: true, value: {} })) } })
  const stopped = vi.fn()
  ctx.provide('remoteAccess', {
    whenAccess: (_endpoint: string, start: () => () => void) => {
      const stop = start()
      return () => { stopped(); stop() }
    },
  })
  ctx.provide('locale', new LocaleRuntime(ctx))
  // The frame's answer to which page fills the main column: Today until the test moves it.
  let activePanelId: string | null = 'today'
  const listeners = new Set<() => void>()
  const layout = {
    selectPanel: vi.fn(), openRightbar: vi.fn(), closeRightbar: vi.fn(),
    panelInfo: {
      getSnapshot: () => ({ activePanelId }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
    show: (panelId: string | null) => {
      activePanelId = panelId
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
  }
  ctx.provide('layout', layout)
  const uiWorkspace = { openSession: vi.fn() }
  ctx.provide('uiWorkspace', uiWorkspace)
  const conversation = { send: vi.fn(async () => {}) }
  ctx.provide('conversation', conversation)
  const sessions = { scope: vi.fn(() => ({ get: (name: string) => name === 'conversation' ? conversation : undefined })) }
  ctx.provide('sessions', sessions)
  const chatTurnTools = { keepInTurn: vi.fn(() => vi.fn()) }
  ctx.provide('chatTurnTools', chatTurnTools)
  const fileActions = new BrowserFileActions(undefined)
  ctx.provide('fileActions', fileActions)
  const plugin = ctx.plugin({ inject: Learning.inject, apply: Learning.apply })
  await plugin.await()
  return { slots, learning, layout, uiWorkspace, sessions, conversation, chatTurnTools, fileActions, stopped, plugin }
}

/**
 * Call a registration's inject face, as the renderer does before it renders the entry.
 * @param item - the registration.
 * @param sessionId - the conversation of a session-scoped seat.
 * @returns the face.
 */
function faceOf(item: StoredEntry, sessionId?: string): Record<string, unknown> {
  return (item.inject as (sessionId?: string) => Record<string, unknown>)(sessionId)
}

/** The learning callbacks and the learning hook a surface is handed. */
function injected(m: Mounted, seat: string): LearningInjected {
  return faceOf(entry(m, seat)) as never
}

describe('the learning surfaces plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares only the services it uses', () => {
    expect(Learning.inject).toEqual([
      'slots', 'layout', 'remote', 'remote.learning', 'remote.session', 'remoteAccess', 'locale', 'uiWorkspace', 'sessions', 'conversation',
      'chatTurnTools', 'fileActions',
    ])
  })

  it('marks the page as the learning product for exactly as long as it runs', async () => {
    const m = await mounted()
    expect(document.body.hasAttribute('data-nstep')).toBe(true)
    await m.plugin.dispose()
    expect(document.body.hasAttribute('data-nstep')).toBe(false)
  })

  it('tells the sidebar when a conversation fills the main column, and when a page covers it again', async () => {
    const m = await mounted()
    const view = (): unknown => injected(m, 'sidebar.workspaces').hooks.learning.getSnapshot().onConversation
    expect(view()).toBe(false)
    m.layout.show(null)
    expect(view()).toBe(true)
    m.layout.show('goal')
    expect(view()).toBe(false)
    // The plugin stops listening to the frame when it is disposed.
    expect(m.layout.listenerCount()).toBe(1)
    await m.plugin.dispose()
    expect(m.layout.listenerCount()).toBe(0)
  })

  it('opens on the Today page, and names the two pages in the sidebar', async () => {
    const m = await mounted()
    expect(m.layout.selectPanel).toHaveBeenCalledWith('today')
    const pages = m.slots.entries('sidebar.panellist')
    expect(pages.map(shown)).toEqual([['today', t('nav.today'), TodayIcon], ['goal', t('nav.goal'), GoalIcon]])
  })

  it('registers its pages and regions where the product shows them', async () => {
    const m = await mounted()
    const main = m.slots.entries('main')
    expect(main.map(page => [page.options.key, page.component])).toEqual([['today', TodayPage], ['goal', GoalPage]])
    const regions: readonly (readonly [string, unknown])[] = [
      ['sidebar.workspaces', RecentLearning], ['rightbar', LearningRightbar], ['conversation.session.header.corner', StatusColumnToggle],
      ['sidebar.brand.mark', LearningBrandMark], ['sidebar.brand.name', LearningBrandName],
    ]
    for (const [seat, component] of regions) expect(entry(m, seat).component, seat).toBe(component)
    // Both seats shadow the coding product's own occupant: the lower priority is the one that renders.
    expect(m.slots.entries('sidebar.workspaces')[0]?.options.priority).toBe(-10)
    expect(m.slots.entries('rightbar')[0]?.options.priority).toBe(-10)
    // The data settings page sits among the settings sections under its own name; the licenses page comes last.
    const sections = m.slots.entries('settings.section')
    expect(sections.map(shown)).toEqual([
      ['learning-data', t('data.nav'), DataSettings], ['licenses', t('licenses.nav'), LicenseSettings],
    ])
    expect(sections[1]?.options.order).toBe(40)
    // The licenses page shows the repository's own documents: it is handed nothing of the learning state.
    expect(sections[1]?.inject).toBeUndefined()
    // Every learning surface is handed the same callbacks.
    const face = faceOf(entry(m, 'rightbar'))
    expect(face).toBe(faceOf(entry(m, 'sidebar.workspaces')))
    expect(face).toBe(faceOf(entry(m, 'conversation.session.header.corner')))
    expect(Object.keys(face)).toEqual(expect.arrayContaining([
      'hooks', 'say', 'start', 'complete', 'retryDecision', 'pauseGoal', 'clearData', 'chooseModel', 'openSession', 'openSettings', 'presentColumn',
    ]))
  })

  it('reports a conversation that could not be opened, and stops following the learning state when it is disposed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const m = await mounted()
    m.uiWorkspace.openSession.mockImplementationOnce(() => { throw new Error('no such conversation') })
    const open = faceOf(entry(m, 'main')).openSession as (sessionId: string) => void
    open('session-42')
    expect(m.uiWorkspace.openSession).toHaveBeenCalledWith('session-42')
    expect(error).toHaveBeenCalledWith('[learning] The conversation could not be opened:', expect.any(Error))
    error.mockRestore()
    expect(m.stopped).not.toHaveBeenCalled()
    await m.plugin.dispose()
    expect(m.stopped).toHaveBeenCalledOnce()
  })

  it('moves the learner through the frame’s own actions', async () => {
    const m = await mounted()
    const face = injected(m, 'rightbar')
    face.showToday()
    face.showGoal()
    // The panel the product opened on comes first.
    expect(m.layout.selectPanel.mock.calls).toEqual([['today'], ['today'], ['goal']])
    face.presentColumn({ shown: true, track: true, fullscreen: false })
    face.presentColumn({ shown: true, track: false, fullscreen: true })
    face.presentColumn({ shown: false, track: false, fullscreen: false })
    expect(m.layout.openRightbar.mock.calls).toEqual([[true, false], [false, true]])
    expect(m.layout.closeRightbar).toHaveBeenCalledOnce()
  })

  it('hands the Goal page and the data settings page the same callbacks', async () => {
    const m = await mounted()
    const goal = m.slots.entries('main').find(item => item.options.key === 'goal')
    expect(goal && faceOf(goal)).toBe(faceOf(entry(m, 'rightbar')))
    const data = m.slots.entries('settings.section').find(item => item.options.id === 'learning-data')
    expect(data && faceOf(data)).toBe(faceOf(entry(m, 'rightbar')))
  })

  it('gives the learning model the way the settings shell opens a section', async () => {
    const m = await mounted()
    const link = entry(m, 'settings.notice')
    expect(link.component).toBe(SettingsNoticeLink)
    expect(Object.keys(faceOf(link))).toEqual(['reportOpenSettings'])
    expect(typeof faceOf(entry(m, 'settings.models.footer')).chooseModel).toBe('function')
    expect(entry(m, 'settings.models.footer').component).toBe(ModelPicker)
  })

  it('takes the place of the coding product’s controls in a learning conversation and in Settings', async () => {
    const m = await mounted()
    const shadowed: readonly (readonly [string, string | undefined])[] = [
      ['conversation.input.overlay', 'slash-menu'],
      ['settings.general.group.display.item', 'transcript-view'],
    ]
    for (const [seat, id] of shadowed) {
      const occupant = m.slots.entries(seat as never).find(item => item.options.id === id && item.component === Nothing)
      expect(occupant?.options.priority, `${seat} ${id ?? ''}`).toBe(SHADOW)
    }
  })

  it('says above a request the product itself sent that the learner did not type it', async () => {
    const m = await mounted()
    const caption = m.slots.entries('conversation.chat.user.before').find(item => item.component === InstructionCaption)
    if (caption?.select === undefined) throw new Error('the caption is not registered')
    const select = caption.select as (owner: { source: unknown }) => unknown
    expect(select({ source: { kind: 'nstep-learning', form: 'instructions' } })).toBe(true)
    expect(select({ source: { kind: 'user' } })).toBeNull()
  })

  it('takes the place of the row above a finished turn', async () => {
    const m = await mounted()
    const row = m.slots.entries('conversation.chat.node').find(item => item.options.key === 'turn-process')
    expect(row?.component).toBe(LearningTurnProcess)
    expect(row?.options.priority).toBe(SHADOW)
  })

  it('adds a note under the last turn of a step’s conversation', async () => {
    const m = await mounted()
    const note = m.slots.entries('conversation.chat.turnTail').find(item => item.component === StepTailNote)
    expect(note?.options.id).toBe('learning-step-tail')
    // The note reads the learning state, finishes the step, chooses and starts the next step, confirms or declines a
    // change of the goal, asks for the next step again, and leads to the Today page and to the goal's.
    const injected = note?.inject?.() as Record<string, unknown>
    expect(Object.keys(injected).sort())
      .toEqual(['arrival', 'chooseStep', 'complete', 'confirmGoal', 'declineGoal', 'hooks', 'retryDecision', 'showGoal', 'showToday', 'start'])
  })

  it('keeps its card in the turn for exactly as long as it runs', async () => {
    const m = await mounted()
    // The chat plugin folds tool calls into the process disclosure unless their card is named here.
    expect(m.chatTurnTools.keepInTurn.mock.calls).toEqual([['show_card']])
    const release = m.chatTurnTools.keepInTurn.mock.results[0]?.value as ReturnType<typeof vi.fn>
    expect(release).not.toHaveBeenCalled()
    await m.plugin.dispose()
    expect(release).toHaveBeenCalledOnce()
  })

  it('shows the card of each turn in the conversation’s tool view seat, with the writes of its conversation', async () => {
    const m = await mounted()
    const card = m.slots.entries('tool.call.toolview').find(item => item.options.key === 'show_card')
    if (card === undefined) throw new Error('the card view is not registered')
    expect(card.component).toBe(LearningCardView)
    const face: CardFace = faceOf(card, 'session-42') as never
    const board = face.hooks.cards
    const again: CardFace = faceOf(card, 'session-42') as never
    expect(again.hooks.cards).toBe(board)
    // Each conversation has a board of its own, which reads the answers the backend kept for it once.
    const elsewhere: CardFace = faceOf(card, 'session-9') as never
    expect(elsewhere.hooks.cards).not.toBe(board)
    await settle()
    expect(m.learning.cardAnswers.mock.calls).toEqual([['session-42'], ['session-9']])
    face.see(30, false)
    face.see(20, true)
    expect(board.getSnapshot()).toMatchObject({ latest: 30, shown: 20 })
    face.reply('call-1', '继续')
    await settle()
    expect(m.sessions.scope).toHaveBeenCalledWith('session-42')
    expect(m.conversation.send).toHaveBeenCalledExactlyOnceWith('继续')
    expect(board.getSnapshot().sent.get('call-1')).toBe('继续')
    face.answer('call-2', '竹子')
    await settle()
    expect(m.learning.answerCard).toHaveBeenCalledWith('call-2', '竹子')
    expect(board.getSnapshot().answers.get('call-2')).toMatchObject({ answer: '竹子', correct: true })
    expect(board.getSnapshot().busy.size).toBe(0)
    // What the learner writes on a code card stays with the conversation; the backend runs it and takes the hand-in.
    face.keep('call-3', 'print(1)')
    expect(face.written('call-3')).toBe('print(1)')
    expect(face.written('call-4')).toBeUndefined()
    // The face hands off and returns; the writes land a moment later.
    face.run('call-3', 'print(1)')
    await settle()
    expect(m.learning.runCode).toHaveBeenCalledWith('call-3', 'print(1)')
    face.handIn('call-3')
    await settle()
    expect(m.learning.submitCode).toHaveBeenCalledWith('call-3')
  })

  it('reports a card whose reply found no conversation to go into, and leaves the card to take input again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const m = await mounted()
    const card = m.slots.entries('tool.call.toolview').find(item => item.options.key === 'show_card')
    if (card === undefined) throw new Error('the card view is not registered')
    const face: CardFace = faceOf(card, 'session-42') as never
    // A conversation that was removed, and a scope that carries no conversation service.
    m.sessions.scope.mockReturnValueOnce(undefined)
    face.reply('call-1', '继续')
    await settle()
    m.sessions.scope.mockReturnValueOnce({ get: () => undefined })
    face.reply('call-2', '继续')
    await settle()
    expect(error).toHaveBeenCalledWith(
      '[learning] The reply could not be sent:', expect.objectContaining({ message: expect.stringContaining('resolved no scope') as string }),
    )
    expect(error).toHaveBeenCalledWith(
      '[learning] The reply could not be sent:', expect.objectContaining({ message: expect.stringContaining('service unavailable') as string }),
    )
    error.mockRestore()
    expect(face.hooks.cards.getSnapshot().failed).toEqual(new Set(['call-1', 'call-2']))
  })

  it('names what to write in the conversation on screen', async () => {
    const m = await mounted()
    const placeholder = m.slots.entries('conversation.input.placeholder').find(item => item.component === LearningPlaceholder)
    if (placeholder?.select === undefined) throw new Error('the placeholder is not registered')
    const owner = { sessionId: 'session-42' }
    expect((placeholder.select as (value: unknown) => unknown)(owner)).toBe(owner)
    expect(faceOf(placeholder)).toHaveProperty('hooks.learning')
  })
})
