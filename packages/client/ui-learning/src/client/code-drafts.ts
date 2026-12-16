/**
 * What keeps the code a learner wrote on a code card and did not hand in. A card that leaves the screen shows the
 * code again when it comes back, and the browser's storage keeps it across page loads. A card handed in keeps
 * nothing, as one the backend already holds an answer for. Where the page has no storage, or the browser refuses
 * to write to it, the code lives as long as the page and nothing is said: the card then shows its starter again
 * after a reload. React-free.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** The storage key every draft of every conversation begins with; a draft's key adds the conversation and the card. */
const KEPT = 'nstep.learning.code-draft.v1.'

/** What keeps the drafts of one conversation: the page's memory, or the browser's storage as well. */
export interface CodeDraftStore {
  /**
   * The code kept for a card.
   * @param callId - the card.
   * @returns the code as the learner wrote it; undefined when nothing is kept for the card.
   */
  read(callId: string): string | undefined
  /**
   * Keep what the learner wrote on a card.
   * @param callId - the card.
   * @param code - the code as the learner wrote it.
   */
  write(callId: string, code: string): void
  /**
   * Forget the code kept for a card.
   * @param callId - the card.
   */
  drop(callId: string): void
}

/**
 * Drafts that live as long as the page, and no longer: what a board keeps where nothing keeps them longer.
 * @returns the drafts.
 */
export function memoryCodeDrafts(): CodeDraftStore {
  const kept = new Map<string, string>()
  return {
    read: callId => kept.get(callId),
    write: (callId, code) => { kept.set(callId, code) },
    drop: (callId) => { kept.delete(callId) },
  }
}

/**
 * Drafts the page remembers first and the browser's storage keeps across page loads. A storage that cannot be read
 * or written keeps nothing, and the page goes on with what it remembers.
 * @param sessionId - the conversation whose cards the drafts belong to; a card's id is unique inside it alone.
 * @returns the drafts of the conversation.
 */
export function storedCodeDrafts(sessionId: SessionId): CodeDraftStore {
  const page = memoryCodeDrafts()
  const browser = pageStorage()
  const key = (callId: string): string => `${KEPT}${sessionId}.${callId}`
  return {
    read: callId => page.read(callId) ?? attempt(() => browser?.getItem(key(callId)) ?? undefined),
    write: (callId, code) => {
      page.write(callId, code)
      attempt(() => { browser?.setItem(key(callId), code) })
    },
    drop: (callId) => {
      page.drop(callId)
      attempt(() => { browser?.removeItem(key(callId)) })
    },
  }
}

/**
 * Forget every draft the browser's storage keeps, of every conversation: the learning records they were written
 * for were cleared or replaced.
 */
export function forgetCodeDrafts(): void {
  forgetDraftsWhere(key => key.startsWith(KEPT))
}

/**
 * Forget every draft the browser's storage keeps for one conversation: its cards went with the conversation.
 * @param sessionId - the conversation.
 */
export function forgetCodeDraftsOf(sessionId: SessionId): void {
  const prefix = `${KEPT}${sessionId}.`
  forgetDraftsWhere(key => key.startsWith(prefix))
}

/**
 * Remove from the browser's storage every draft whose key the test accepts.
 * @param kept - which keys are drafts to forget.
 */
function forgetDraftsWhere(kept: (key: string) => boolean): void {
  const browser = pageStorage()
  if (browser === null) return
  attempt(() => {
    // From the last entry backwards: removing one moves only the entries after it, which were walked already.
    for (let index = browser.length - 1; index >= 0; index -= 1) {
      const key = browser.key(index)
      if (key !== null && kept(key)) browser.removeItem(key)
    }
  })
}

/**
 * The page's local storage, or null where the page has none.
 * @returns the storage, or null outside a browser and in a window the browser keeps nothing of.
 */
function pageStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    // A window the browser keeps nothing of refuses its storage instead of leaving it out.
    return null
  }
}

/**
 * Read or write the storage once.
 * @param operation - the one storage call to make.
 * @returns what the call returned; undefined when the storage refused it, as a full one or a private window does.
 */
function attempt<T>(operation: () => T): T | undefined {
  try {
    return operation()
  } catch {
    // A draft the storage did not take is still in the page's memory, and is not worth stopping the learner for.
    return undefined
  }
}
