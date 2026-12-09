// @vitest-environment jsdom
/** Recorded job detail cards, conservative fallback, and standard row interactions. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { IconChecklistOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { DetailsRow, detailsToolview } from '../src/client/tool/toolviews/details-row.tsx'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

const t = makeTranslate(en, commonEn)

function result(name: string, text: string, args = '{}', over: Partial<ToolResultNode> = {}): ToolResultNode {
  return { kind: 'tool-result', seq: 10, time: 2000, callTime: 1000, callId: 'c1', name, args: PartialArguments.fromText(args), call: { name, argsRaw: args }, content: [{ type: 'text', text }], isError: false, subCalls: [], ...over }
}

function row(block: ToolResultNode, toolName = block.name) {
  return render(<DetailsRow {...{ useDisclosure, toolName, block, t } as Parameters<typeof DetailsRow>[0]} />)
}

afterEach(cleanup)

describe('DetailsRow', () => {
  it('expands a background-job list to its rows', () => {
    row(result('job_list', 'j1 [bash] running — Build'))
    const header = screen.getByRole('button', { expanded: false })
    expect(header.textContent).toContain('List background jobs')
    expect(header.textContent).toContain('1 background jobs')
    expect(screen.queryByText('Build')).toBeNull()
    fireEvent.keyDown(header, { key: 'Enter' })
    expect(screen.getByText('Build')).toBeTruthy()
    expect(screen.getByText('j1')).toBeTruthy()
    expect(screen.getByText('Type')).toBeTruthy()
    expect(screen.getByText('bash')).toBeTruthy()
    expect(screen.getByText('Recorded result')).toBeTruthy()
    expect(screen.queryByText('Output')).toBeNull()
  })

  it('shows the empty list copy when no job is recorded', () => {
    row(result('job_list', '(no background jobs)'))
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByText('No results')).toBeTruthy()
    expect(screen.queryByRole('listitem')).toBeNull()
  })

  it('expands job output to its recorded code and names the job in the expanded header', () => {
    row(result('job_output', 'hello\n[status: completed]', '{"job_id":"j1"}'))
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByRole('button', { expanded: true }).textContent).toContain('j1')
    expect(screen.getByText('Completed')).toBeTruthy()
    expect(screen.getByText('hello').closest('pre')).not.toBeNull()
  })

  it('keeps a failed job call on its generic output', () => {
    row(result('job_kill', 'Launch did not finish', '{}', { isError: true, error: { name: 'ToolError', code: 'failed' } }), 'job_kill')
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByText('OUT')).toBeTruthy()
    expect(screen.getByText('Launch did not finish', { selector: '[data-error]' })).toBeTruthy()
    expect(screen.queryByText('Recorded result')).toBeNull()
  })

  it.each(['job_list', 'job_output', 'job_kill'])('%s uses the checklist icon', (name) => {
    const expectedIcon = render(<IconChecklistOutlineRegular />).container.querySelector('svg')!.outerHTML
    const view = row(result(name, 'unexpected'), name)
    expect(view.container.querySelector('svg')?.outerHTML).toBe(expectedIcon)
  })

  it('registers the job tool names through the scoped keyed slot', () => {
    const register = vi.fn((_spec: unknown, _component: unknown) => () => undefined)
    const inject = vi.fn((_name: string, callback: () => Iterable<() => void>) => {
      for (const dispose of callback()) dispose()
    })
    detailsToolview.apply({ slots: { inject, register } } as never)
    expect(register.mock.calls).toHaveLength(3)
    const specs = register.mock.calls.map(([spec]) => spec)
    for (const key of ['job_list', 'job_output', 'job_kill']) {
      expect(specs).toContainEqual({ name: 'tool.call.toolview', key, locale: 'conversation' })
    }
  })
})
