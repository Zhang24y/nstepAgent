/**
 * Inbox face that holds back queued messages no composer submitted until each has stayed queued for a
 * settle time. The Host claims most such messages within a few frames of inserting them, and the insert
 * and the claim reach the browser as separate updates, so without this face the row paints between the
 * two as a queued message and vanishes. A row the Host claims before the settle time never shows; a row
 * that truly waits appears once the time has passed. Rows a composer submitted pass at once.
 */

import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm/types'

/** Whether a composer submitted the message: its source carries the request id of a local submission. */
function submitted(message: UserMessage): boolean {
  return message.source.kind === 'user' && 'rpcId' in message.source
}

/** The copy made for one source value while it holds rows back; the same held rows keep the same copy. */
interface HeldCopy {
  readonly raw: InboxState
  readonly shown: number
  readonly value: InboxState
}

/** Inbox face with unsettled rows left out of `next-turn`; `next-step` passes through unchanged. */
export class SettledInbox implements ObservableSnapshot<InboxState | undefined> {
  private readonly firstSeen = new Map<MessageId, number>()
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribe: () => void
  private copy: HeldCopy | undefined
  private snapshot: InboxState | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private disposed = false

  /**
   * @param source - the Session's Inbox projection face.
   * @param delayMs - how many milliseconds a row no composer submitted stays unshown.
   */
  constructor(
    private readonly source: ObservableSnapshot<InboxState | undefined>,
    private readonly delayMs: number,
  ) {
    this.snapshot = this.project(source.getSnapshot(), Date.now())
    this.unsubscribe = source.subscribe(() => { this.refresh() })
  }

  /** @returns the latest Inbox value with unsettled rows left out. */
  getSnapshot = (): InboxState | undefined => this.snapshot

  /**
   * @param listener - called after the presented value changes.
   * @returns a function that stops these notifications.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Release the source subscription and the pending reveal timer; the face keeps reading its last value. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.timer)
    this.timer = undefined
    this.unsubscribe()
    this.listeners.clear()
  }

  /** Adopt the source's latest value, or a reveal timer that fired, and notify only when the presented value changed. */
  private refresh(): void {
    // A source still iterating a copied listener list, or a timer already queued, can call here after disposal.
    if (this.disposed) return
    const next = this.project(this.source.getSnapshot(), Date.now())
    if (next === this.snapshot) return
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * @param raw - the source's current value.
   * @param now - the instant a row seen here for the first time is stamped with.
   * @returns `raw` itself when no row is held back, otherwise a copy without the held-back rows.
   */
  private project(raw: InboxState | undefined, now: number): InboxState | undefined {
    const rows = raw?.['next-turn']
    if (raw === undefined || rows === undefined || rows.length === 0) {
      this.firstSeen.clear()
      this.copy = undefined
      this.arm(undefined)
      return raw
    }
    const settled: UserMessage[] = []
    let revealAt: number | undefined
    for (const row of rows) {
      if (submitted(row)) {
        this.firstSeen.delete(row.id)
        settled.push(row)
        continue
      }
      const seen = this.firstSeen.get(row.id) ?? now
      this.firstSeen.set(row.id, seen)
      const due = seen + this.delayMs
      if (now >= due) settled.push(row)
      else revealAt = Math.min(revealAt ?? Infinity, due)
    }
    for (const id of this.firstSeen.keys()) {
      if (!rows.some(row => row.id === id)) this.firstSeen.delete(id)
    }
    this.arm(revealAt)
    if (settled.length === rows.length) {
      this.copy = undefined
      return raw
    }
    // For one source value the shown rows only grow with time, so their count tells whether the copy can stand.
    const copy = this.copy
    if (copy === undefined || copy.raw !== raw || copy.shown !== settled.length) {
      const made: HeldCopy = { raw, shown: settled.length, value: { ...raw, 'next-turn': settled } }
      this.copy = made
      return made.value
    }
    return copy.value
  }

  /** Keep one timer for the earliest held-back row, and none when nothing waits. */
  private arm(at: number | undefined): void {
    clearTimeout(this.timer)
    this.timer = at === undefined
      ? undefined
      : setTimeout(() => { this.timer = undefined; this.refresh() }, at - Date.now())
  }
}
