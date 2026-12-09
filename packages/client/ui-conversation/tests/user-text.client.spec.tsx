// @vitest-environment jsdom
/**
 * Inline projection of sent user text: decoration adds no block containers,
 * preserves whitespace, and folds wire session forms to their label.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import type { ComponentProps } from 'react'
import { UserText } from '../src/client/user-text/UserText.tsx'
import { UserTextRegistry } from '../src/client/conversation/user-text-registry.ts'
import { createUserTextFixture } from './user-text-component-fixture.client.tsx'

afterEach(cleanup)

function textView(text: string, labels: readonly string[] = [], interactive = false) {
  return createUserTextFixture()({ text, facts: { sessionLabels: labels }, interactive })
}

const project = (
  text: string,
  labels: readonly string[] = [],
) =>
  render(<div data-host>{textView(text, labels)}</div>).container.querySelector('[data-host]')!

describe('UserText projection', () => {
  it('retains complete original text, reports a cached matching failure once, and recovers', () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    const registry = new UserTextRegistry(ctx)
    const cause = new Error('matching unavailable')
    registry.register({ id: 'session', order: 0, match: (text, from, context) => {
      if (from > 0) return undefined
      if (context.read('sessionLabels') === undefined) throw cause
      return { id: 'session', start: 0, end: text.length, data: { label: 'ready' } }
    } })
    const evaluate = registry.createEvaluator()
    const report = vi.fn()
    const renderSlot = vi.fn(() => <span>recognized output</span>)
    const text = '  complete /original\n@reference  '
    const props = {
      text, facts: {}, createUserTextEvaluator: () => evaluate,
      useUserTextRevision: selector => selector(registry.getSnapshot()),
      reportTransformFailure: report, renderSlot,
    } satisfies Partial<ComponentProps<typeof UserText>>
    const view = render(<UserText {...props as ComponentProps<typeof UserText>} />)
    expect(view.container.textContent).toBe(text)
    expect(renderSlot).not.toHaveBeenCalled()
    expect(report).toHaveBeenCalledOnce()
    expect(report.mock.calls[0]?.[0]).toMatchObject({ ruleId: 'session', cause })
    view.rerender(<UserText {...props as ComponentProps<typeof UserText>} facts={{ collapseWhitespace: false }} />)
    expect(view.container.textContent).toBe(text)
    expect(report).toHaveBeenCalledOnce()
    view.rerender(<UserText {...props as ComponentProps<typeof UserText>} facts={{ sessionLabels: ['ready'] }} />)
    expect(view.getByText('recognized output')).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledOnce()
    expect(report).toHaveBeenCalledOnce()
  })

  it('keeps decorated text inline and preserves whitespace between references', () => {
    const host = project('反反复复 @执行几个命令测试 收尾 @再看', ['执行几个命令测试', '再看'])
    expect(host.querySelectorAll('div').length).toBe(0)
    expect(host.textContent).toBe('反反复复 执行几个命令测试 收尾 再看')
    const chips = host.querySelectorAll('[data-ref-chip]')
    expect([...chips].map(c => c.getAttribute('data-ref-chip'))).toEqual(['session', 'session'])
    // The whitespace between tokens survives as its own inline run.
    const runs = [...host.querySelectorAll('span')].filter(s =>
      s.childElementCount === 0 && !s.hasAttribute('data-ref-chip') && s.closest('[data-ref-chip]') === null)
    expect(runs.map(r => r.textContent)).toEqual(['反反复复 ', ' 收尾 '])
  })

  it('folds the wire session form to its label with the session glyph', () => {
    const host = project('看看 @[查看并分析图片](dsh-session:InNlc3Npb24tNDM0) 的结论')
    const chip = host.querySelector('[data-ref-chip="session"]')!
    expect(chip.textContent).toBe('查看并分析图片')
    expect(chip.getAttribute('title')).toBe('@[查看并分析图片](dsh-session:InNlc3Npb24tNDM0)')
    expect(chip.querySelector('svg')).not.toBeNull()
    expect(host.textContent).toBe('看看 查看并分析图片 的结论')
  })

  it('prefers the wire fold over the bare-token scan on the same range', () => {
    const host = project('@[a](dsh-session:x)', [])
    expect(host.querySelectorAll('[data-ref-chip]').length).toBe(1)
    expect(host.querySelector('[data-ref-chip="session"]')!.textContent).toBe('a')
  })

  it('repeated recall labels decorate every occurrence once', () => {
    const host = project('@再看 前情 @再看', ['再看', '再看'])
    expect(host.querySelectorAll('[data-ref-chip="session"]').length).toBe(2)
  })

  it('keeps slash tokens plain and skips degenerate session tokens', () => {
    const host = project('用 /plan。 试试 @。', ['plan'])
    expect(host.querySelectorAll('[data-ref-chip]').length).toBe(0)
    expect(host.textContent).toBe('用 /plan。 试试 @。')
  })

  it('prefers the longer recall label when one nests inside another', () => {
    const host = project('@会话一 收尾', ['会话', '会话一'])
    const chips = [...host.querySelectorAll('[data-ref-chip="session"]')]
    expect(chips.map(c => c.textContent)).toEqual(['会话一'])
    expect(host.textContent).toBe('会话一 收尾')
  })

  it('keeps Session references read-only in interactive text', () => {
    const view = render(<div>{textView('@history', ['history'], true)}</div>)
    expect(view.container.querySelector('[data-ref-chip="session"]')?.textContent).toBe('history')
    expect(view.queryAllByRole('button')).toHaveLength(0)
  })

  it('renders undecorated text as one inline run', () => {
    const host = project('纯文本，无引用')
    expect(host.querySelectorAll('div').length).toBe(0)
    expect(host.querySelectorAll('[data-ref-chip]').length).toBe(0)
    expect(host.textContent).toBe('纯文本，无引用')
  })
})
