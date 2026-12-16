// @vitest-environment jsdom
/**
 * A queued message no composer submitted stays out of the presented Inbox until it has waited the settle
 * time, so a message the Host inserts and claims within a few frames never shows as a queued row.
 */
import { Context } from '@deepseek-ai/cordis'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-api-session-controller/types'
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm/types'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { SessionInputShell } from '../src/client/input/facade.ts'
import { SettledInbox } from '../src/client/queue/settled-inbox.ts'

/** A queued row: `submitted` marks one a composer sent, which then carries its request id. */
function message(id: string, submitted = false): UserMessage {
  return {
    id: id as MessageId,
    role: 'user',
    source: submitted ? { kind: 'user', rpcId: `rpc-${id}` as never } : { kind: 'user' },
    content: [{ type: 'text', text: id }],
  }
}

/** A continuation receipt the browser asked for: user role under the `retry` source kind, not a composer row. */
function continuation(id: string): UserMessage {
  return {
    id: id as MessageId, role: 'user', source: { kind: 'retry', rpcId: `rpc-${id}` as never }, content: [],
  }
}

const inboxOf = (...rows: UserMessage[]): InboxState => ({ 'next-turn': rows, 'next-step': [] })

/** Ids of the rows a face currently presents. */
const presented = (face: ObservableSnapshot<InboxState | undefined>): string[] =>
  (face.getSnapshot()?.['next-turn'] ?? []).map(row => row.id)

/** Source whose notification iterates a copied listener list, as a dispatch already in progress does. */
function copyingSource(initial: InboxState | undefined) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: (): InboxState | undefined => value,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** @returns the listeners this change started, which a caller may invoke again as a late notification. */
    set(next: InboxState | undefined): (() => void)[] {
      value = next
      const copied = [...listeners]
      for (const listener of copied) listener()
      return copied
    },
  } satisfies ObservableSnapshot<InboxState | undefined> & { set(next: InboxState | undefined): (() => void)[] }
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('SettledInbox', () => {
  it('passes a submitted row at once and holds an unsubmitted one until the settle time has passed', () => {
    const source = createSnapshotStore<InboxState | undefined>(undefined)
    const settled = new SettledInbox(source, 400)
    const changed = vi.fn()
    settled.subscribe(changed)
    expect(settled.getSnapshot()).toBeUndefined()
    source.set(inboxOf(message('typed', true), message('card-answer')))
    expect(presented(settled)).toEqual(['typed'])
    expect(settled.getSnapshot()?.['next-turn'][0]).toBe(source.getSnapshot()?.['next-turn'][0])
    expect(changed).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(399)
    expect(presented(settled)).toEqual(['typed'])
    expect(changed).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(presented(settled)).toEqual(['typed', 'card-answer'])
    expect(changed).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    settled.dispose()
  })

  it('never shows a row the Host claims in time, and the same id waits again when it returns', () => {
    const source = createSnapshotStore<InboxState | undefined>(inboxOf())
    const settled = new SettledInbox(source, 400)
    const changed = vi.fn()
    settled.subscribe(changed)
    source.set(inboxOf(message('card-answer')))
    source.set(inboxOf())
    expect(presented(settled)).toEqual([])
    expect(settled.getSnapshot()).toBe(source.getSnapshot())
    expect(changed).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(1_000)
    expect(changed).toHaveBeenCalledTimes(2)
    // Back again after the claim: its wait starts over instead of counting the earlier visit.
    source.set(inboxOf(message('card-answer')))
    expect(presented(settled)).toEqual([])
    vi.advanceTimersByTime(399)
    expect(presented(settled)).toEqual([])
    vi.advanceTimersByTime(1)
    expect(presented(settled)).toEqual(['card-answer'])
    settled.dispose()
  })

  it('hands back the source value itself whenever no row is held back', () => {
    const source = createSnapshotStore<InboxState | undefined>(undefined)
    const settled = new SettledInbox(source, 400)
    expect(settled.getSnapshot()).toBeUndefined()
    // Wire data can arrive without the next-turn list.
    const noQueue: Partial<InboxState> = { 'next-step': [message('context')] }
    source.set(noQueue as InboxState)
    expect(settled.getSnapshot()).toBe(noQueue as InboxState)
    const empty = inboxOf()
    source.set(empty)
    expect(settled.getSnapshot()).toBe(empty)
    const typed = inboxOf(message('typed', true))
    source.set(typed)
    expect(settled.getSnapshot()).toBe(typed)
    const waiting = inboxOf(message('card-answer'))
    source.set(waiting)
    expect(settled.getSnapshot()).not.toBe(waiting)
    expect(settled.getSnapshot()?.['next-step']).toBe(waiting['next-step'])
    vi.advanceTimersByTime(400)
    // Once the last row settles the face returns to the source's own value.
    expect(settled.getSnapshot()).toBe(waiting)
    settled.dispose()
  })

  it('counts a row wait from its first sighting, across Inbox updates that do not touch it', () => {
    const source = createSnapshotStore<InboxState | undefined>(inboxOf())
    const settled = new SettledInbox(source, 400)
    source.set(inboxOf(message('card-answer')))
    vi.advanceTimersByTime(100)
    source.set({ 'next-turn': [message('card-answer')], 'next-step': [continuation('context')] })
    expect(presented(settled)).toEqual([])
    // 299 ms later the row has waited 399 ms in all: still held back.
    vi.advanceTimersByTime(299)
    expect(presented(settled)).toEqual([])
    vi.advanceTimersByTime(1)
    expect(presented(settled)).toEqual(['card-answer'])
    settled.dispose()
  })

  it('reveals the earlier of two held rows first, keeping one timer at a time', () => {
    const source = createSnapshotStore<InboxState | undefined>(inboxOf(message('first')))
    const settled = new SettledInbox(source, 400)
    const changed = vi.fn()
    settled.subscribe(changed)
    vi.advanceTimersByTime(100)
    source.set(inboxOf(message('first'), message('second')))
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(300)
    expect(presented(settled)).toEqual(['first'])
    expect(changed).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(99)
    expect(presented(settled)).toEqual(['first'])
    vi.advanceTimersByTime(1)
    expect(presented(settled)).toEqual(['first', 'second'])
    expect(changed).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
    settled.dispose()
  })

  it('holds back a row under another user source kind too, when no composer submitted it', () => {
    const source = createSnapshotStore<InboxState | undefined>(inboxOf(continuation('continue')))
    const settled = new SettledInbox(source, 400)
    expect(presented(settled)).toEqual([])
    vi.advanceTimersByTime(400)
    expect(presented(settled)).toEqual(['continue'])
    settled.dispose()
  })

  it('shows every row at once, with no timer, when the settle time is not positive', () => {
    for (const delayMs of [0, -5]) {
      const source = createSnapshotStore<InboxState | undefined>(inboxOf())
      const settled = new SettledInbox(source, delayMs)
      source.set(inboxOf(message('card-answer')))
      expect(presented(settled)).toEqual(['card-answer'])
      expect(vi.getTimerCount()).toBe(0)
      settled.dispose()
    }
  })

  it('stops at disposal: no timer, no notifications, the last value, and a late source call changes nothing', () => {
    const source = copyingSource(inboxOf())
    const settled = new SettledInbox(source, 400)
    const inFlight = source.set(inboxOf(message('card-answer')))
    const changed = vi.fn()
    const stop = settled.subscribe(changed)
    expect(inFlight).toHaveLength(1)
    expect(presented(settled)).toEqual([])
    expect(vi.getTimerCount()).toBe(1)
    settled.dispose()
    settled.dispose()
    expect(vi.getTimerCount()).toBe(0)
    // The dispatch that was iterating when disposal happened reaches this face once more.
    for (const listener of inFlight) listener()
    vi.advanceTimersByTime(1_000)
    expect(changed).not.toHaveBeenCalled()
    expect(presented(settled)).toEqual([])
    stop()
  })

  it('stays silent when the source announces a value that changes nothing presented', () => {
    const waiting = inboxOf(message('card-answer'))
    const source = copyingSource(waiting)
    const settled = new SettledInbox(source, 400)
    const changed = vi.fn()
    settled.subscribe(changed)
    source.set(waiting)
    vi.advanceTimersByTime(400)
    expect(changed).toHaveBeenCalledTimes(1)
    source.set(waiting)
    expect(changed).toHaveBeenCalledTimes(1)
    settled.dispose()
  })
})

function shell(deps: { inbox?: ObservableSnapshot<InboxState | undefined>; queuedRowDelayMs?: number } = {}) {
  return new SessionInputShell({
    actx: new Context(),
    defaultSink: vi.fn(),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    ...(deps.inbox === undefined ? {} : { inbox: deps.inbox }),
    ...(deps.queuedRowDelayMs === undefined ? {} : { queuedRowDelayMs: deps.queuedRowDelayMs }),
  })
}

describe('Session input queue overlay', () => {
  it('follows the settled Inbox: an unsubmitted row enters the queue only once it has waited', () => {
    const inbox = createSnapshotStore<InboxState | undefined>(inboxOf())
    const input = shell({ inbox, queuedRowDelayMs: 400 })
    const published = vi.fn()
    const stop = input.state.subscribe(published)
    expect(input.state.getSnapshot().queue).toEqual([])
    inbox.set(inboxOf(message('typed', true), message('card-answer')))
    expect(input.state.getSnapshot().queue.map(row => row.id)).toEqual(['typed'])
    vi.advanceTimersByTime(399)
    expect(input.state.getSnapshot().queue.map(row => row.id)).toEqual(['typed'])
    vi.advanceTimersByTime(1)
    expect(input.state.getSnapshot().queue.map(row => row.id)).toEqual(['typed', 'card-answer'])
    expect(published).toHaveBeenCalledTimes(2)
    stop()
    input.dispose()
  })

  it('overlays the Inbox itself, with no timer, when no settle time is configured', () => {
    for (const queuedRowDelayMs of [undefined, 0]) {
      const rows = inboxOf(message('card-answer'))['next-turn']
      const inbox = createSnapshotStore<InboxState | undefined>({ 'next-turn': rows, 'next-step': [] })
      const input = shell({ inbox, ...(queuedRowDelayMs === undefined ? {} : { queuedRowDelayMs }) })
      expect(input.state.getSnapshot().queue).toBe(rows)
      expect(vi.getTimerCount()).toBe(0)
      input.dispose()
    }
  })

  it('keeps an empty queue, with no timer, when a settle time is configured without an Inbox', () => {
    const input = shell({ queuedRowDelayMs: 400 })
    expect(input.state.getSnapshot().queue).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    input.dispose()
  })

  it('releases the settle face with the shell', () => {
    const inbox = createSnapshotStore<InboxState | undefined>(inboxOf())
    const input = shell({ inbox, queuedRowDelayMs: 400 })
    const published = vi.fn()
    const stop = input.state.subscribe(published)
    inbox.set(inboxOf(message('card-answer')))
    expect(vi.getTimerCount()).toBe(1)
    input.dispose()
    expect(vi.getTimerCount()).toBe(0)
    const atDisposal = published.mock.calls.length
    vi.advanceTimersByTime(1_000)
    inbox.set(inboxOf(message('typed', true)))
    // Neither the timer nor the Inbox reaches the released shell.
    expect(published).toHaveBeenCalledTimes(atDisposal)
    expect(input.state.getSnapshot().queue).toEqual([])
    stop()
  })
})
