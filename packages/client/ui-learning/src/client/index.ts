/**
 * Learning surfaces plugin, browser half. One learning model follows the backend's learning state
 * and carries every write; its registrations show it: the Today page and the Goal page in the
 * frame's main column, their rows in the sidebar's navigation, the recent-learning region in
 * place of the session browser, the learning status column in the frame's right column, the
 * product's brand, the learning data settings page, and the card each turn of a conversation
 * ends with. The product opens on the Today page.
 * Export discipline: packages/client/AGENTS.md.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the generated Remote API and `ctx.remote` through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: declares the `remoteAccess` Client service.
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the composer's seats, the conversation header's corner slot, and the placeholder chain.
import type { InputPlaceholderOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: the registry of the tool cards that stay in their turn.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: declares the `fileActions` Client service.
import type {} from '@deepseek-ai/dsh-client-ui-file-actions/client'
// Type-only: the card seat a Tool call is shown in.
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
// Type-only: the frame's `main` and `rightbar` slots and `ctx.layout`.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots) and the `learning` locale namespace.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the settings shell's slots.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the Models page's footer seat.
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
// Type-only: the sidebar shell's slots and their scroller hook.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: the Session root standard-props merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: declares the `uiWorkspace` Client service.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { LearningBrandMark, LearningBrandName } from './Brand.tsx'
import {
  InstructionCaption, LearningPlaceholder, LearningTurnProcess, Nothing, SHADOW, StepTailNote, isInstructionSource,
  type StepTailInjected,
} from './chrome.tsx'
import type { CardFace } from './card-board.ts'
import { DataSettings } from './DataSettings.tsx'
import { cardFace, learningFace } from './face.ts'
import { GoalPage } from './GoalPage.tsx'
import { en, ja, es, fr, de, ru, pt, zh, type LearningKey } from './locales.ts'
import { LearningCardView } from './LearningCard.tsx'
import { LearningModel } from './model.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { TODAY_PANEL, GOAL_PANEL, DATA_SECTION } from './panels.ts'
import { GoalIcon, TodayIcon } from './PanelIcons.tsx'
import { RecentLearning } from './RecentLearning.tsx'
import { LearningRightbar } from './Rightbar.tsx'
import { SettingsNoticeLink } from './SettingsNoticeLink.tsx'
import { StatusColumnToggle } from './StatusColumnToggle.tsx'
import { TodayPage } from './TodayPage.tsx'
import './product.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The learning surfaces' copy. */
    learning: LearningKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'learning'

/**
 * Required services: the slot registry, the frame's panel actions, the learning and session Remote
 * namespaces with their access answers, copy, session navigation, the conversations' send, the
 * chat's registry of the tool cards that stay in their turn, and file saving.
 */
export const inject = [
  'slots', 'layout', 'remote', 'remote.learning', 'remote.session', 'remoteAccess', 'locale', 'uiWorkspace', 'sessions', 'conversation',
  'chatTurnTools', 'fileActions',
]

/**
 * Register the learning surfaces.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => {
    document.body.setAttribute('data-nstep', '')
    return () => { document.body.removeAttribute('data-nstep') }
  }, 'ui-learning: product theme')
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-learning: dictionaries')
  const model = new LearningModel(ctx, {
    openSession: (sessionId) => {
      try {
        ctx.uiWorkspace.openSession(sessionId)
      } catch (error: unknown) {
        console.error('[learning] The conversation could not be opened:', error)
      }
    },
    send: async (sessionId, text) => {
      // Read the conversation face through the session scope's service store, as the composer's own controls do.
      const scoped = ctx.sessions.scope(sessionId)
      if (scoped === undefined) throw new Error(`learning: conversation "${String(sessionId)}" resolved no scope`)
      const conversation = scoped.get('conversation')
      if (conversation === undefined) throw new Error('learning: conversation service unavailable through the session scope')
      await conversation.send(text)
    },
    selectPanel: (panel) => { ctx.layout.selectPanel(panel) },
    showColumn: (track, fullscreen) => { ctx.layout.openRightbar(track, fullscreen) },
    hideColumn: () => { ctx.layout.closeRightbar() },
  })
  ctx.effect(() => model.follow(), 'ui-learning: follow the learning state')
  // A conversation is on screen while neither page fills the main column; the sidebar marks the row of it only then.
  ctx.effect(() => {
    const report = (): void => { model.reportConversation(ctx.layout.panelInfo.getSnapshot().activePanelId === null) }
    report()
    return ctx.layout.panelInfo.subscribe(report)
  }, 'ui-learning: follow the page on screen')
  const face = learningFace(model, ctx.fileActions)

  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: TODAY_PANEL, locale: NS, inject: () => face }, TodayPage)
    yield ctx.slots.register({ name: 'main', key: GOAL_PANEL, locale: NS, inject: () => face }, GoalPage)
    // Today is the page the product opens on: once its panel exists, the frame shows it.
    ctx.layout.selectPanel(TODAY_PANEL)
  })
  ctx.slots.inject('sidebar.panellist', function* () {
    yield ctx.slots.register({ name: 'sidebar.panellist', id: TODAY_PANEL, order: -20, locale: NS, label: () => t('nav.today') }, TodayIcon)
    yield ctx.slots.register({ name: 'sidebar.panellist', id: GOAL_PANEL, order: -10, locale: NS, label: () => t('nav.goal') }, GoalIcon)
  })
  // The session browser gives way to the learning conversations; a lower priority shadows its registration.
  ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register({
    name: 'sidebar.workspaces',
    priority: -10,
    locale: NS,
    inject: () => face,
  }, RecentLearning))
  // Both seats shadow the coding product's right Sidebar at a lower priority: the lowest one renders.
  ctx.slots.inject('rightbar', () => ctx.slots.register({
    name: 'rightbar', priority: -10, locale: NS, inject: () => face,
  }, LearningRightbar))
  ctx.slots.inject('conversation.session.header.corner', () => ctx.slots.register({
    name: 'conversation.session.header.corner', priority: -10, locale: NS, inject: () => face,
  }, StatusColumnToggle))
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark', locale: NS }, LearningBrandMark))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', locale: NS }, LearningBrandName))
  ctx.slots.inject('settings.notice', () => ctx.slots.register({
    name: 'settings.notice', locale: NS, inject: () => ({ reportOpenSettings: model.reportOpenSettings }),
  }, SettingsNoticeLink))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: DATA_SECTION, order: 30, label: () => t('data.nav'), locale: NS, inject: () => face,
  }, DataSettings))

  // A learning conversation keeps the editor and Send. The permission preset and the per-conversation
  // model selector are the coding product's; the model is set once, in Settings.
  for (const seat of ['conversation.input.permission', 'conversation.input.model'] as const) {
    ctx.slots.inject(seat, () => ctx.slots.register({ name: seat, priority: SHADOW }, Nothing))
  }
  // The conversation takes text only: the command menu and the typed-trigger menu would offer files,
  // compaction, a permission preset, and a per-conversation model, none of which a learner decides here.
  ctx.slots.inject('conversation.input.overlay', function* () {
    yield ctx.slots.register({ name: 'conversation.input.overlay', id: 'command-popup', priority: SHADOW }, Nothing)
    yield ctx.slots.register({ name: 'conversation.input.overlay', id: 'slash-menu', priority: SHADOW }, Nothing)
  })
  // The requests the product itself sends, to start, resume, or verify a step, are not the learner's
  // words: each of their bubbles says so above itself.
  ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
    name: 'conversation.chat.user.before',
    locale: NS,
    select: ({ source }: { readonly source: unknown }) => isInstructionSource(source) || null,
  }, InstructionCaption))
  // Token speed and cache readings under the composer are no measure of learning.
  ctx.slots.inject('conversation.composer.dock', function* () {
    yield ctx.slots.register({ name: 'conversation.composer.dock', id: 'activity', priority: SHADOW }, Nothing)
    yield ctx.slots.register({ name: 'conversation.composer.dock', id: 'usage', priority: SHADOW }, Nothing)
  })
  // A turn's process is the agent's own work: a turn that ended well leaves no row above its content, and
  // only a turn that was stopped, or failed, still says so.
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'turn-process', priority: SHADOW, locale: NS,
  }, LearningTurnProcess))
  // Under the last turn of a step's conversation: where the learner stands and the way on. A step that is over
  // leaves cards that still end with the step itself, and a step whose standards are all met is finished from
  // where its last card says so.
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'learning-step-tail', order: 10, locale: NS,
    inject: (): StepTailInjected => ({
      hooks: face.hooks, complete: face.complete, retryDecision: face.retryDecision, showToday: model.showToday, showGoal: model.showGoal,
    }),
  }, StepTailNote))
  // Each turn of a learning conversation ends with a card. It stays in the turn, outside the process
  // disclosure, and takes the learner's reply or answer where it stands.
  ctx.effect(() => ctx.chatTurnTools.keepInTurn('show_card'), 'ui-learning: the card stays in the turn')
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key: 'show_card', locale: NS,
    inject: (sessionId): CardFace => cardFace(model, sessionId),
  }, LearningCardView))
  // The placeholder names what to write in the conversation on screen instead of the coding product's
  // commands and references.
  ctx.slots.inject('conversation.input.placeholder', () => ctx.slots.register({
    name: 'conversation.input.placeholder', locale: NS,
    select: (owner: InputPlaceholderOwnerProps) => owner,
    inject: () => ({ hooks: face.hooks }),
  }, LearningPlaceholder))
  // Settings keep language, appearance, Enter behavior, shortcuts, the model, and the learning data.
  // How tool calls are displayed, the default permission, usage detail, and the installed version go.
  ctx.slots.inject('settings.general.group.display.item', function* () {
    for (const id of ['permission', 'transcript-view', 'performance-usage']) {
      yield ctx.slots.register({ name: 'settings.general.group.display.item', id, priority: SHADOW }, Nothing)
    }
  })
  ctx.slots.inject('settings.general.group.updates.item', () => ctx.slots.register({
    name: 'settings.general.group.updates.item', id: 'current-version', priority: SHADOW,
  }, Nothing))
  // Below the providers and their keys: which of their models the product uses.
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
    name: 'settings.models.footer', id: 'learning-model', order: 0, locale: NS,
    inject: () => ({ modelCatalog: face.modelCatalog, watchCatalog: face.watchCatalog, chooseModel: face.chooseModel }),
  }, ModelPicker))
}
