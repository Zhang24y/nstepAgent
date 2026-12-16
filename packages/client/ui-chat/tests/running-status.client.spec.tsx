// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { ChatWording } from '../src/chat-settings.ts'
import { RunningStatus } from '../src/client/chat/RunningStatus.tsx'
import { SLOW_TURN_MS } from '../src/client/chat/message-chrome.ts'
import { en, zh } from '../src/client/locale.ts'

const t = makeTranslate(zh, commonZh)

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(5_000) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function statusHarness(startTime?: number, wording: ChatWording = 'default') {
  const view = render(<RunningStatus startTime={startTime} paused={false} wording={wording} t={t} />)
  return {
    ...view,
    content: () => view.container.querySelector('[data-chat-running] > :last-child'),
    set: (nextStartTime?: number, paused = false, nextWording: ChatWording = wording, waiting = false) => {
      view.rerender(
        <RunningStatus startTime={nextStartTime} paused={paused} waiting={waiting} wording={nextWording} t={t} />,
      )
    },
  }
}

describe('RunningStatus', () => {
  it('waits for an open Turn start before allocating its clock', () => {
    const view = statusHarness()
    expect(view.content()?.textContent).toBe('深度求索中')
    expect(vi.getTimerCount()).toBe(0)
    view.set(1_000)
    expect(view.content()?.textContent).toMatch(/^深度求索中，用时 \d+秒 ···$/)
    expect(view.content()?.querySelectorAll('[data-shimmer="true"]')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(1)
    view.set()
    expect(view.content()?.textContent).toBe('深度求索中')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the indicator mounted while a continuous run moves to the next Turn', () => {
    const view = statusHarness(1_000)
    const content = view.content()
    const status = view.getByRole('status')
    const initialText = content?.textContent
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(content?.textContent).toMatch(/^深度求索中，用时 \d+秒 ···$/)
    expect(content?.textContent).not.toBe(initialText)
    view.set(7_000)
    expect(view.content()).toBe(content)
    expect(content?.textContent).toMatch(/^深度求索中，用时 \d+秒 ···$/)
    expect(vi.getTimerCount()).toBe(1)
    const nextTurnText = content?.textContent
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(content?.textContent).toMatch(/^深度求索中，用时 \d+秒 ···$/)
    expect(content?.textContent).not.toBe(nextTurnText)
    expect(view.getByRole('status')).toBe(status)
    expect(status.textContent).toBe('深度求索中')
    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the duration nonnegative when the start is ahead of the local clock', () => {
    const view = statusHarness(6_000)
    expect(view.content()?.textContent).toMatch(/^深度求索中，用时 \d+秒 ···$/)
    expect(view.content()?.textContent).not.toContain('-')
    act(() => { vi.advanceTimersByTime(3_000) })
    expect(view.content()?.textContent).toMatch(/^深度求索中，用时 \d+秒 ···$/)
    expect(view.content()?.textContent).not.toContain('-')
  })

  it('freezes the duration while paused and resumes from the Turn start', () => {
    const view = statusHarness(1_000)
    expect(view.content()?.textContent).toBe('深度求索中，用时 4秒 ···')
    view.set(1_000, true)
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(view.content()?.textContent).toBe('深度求索中，用时 4秒 ···')
    view.set(1_000)
    expect(view.content()?.textContent).toBe('深度求索中，用时 9秒 ···')
    expect(vi.getTimerCount()).toBe(1)
  })
})

describe('RunningStatus with the learner copy set', () => {
  it('says it is thinking, counts the seconds, and keeps the clock and test hooks of the upstream label', () => {
    const view = statusHarness(undefined, 'learner')
    expect(view.content()?.textContent).toBe('正在想')
    expect(view.getByRole('status').textContent).toBe('正在想')
    expect(vi.getTimerCount()).toBe(0)
    view.set(1_000)
    expect(view.content()?.textContent).toBe('正在想，已经 4秒')
    expect(view.content()?.querySelectorAll('[data-shimmer="true"]')).toHaveLength(1)
    expect(view.container.querySelector('[data-chat-running]')).not.toBeNull()
    expect(vi.getTimerCount()).toBe(1)
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(view.content()?.textContent).toBe('正在想，已经 6秒')
    view.set(undefined, false, 'learner')
    expect(view.content()?.textContent).toBe('正在想')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('adds that the Turn is slow once it has run for the slow-turn interval', () => {
    expect(SLOW_TURN_MS).toBe(30_000)
    // One tick short of the interval: the label still counts without the slow sentence.
    const view = statusHarness(5_000 - (SLOW_TURN_MS - 1_000), 'learner')
    expect(view.content()?.textContent).toBe('正在想，已经 29秒')
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(view.content()?.textContent).toBe('正在想，已经 30秒 · 这一轮比较慢')
    // The announcement stays the short sentence: the slow one is read, not spoken again.
    expect(view.getByRole('status').textContent).toBe('正在想')
  })

  it('counts minutes and hours in the slow sentence and freezes it while paused', () => {
    const view = statusHarness(5_000 - 95_000, 'learner')
    expect(view.content()?.textContent).toBe('正在想，已经 1分35秒 · 这一轮比较慢')
    view.set(5_000 - 3_725_000, true, 'learner')
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(view.content()?.textContent).toBe('正在想，已经 1小时2分5秒 · 这一轮比较慢')
  })

  it('returns to the upstream label when the copy set changes back mid-run', () => {
    const view = statusHarness(1_000, 'learner')
    expect(view.content()?.textContent).toBe('正在想，已经 4秒')
    view.set(1_000, false, 'default')
    expect(view.content()?.textContent).toBe('深度求索中，用时 4秒 ···')
    expect(view.getByRole('status').textContent).toBe('深度求索中')
    view.set(1_000, false, 'learner')
    expect(view.content()?.textContent).toBe('正在想，已经 4秒')
  })

  it('reads the same way in English', () => {
    const translate = makeTranslate(en, commonEn)
    const view = render(<RunningStatus startTime={1_000} paused={false} wording="learner" t={translate} />)
    const content = () => view.container.querySelector('[data-chat-running] > :last-child')
    expect(content()?.textContent).toBe('Thinking, 4s so far')
    view.rerender(<RunningStatus startTime={5_000 - 31_000} paused={false} wording="learner" t={translate} />)
    expect(content()?.textContent).toBe('Thinking, 31s so far · This turn is taking a while')
    view.rerender(<RunningStatus startTime={5_000 - 31_000} paused={false} wording="default" t={translate} />)
    expect(content()?.textContent).toBe('Deep diving for 31s ···')
  })
})

describe('RunningStatus while an approval waits for the learner', () => {
  it('says so in place of the time, stops the clock and the shimmer, and leaves the wait out of the count', () => {
    const view = statusHarness(1_000, 'learner')
    expect(view.content()?.textContent).toBe('正在想，已经 4秒')
    view.set(1_000, false, 'learner', true)
    expect(view.content()?.textContent).toBe('等你点一下允许')
    expect(view.getByRole('status').textContent).toBe('等你点一下允许')
    expect(view.container.querySelector('[data-chat-running]')?.hasAttribute('data-waiting')).toBe(true)
    expect(view.content()?.querySelectorAll('[data-shimmer="true"]')).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(120_000) })
    expect(view.content()?.textContent).toBe('等你点一下允许')
    // The learner's two minutes are not the Turn's: the count goes on from where it stopped, and the Turn is not slow.
    view.set(1_000, false, 'learner', false)
    expect(view.content()?.textContent).toBe('正在想，已经 4秒')
    expect(view.getByRole('status').textContent).toBe('正在想')
    expect(view.container.querySelector('[data-chat-running]')?.hasAttribute('data-waiting')).toBe(false)
    expect(view.content()?.querySelectorAll('[data-shimmer="true"]')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('counts a Turn that opens after a wait from zero', () => {
    const view = statusHarness(1_000, 'learner')
    view.set(1_000, false, 'learner', true)
    act(() => { vi.advanceTimersByTime(60_000) })
    view.set(61_000, false, 'learner', false)
    expect(view.content()?.textContent).toBe('正在想，已经 4秒')
    act(() => { vi.advanceTimersByTime(31_000) })
    expect(view.content()?.textContent).toBe('正在想，已经 35秒 · 这一轮比较慢')
  })

  it('waits with no clock while the Turn start is not known yet', () => {
    const view = statusHarness(undefined, 'learner')
    view.set(undefined, false, 'learner', true)
    expect(view.content()?.textContent).toBe('等你点一下允许')
    expect(vi.getTimerCount()).toBe(0)
    view.set(1_000, false, 'learner', true)
    expect(view.content()?.textContent).toBe('等你点一下允许')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reads the same way in English with the upstream copy set', () => {
    const translate = makeTranslate(en, commonEn)
    const view = render(<RunningStatus startTime={1_000} paused={false} waiting t={translate} />)
    const content = view.container.querySelector('[data-chat-running] > :last-child')
    expect(content?.textContent).toBe('Waiting for you to allow it')
    expect(view.getByRole('status').textContent).toBe('Waiting for you to allow it')
  })
})
