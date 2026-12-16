/**
 * What every learning registration injects: the learning state as one observable, and the writes
 * the pages make. The renderer binds the observable to the `useLearning` selector hook; every
 * other member is a plain callback closed over the apply world.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the file actions a backup is kept through.
import type { FileActions } from '@deepseek-ai/dsh-client-ui-file-actions/types'
// Type-only: the model catalog the Models page's learning row lists.
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ActionId, GapFlagId, LearningExport, LearningGoalHistory, LearningPreferences, LearningStepSize } from '@deepseek-ai/dsh-learning/types'
import type { CardFace } from './card-board.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DeletionRefusal, LearningModel, LearningView, StatusColumnPresentation } from './model.ts'

/** What became of a backup the learner asked for: kept where they chose, handed to a browser's download, or dismissed. */
export type BackupOutcome = 'saved' | 'downloaded' | 'cancelled'

/** The injected face of the Today page, the Goal page, the status column, recent learning, and the data settings page. */
export interface LearningInjected {
  /** The learning state, for the renderer to bind. */
  hooks: { learning: HostObservable<LearningView> }
  /** Start or continue the goal dialogue with something the learner said, then show that conversation. */
  say: (text: string) => Promise<void>
  /** Confirm the goal understanding or change that waits. */
  confirmGoal: () => Promise<void>
  /** Decline the goal understanding or change that waits; the note continues the conversation. */
  declineGoal: (note: string) => Promise<boolean>
  /** Start the recommended step or return to the one in progress, and show its conversation. */
  start: () => Promise<void>
  /** Start the waiting next step at one of its other sizes, and show its conversation. */
  chooseStep: (size: LearningStepSize) => Promise<void>
  /** Decline the recommended step; the next step is decided again with the reason. */
  adjust: (reason: string) => Promise<boolean>
  /** Ask to complete the current step. */
  complete: () => Promise<void>
  /** Leave the innermost branch. */
  returnToMainline: () => Promise<boolean>
  /** Agree to fill a reported gap. */
  acceptGap: (flagId: GapFlagId) => Promise<boolean>
  /** Decline a reported gap. */
  dismissGap: (flagId: GapFlagId) => Promise<boolean>
  pauseGoal: () => Promise<boolean>
  resumeGoal: () => Promise<boolean>
  completeGoal: () => Promise<boolean>
  /** Run the failed next-step decision again. */
  retryDecision: () => Promise<boolean>
  /** Read every learning record for a backup file. */
  exportData: () => Promise<LearningExport | null>
  /** Read the goals the learner finished before the current one, newest first; none when they cannot be read. */
  pastGoals: () => Promise<LearningGoalHistory[]>
  /** Keep a backup under its name: Desktop asks where and answers whether it was kept; a browser only starts a download. */
  saveBackup: (name: string, data: LearningExport) => Promise<BackupOutcome>
  /** Replace every learning record with a backup's contents. */
  restoreData: (data: LearningExport) => Promise<boolean>
  /** Store the welcome questionnaire's answers. */
  savePreferences: (preferences: LearningPreferences) => Promise<boolean>
  /** Delete every learning record. */
  clearData: () => Promise<boolean>
  /**
   * Forget the conversations of past steps; the steps keep their learning records.
   * @returns null once they are forgotten; otherwise why the Host kept some.
   */
  deleteConversations: (actionIds: readonly ActionId[], sessionIds: readonly SessionId[]) => Promise<DeletionRefusal | null>
  /** Clear the request that failed last. */
  dismissNotice: () => void
  /** Open a new generation of the learning stream after the carrier was lost. */
  reconnect: () => void
  /** Show the Today panel. */
  showToday: () => void
  /** Show the Goal panel. */
  showGoal: () => void
  /** Show one conversation in the main column. */
  openSession: (sessionId: SessionId) => void
  /** Open settings, on one section when it is named. */
  openSettings: (sectionId?: string) => void
  /** Open or close the status column over the conversation. */
  setOverlay: (open: boolean) => void
  /** Say whether the card under a conversation's last turn is to glow; it remembers what it answered before. */
  arrival: (sessionId: SessionId, arrived: boolean) => boolean
  /** Report how the frame shows the status column. */
  presentColumn: (presentation: StatusColumnPresentation) => void
  /** Report whether the frame has room to dock the status column; the status column calls it as the frame resizes. */
  reportDockable: (dockable: boolean) => void
  /** Read the live model catalog and the model in use. */
  modelCatalog: () => Promise<ModelCatalog | null>
  /** Call a listener whenever the model catalog may have changed; returns unsubscribe. */
  watchCatalog: (listener: () => void) => () => void
  /** Choose the model every next-step decision and every new learning conversation uses. */
  chooseModel: (provider: string, model: string) => Promise<boolean>
}

/**
 * Build the face of every card shown in one conversation.
 * @param model - the plugin's learning model.
 * @param sessionId - the conversation.
 * @returns the face the renderer binds to each of the conversation's cards.
 */
export function cardFace(model: LearningModel, sessionId: SessionId): CardFace {
  const board = model.cards(sessionId)
  return {
    hooks: { cards: board },
    see: (seq, shown) => { board.see(seq, shown) },
    reply: (callId, text) => { void model.replyCard(sessionId, callId, text) },
    answer: (callId, text) => { void model.answerCard(sessionId, callId, text) },
    keep: (callId, code) => { board.keep(callId, code) },
    written: callId => board.draft(callId),
    run: (callId, code) => { void model.runCardCode(sessionId, callId, code) },
    handIn: (callId) => { void model.handInCode(sessionId, callId) },
  }
}

/** The part of the face the model row on the Models page uses. */
export type LearningModelInjected = Pick<LearningInjected, 'modelCatalog' | 'watchCatalog' | 'chooseModel'>

/**
 * Name every callback the pages receive, once.
 * @param model - the plugin's learning model.
 * @param fileActions - the frame's file saving.
 * @returns the face every registration injects.
 */
export function learningFace(model: LearningModel, fileActions: FileActions): LearningInjected {
  return {
    hooks: { learning: model },
    say: text => model.say(text),
    confirmGoal: () => model.confirmGoal(),
    declineGoal: note => model.declineGoal(note),
    start: () => model.start(),
    chooseStep: size => model.chooseStep(size),
    adjust: reason => model.adjust(reason),
    complete: async () => { await model.complete() },
    returnToMainline: () => model.returnToMainline(),
    acceptGap: flagId => model.acceptGap(flagId),
    dismissGap: flagId => model.dismissGap(flagId),
    pauseGoal: () => model.pauseGoal(),
    resumeGoal: () => model.resumeGoal(),
    completeGoal: () => model.completeGoal(),
    retryDecision: () => model.retryDecision(),
    exportData: () => model.exportData(),
    pastGoals: () => model.pastGoals(),
    saveBackup: async (name, data) => {
      const saved = await fileActions.save({
        url: '', name, mediaType: 'application/json',
        read: () => Promise.resolve(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })),
      }, fileActions.canSaveAs ? 'saveAs' : 'download')
      return saved.status === 'requested' ? 'downloaded' : saved.status
    },
    restoreData: data => model.restoreData(data),
    savePreferences: preferences => model.savePreferences(preferences),
    clearData: () => model.clearData(),
    deleteConversations: (actionIds, sessionIds) => model.deleteConversations(actionIds, sessionIds),
    dismissNotice: model.dismissNotice,
    reconnect: () => { model.reconnect() },
    showToday: model.showToday,
    showGoal: model.showGoal,
    openSession: (sessionId) => { model.open(sessionId) },
    openSettings: model.settings,
    setOverlay: model.setOverlay,
    arrival: model.arrival,
    presentColumn: model.presentColumn,
    reportDockable: model.reportDockable,
    modelCatalog: () => model.modelCatalog(),
    watchCatalog: model.watchCatalog,
    chooseModel: (provider, chosen) => model.chooseModel(provider, chosen),
  }
}
