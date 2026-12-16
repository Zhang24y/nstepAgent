/**
 * The learning state as every page reads it, the writes they make, and the cards of their conversations.
 * React-free: the pages reach it through the `useLearning` hook the renderer binds to this observable,
 * and each card through the board of its conversation.
 */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the stream carrier and its reconnection handling.
import { RemoteSnapshotStream, type RemoteStreamCarrierFailure } from '@deepseek-ai/dsh-api-gateway/client'
// Type-only: declares the `remoteAccess` Client service.
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
// Type-only: pulls the generated `learning` Remote namespace into `ctx.remote`.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: the `session` Remote namespace and the model catalog it returns.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type {
  ActionId, CardId, CompleteResult, GapFlagId, LearningBaselineFrame, LearningCardAnswer, LearningChangedFrame, LearningExport,
  LearningFrame, LearningGoalHistory, LearningPreferences, LearningSnapshot, LearningStepSize,
} from '@deepseek-ai/dsh-learning/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CardBoard } from './card-board.ts'
import { forgetCodeDrafts, forgetCodeDraftsOf, storedCodeDrafts } from './code-drafts.ts'
import { GOAL_PANEL, TODAY_PANEL } from './panels.ts'
import { line } from './present.ts'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'

/** Whether the learning state on screen follows the backend. */
export type LearningConnection = 'connecting' | 'live' | 'offline'

/** The Remote namespace as far as the finished goals go: the read is optional, as a Host built before it has none. */
interface PastGoalsSource {
  pastGoals?(): Promise<RemoteResult<LearningGoalHistory[]>>
}

/** A request that failed, as the pages word it. */
export interface LearningNotice {
  readonly message: string
}

/** Why the Host did not forget the conversations it was asked to: the code of its refusal, how many it kept, and its own words. */
export interface DeletionRefusal {
  readonly code: string
  /** How many conversations stayed listed. */
  readonly kept: number
  readonly message: string
}

/** What the pages read. A new object is published only when something in it changed. */
export interface LearningView {
  readonly connection: LearningConnection
  /** Null until the first snapshot arrives. */
  readonly snapshot: LearningSnapshot | null
  /** Requests in flight; a page disables its buttons while any is. */
  readonly pending: number
  /** The request that failed last; cleared by the next success and by `dismissNotice`. */
  readonly notice: LearningNotice | null
  /** Whether the frame has room to dock the status column beside the conversation; the column reports it. */
  readonly dockable: boolean
  /** Whether the status column is open over the conversation, for frames too narrow to dock it. */
  readonly overlayOpen: boolean
  /** Whether a conversation fills the main column, as against the Today page and the Goal page. */
  readonly onConversation: boolean
}

/** How the frame shows the learning status column. */
export interface StatusColumnPresentation {
  /** Whether the column is on screen. */
  readonly shown: boolean
  /** Whether the column reserves a track beside the conversation. */
  readonly track: boolean
  /** Whether the column covers the conversation instead of sitting beside it. */
  readonly fullscreen: boolean
}

/** How the model moves the learner between the conversation, the plugin's panels, and the status column. */
export interface LearningNavigation {
  /** Show one conversation in the main column. */
  openSession(sessionId: SessionId): void
  /** Send what the learner says in one conversation, as the composer does. */
  send(sessionId: SessionId, text: string): Promise<void>
  /** Show one of the learning panels, or the conversation with null. */
  selectPanel(panel: MainPanelId | null): void
  /** Report the status column as shown: on a track beside the conversation, or covering it. */
  showColumn(track: boolean, fullscreen: boolean): void
  /** Report the status column as hidden. */
  hideColumn(): void
}

const CARRIER_LOST: RemoteStreamCarrierFailure['code'] = 'gateway/carrier-lost'

/**
 * One learning state per browser: follows the `learning/follow` stream, carries every write the pages make,
 * and reports each outcome as part of the same published view.
 */
export class LearningModel implements HostObservable<LearningView> {
  private view: LearningView = {
    connection: 'connecting', snapshot: null, pending: 0, notice: null, dockable: true, overlayOpen: false,
    onConversation: false,
  }
  private readonly listeners = new Set<() => void>()
  private control: RemoteSnapshotStream<LearningBaselineFrame, LearningChangedFrame> | null = null
  /** Stops following; a stream that failed for good is replaced through it. */
  private stop: (() => void) | null = null
  /** Whether the stream failed for good. Such a stream cannot be restarted; a new one follows in its place. */
  private spent = false
  private openSettings: ((sectionId?: string) => void) | null = null
  /** The cards of each conversation that showed one, by conversation. */
  private readonly boards = new Map<SessionId, CardBoard>()
  /** The boards of the conversations in which a change of the goal waits for the learner's decision. */
  private deciding: ReadonlyMap<SessionId, CardBoard> = new Map()

  /**
   * @param ctx - Client root context carrying `remote` and `remoteAccess`.
   * @param navigation - the frame's session and panel navigation.
   */
  constructor(
    private readonly ctx: Pick<Context, 'remote' | 'remoteAccess'>,
    private readonly navigation: LearningNavigation,
  ) {}

  /** @returns the current view; the same reference until something in it changes. */
  readonly getSnapshot = (): LearningView => this.view

  /**
   * Observe the view.
   * @param listener - called after each published change.
   * @returns unsubscribe.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Follow the learning state while the current Peer may.
   * @returns disposer that stops the stream and its access observation.
   */
  follow(): () => void {
    this.stop = this.ctx.remoteAccess.whenAccess('learning/follow', () => this.openStream())
    return () => {
      this.stop?.()
      this.stop = null
    }
  }

  /** Open the stream over the current Peer; its first baseline replaces the view. */
  private openStream(): () => void {
    const stream = this.ctx.remote.$stream<LearningFrame>({
      name: 'Learning state',
      open: signal => this.ctx.remote.learning.follow(signal),
      carrierFailed: () => { this.publish({ connection: 'offline' }) },
      ended: (): RemoteStreamCarrierFailure => Object.assign(
        new Error('Learning state stream ended'), { code: CARRIER_LOST },
      ),
    })
    this.spent = false
    const control = new RemoteSnapshotStream<LearningBaselineFrame, LearningChangedFrame>(stream, {
      name: 'Learning state',
      isSnapshot: (frame): frame is LearningBaselineFrame => frame.type === 'baseline',
      replace: (frame) => { this.accept(frame.state) },
      update: (frame) => { this.accept(frame.state) },
      failed: (error) => {
        this.spent = true
        this.publish({ connection: 'offline' })
        console.error('[learning] Learning state could not be followed:', error)
      },
    })
    this.control = control
    control.start()
    return () => { void control.dispose() }
  }

  /**
   * Reach the learning state again after the pages lost it. A stream that lost its carrier restarts;
   * the next baseline replaces the view. A stream that failed for good cannot be restarted, so the
   * model follows again.
   */
  reconnect(): void {
    if (this.view.connection !== 'offline') return
    this.publish({ connection: 'connecting' })
    if (this.spent) {
      this.stop?.()
      this.follow()
      return
    }
    this.control?.restart()
  }

  /** Record how the settings shell opens its panel; the null-rendering `settings.notice` occupant reports it. */
  readonly reportOpenSettings = (open: (sectionId?: string) => void): void => {
    this.openSettings = open
  }

  /** Record whether the frame can dock the status column; the column reports it on every frame resize. */
  readonly reportDockable = (dockable: boolean): void => {
    if (dockable !== this.view.dockable) this.publish({ dockable })
  }

  /**
   * Open or close the status column over the conversation.
   * @param open - whether the status column covers the conversation.
   */
  readonly setOverlay = (open: boolean): void => {
    if (open !== this.view.overlayOpen) this.publish({ overlayOpen: open })
  }

  /** The conversations whose card under the last turn asked for the step to be finished when it was last looked at. */
  private asking = new Map<SessionId, boolean>()

  /**
   * Say whether the card under a conversation's last turn is to glow. It glows the first time it asks for the step
   * to be finished since it stopped asking, on the page's first frame included, and not when it is drawn again
   * under a new turn while it still asks.
   * @param sessionId - the conversation.
   * @param arrived - whether the card asks now.
   * @returns whether the card is to glow now.
   */
  readonly arrival = (sessionId: SessionId, arrived: boolean): boolean => {
    const before = this.asking.get(sessionId) ?? false
    this.asking.set(sessionId, arrived)
    return arrived && !before
  }

  /**
   * Report whether a conversation fills the main column. The sidebar marks a conversation as the one on
   * screen only while it is on screen: Today and the Goal page cover it without closing it.
   * @param onConversation - whether a conversation, and neither page, fills the main column.
   */
  readonly reportConversation = (onConversation: boolean): void => {
    if (onConversation !== this.view.onConversation) this.publish({ onConversation })
  }

  /** Clear the last failure. */
  readonly dismissNotice = (): void => { this.publish({ notice: null }) }

  /** Show the learning pages' settings section, or the Models page when a section id is given. */
  readonly settings = (sectionId?: string): void => {
    this.openSettings?.(sectionId)
  }

  /** Show the Today panel; the status column, where it covered the conversation, gives way. */
  readonly showToday = (): void => {
    this.setOverlay(false)
    this.navigation.selectPanel(TODAY_PANEL)
  }

  /** Show the Goal panel; the status column, where it covered the conversation, gives way. */
  readonly showGoal = (): void => {
    this.setOverlay(false)
    this.navigation.selectPanel(GOAL_PANEL)
  }

  /**
   * Show one conversation in the main column; the status column, where it covered the conversation, gives way.
   * @param sessionId - the conversation to show.
   */
  readonly open = (sessionId: SessionId): void => {
    this.setOverlay(false)
    this.navigation.openSession(sessionId)
  }

  /**
   * Report how the frame shows the status column.
   * @param presentation - shown or hidden, on a track or covering the conversation.
   */
  readonly presentColumn = (presentation: StatusColumnPresentation): void => {
    if (presentation.shown) this.navigation.showColumn(presentation.track, presentation.fullscreen)
    else this.navigation.hideColumn()
  }

  /**
   * Start or continue the goal dialogue with something the learner said, then show that conversation.
   * @param text - the learner's words.
   */
  async say(text: string): Promise<void> {
    const sessionId = await this.call(() => this.ctx.remote.learning.sayToGoal(text))
    if (sessionId !== null) this.open(sessionId)
  }

  /** Confirm the goal understanding or change that waits; the decision for the first step follows on the Today page. */
  async confirmGoal(): Promise<void> {
    if (await this.call(() => this.ctx.remote.learning.confirmGoal()) !== null) this.showToday()
  }

  /**
   * Decline what waits; an optional note continues the conversation that proposed it.
   * @param note - what the learner wants changed.
   * @returns whether the request succeeded.
   */
  declineGoal(note: string): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.declineGoal(note))
  }

  /** Start the recommended step, or return to the one in progress, and show its conversation. */
  async start(): Promise<void> {
    const sessionId = await this.call(() => this.ctx.remote.learning.startAction())
    if (sessionId !== null) this.open(sessionId)
  }

  /**
   * Start the waiting next step at one of its other sizes, and show its conversation.
   * @param size - the size to start the step at.
   */
  async chooseStep(size: LearningStepSize): Promise<void> {
    const sessionId = await this.call(() => this.ctx.remote.learning.chooseStep(size))
    if (sessionId !== null) this.open(sessionId)
  }

  /**
   * Decline the recommended step; the next step is decided again with the reason.
   * @param reason - why the learner declined it.
   * @returns whether the request succeeded.
   */
  adjust(reason: string): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.adjustAction(reason))
  }

  /**
   * Ask to complete the current step. A verification that starts takes the learner back to the conversation.
   * @returns what happened, or null when the request failed.
   */
  async complete(): Promise<CompleteResult | null> {
    const result = await this.call(() => this.ctx.remote.learning.requestComplete())
    if (result?.kind === 'verify') this.open(result.sessionId)
    return result
  }

  /**
   * Leave the innermost branch; its saved mainline step comes back as the next step.
   * @returns whether the request succeeded.
   */
  returnToMainline(): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.returnToMainline())
  }

  /**
   * Agree to fill a reported gap.
   * @param flagId - the reported gap.
   * @returns whether the request succeeded.
   */
  acceptGap(flagId: GapFlagId): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.acceptGap(flagId))
  }

  /**
   * Decline a reported gap.
   * @param flagId - the reported gap.
   * @returns whether the request succeeded.
   */
  dismissGap(flagId: GapFlagId): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.dismissGap(flagId))
  }

  /**
   * Pause the goal; nothing is decided or started until it resumes.
   * @returns whether the request succeeded.
   */
  pauseGoal(): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.pauseGoal())
  }

  /**
   * Resume the paused goal.
   * @returns whether the request succeeded.
   */
  resumeGoal(): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.resumeGoal())
  }

  /**
   * Store the welcome questionnaire's answers.
   * @param preferences - the answer chosen at each step.
   * @returns whether the request succeeded.
   */
  savePreferences(preferences: LearningPreferences): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.savePreferences(preferences))
  }

  /**
   * Mark the goal completed.
   * @returns whether the request succeeded.
   */
  completeGoal(): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.completeGoal())
  }

  /**
   * Run the failed next-step decision again.
   * @returns whether the request succeeded.
   */
  retryDecision(): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.retryDecision())
  }

  /**
   * Read every learning record for a backup file.
   * @returns every learning record for a backup file, or null when the read failed.
   */
  exportData(): Promise<LearningExport | null> {
    return this.call(() => this.ctx.remote.learning.exportData())
  }

  /**
   * Read the goals the learner finished before the current one, newest first. A Host without the method, a
   * refusal, or a read that fails reads as none and raises no notice: the page that lists them shows the goal
   * either way.
   * @returns the finished goals, or none when they cannot be read.
   */
  async pastGoals(): Promise<LearningGoalHistory[]> {
    const source: PastGoalsSource = this.ctx.remote.learning
    try {
      const result = await source.pastGoals?.()
      return result?.ok === true ? result.value : []
    } catch (error: unknown) {
      console.error('[learning] The goals finished before the current one could not be read:', error)
      return []
    }
  }

  /**
   * Replace every learning record with a backup's contents. The code drafts the browser kept go with the records
   * they were written for.
   * @param data - a backup produced by `exportData`.
   * @returns whether the request succeeded.
   */
  restoreData(data: LearningExport): Promise<boolean> {
    return this.replace(() => this.ctx.remote.learning.restoreData(data))
  }

  /**
   * Delete every learning record, and the code drafts the browser kept with them.
   * @returns whether the request succeeded.
   */
  clearData(): Promise<boolean> {
    return this.replace(() => this.ctx.remote.learning.clearData())
  }

  /**
   * Forget the conversations of past steps. Once it went through, the browser forgets the code drafts it kept
   * for the cards of those conversations.
   * @param actionIds - the steps whose conversations go.
   * @param sessionIds - those conversations.
   * @returns whether the request succeeded.
   */
  async deleteConversations(actionIds: readonly ActionId[], sessionIds: readonly SessionId[]): Promise<DeletionRefusal | null> {
    try {
      const result = await this.counting(() => this.ctx.remote.learning.deleteConversations([...actionIds]))
      if (result.ok) {
        for (const sessionId of sessionIds) {
          forgetCodeDraftsOf(sessionId)
          this.asking.delete(sessionId)
        }
        return null
      }
      const { code, details, message } = result.error
      return { code, kept: 'kept' in details ? details.kept : 0, message }
    } catch (error: unknown) {
      // A fault of the page's own assembly comes back as a refusal too, so that the page says it where the learner is.
      return { code: 'learning/failed', kept: actionIds.length, message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Run a request that clears or replaces every learning record. Once it went through, the browser forgets every
   * code draft it kept: each was written for a card of the records that are gone.
   * @param request - the write.
   * @returns whether the request succeeded.
   */
  private async replace(request: () => Promise<RemoteResult<void>>): Promise<boolean> {
    const done = await this.run(request)
    if (done) forgetCodeDrafts()
    return done
  }

  /**
   * The cards of one conversation: which takes input, and what each of them took. The code the learner wrote on
   * its cards and did not hand in is kept by the browser, across page loads.
   * @param sessionId - the conversation.
   * @returns the conversation's board; the same one for as long as the model runs.
   */
  cards(sessionId: SessionId): CardBoard {
    let board = this.boards.get(sessionId)
    if (board === undefined) {
      board = new CardBoard(() => this.storedAnswers(sessionId), storedCodeDrafts(sessionId))
      this.boards.set(sessionId, board)
    }
    return board
  }

  /**
   * Send what one of a card's replies says, as the learner's own message. The reply goes out as the page
   * shows it: the words the model wrote, without the Markdown marks it may have put around them.
   * @param sessionId - the conversation.
   * @param callId - the card.
   * @param text - the reply as the model wrote it.
   */
  async replyCard(sessionId: SessionId, callId: string, text: string): Promise<void> {
    const board = this.cards(sessionId)
    const reply = line(text)
    board.enter(callId)
    try {
      await this.navigation.send(sessionId, reply)
      board.settle(callId, { sent: reply })
    } catch (error: unknown) {
      console.error('[learning] The reply could not be sent:', error)
      board.fail(callId)
    }
  }

  /**
   * Give a question card the learner's answer; the backend judges it and has the agent answer to it.
   * @param sessionId - the conversation.
   * @param callId - the card.
   * @param text - the option the learner picked, or what they wrote.
   */
  async answerCard(sessionId: SessionId, callId: string, text: string): Promise<void> {
    const board = this.cards(sessionId)
    board.enter(callId)
    try {
      const result = await this.ctx.remote.learning.answerCard(brandString<CardId>(callId), text)
      if (result.ok) {
        board.settle(callId, { answer: result.value })
        return
      }
      console.error('[learning] The answer was refused:', result.error.code, result.error.message)
    } catch (error: unknown) {
      console.error('[learning] The answer could not be sent:', error)
    }
    board.fail(callId)
  }

  /**
   * Run what the learner wrote on a code card. The backend runs it on the machine the product serves from, and no
   * model hears of it.
   * @param sessionId - the conversation.
   * @param callId - the card.
   * @param code - the code as the learner wrote it.
   */
  async runCardCode(sessionId: SessionId, callId: string, code: string): Promise<void> {
    const board = this.cards(sessionId)
    board.startRun(callId)
    try {
      const result = await this.ctx.remote.learning.runCode(brandString<CardId>(callId), code)
      if (result.ok) {
        board.endRun(callId, result.value)
        return
      }
      console.error('[learning] The code was not run:', result.error.code, result.error.message)
    } catch (error: unknown) {
      console.error('[learning] The code could not be run:', error)
    }
    board.endRun(callId, null)
  }

  /**
   * Hand a code card's code and its last run to the agent, as the learner's own turn.
   * @param sessionId - the conversation.
   * @param callId - the card.
   */
  async handInCode(sessionId: SessionId, callId: string): Promise<void> {
    const board = this.cards(sessionId)
    board.enter(callId)
    try {
      const result = await this.ctx.remote.learning.submitCode(brandString<CardId>(callId))
      if (result.ok) {
        board.settle(callId, { answer: result.value })
        return
      }
      console.error('[learning] The code was not handed in:', result.error.code, result.error.message)
    } catch (error: unknown) {
      console.error('[learning] The code could not be handed in:', error)
    }
    board.fail(callId)
  }

  /**
   * The answers the backend keeps for a conversation's cards; none when they cannot be read.
   * @param sessionId - the conversation.
   * @returns every answer the conversation's cards took.
   */
  private async storedAnswers(sessionId: SessionId): Promise<LearningCardAnswer[]> {
    const result = await this.ctx.remote.learning.cardAnswers(sessionId)
    return result.ok ? result.value : []
  }

  /**
   * Run one request and publish its outcome.
   * @returns the result, or null when the request failed.
   */
  private async call<T>(request: () => Promise<RemoteResult<T>>): Promise<T | null> {
    try {
      const result = await this.counting(request)
      // A refusal of the Host, and a fault of the page's own assembly that rejects the request, are both said as the
      // request that failed last.
      if (!result.ok) {
        this.publish({ notice: { message: result.error.message } })
        return null
      }
      this.publish({ notice: null })
      return result.value
    } catch (error: unknown) {
      this.publish({ notice: { message: error instanceof Error ? error.message : String(error) } })
      return null
    }
  }

  /**
   * Read the live model catalog and the model in use.
   * @returns the catalog, or null when it could not be read.
   */
  async modelCatalog(): Promise<ModelCatalog | null> {
    const result = await this.ctx.remote.session.modelCatalog()
    return result.ok ? result.value : null
  }

  /**
   * Call a listener whenever the model catalog may have changed: an adapter, a model list, a setting,
   * or a credential was updated. A provider offers no model until its key is stored, so saving a key
   * on the Models page changes the catalog.
   * @param listener - called after each such event.
   * @returns unsubscribe.
   */
  readonly watchCatalog = (listener: () => void): () => void => {
    const events = [
      'llm/adapters-updated', 'llm/models-updated', 'settings/document-updated',
      'credentials/record-updated', 'credentials/reference-updated',
    ] as const
    const stops = events.map(event => this.ctx.remote.$on(event, listener))
    return () => { for (const stop of stops) stop() }
  }

  /**
   * Choose the model every next-step decision and every new learning conversation uses.
   * @param provider - provider route.
   * @param model - model id inside that provider.
   * @returns whether the choice was saved.
   */
  async chooseModel(provider: string, model: string): Promise<boolean> {
    return this.run(() => this.ctx.remote.learning.selectModel({ provider, model }))
  }

  /**
   * Run one request that returns nothing.
   * @returns whether it succeeded.
   */
  private async run(request: () => Promise<RemoteResult<void>>): Promise<boolean> {
    return await this.call(request) !== null
  }

  /**
   * Count one request as pending while it is out: the pages disable what waits on it.
   * @param request - the request.
   * @returns what the request resolves to.
   */
  private async counting<T>(request: () => Promise<T>): Promise<T> {
    this.publish({ pending: this.view.pending + 1 })
    try {
      return await request()
    } finally {
      this.publish({ pending: this.view.pending - 1 })
    }
  }

  private accept(state: LearningSnapshot): void {
    // The cards of a step that is over take no more input, whatever their position: a reply or an answer would
    // go into a step that no longer takes them. A step set aside by a branch and back on hand takes them again.
    const steps: [SessionId, boolean][] = []
    if (state.currentAction?.sessionId != null) steps.push([state.currentAction.sessionId, false])
    for (const action of state.recentActions) {
      if (action.sessionId !== null) steps.push([action.sessionId, true])
    }
    for (const [sessionId, closed] of steps) this.boards.get(sessionId)?.setClosed(closed)
    // A question shown while a verification of the step in progress waits is one the verification asks: it
    // comes without replies.
    if (state.currentAction?.sessionId != null) {
      this.boards.get(state.currentAction.sessionId)?.setVerifying(state.verification !== null)
    }
    // A card shown while a change of the goal waits for the learner comes without replies. The conversations that
    // can carry one are the goal dialogue and the step in progress; a conversation that carried one and left, say
    // the step that ended meanwhile, takes replies again.
    const waiting = new Map<SessionId, CardBoard>()
    if (state.goalProposal !== null) {
      if (state.goalDialogue !== null) waiting.set(state.goalDialogue.sessionId, this.cards(state.goalDialogue.sessionId))
      if (state.currentAction?.sessionId != null) waiting.set(state.currentAction.sessionId, this.cards(state.currentAction.sessionId))
    }
    for (const [sessionId, board] of this.deciding) {
      if (!waiting.has(sessionId)) board.setDeciding(false)
    }
    for (const board of waiting.values()) board.setDeciding(true)
    this.deciding = waiting
    this.publish({ connection: 'live', snapshot: state })
  }

  private publish(change: Partial<LearningView>): void {
    this.view = { ...this.view, ...change }
    notifySubscribers(this.listeners, '[learning] Learning state')
  }
}
