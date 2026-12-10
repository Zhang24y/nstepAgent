// @vitest-environment jsdom
/** ToolCallTree-owned root marker, fallback binding, and keyed Tool dispatch. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindDisclosure, useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ToolCallBlock, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { ToolCallOwnerProps, ToolTreeProps } from '../src/client/contract/slots.ts'
import { ToolCallTree } from '../src/client/tool/ToolCallTree.tsx'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

afterEach(cleanup)

const t: ToolTreeProps['t'] = makeTranslate(zh, commonZh)

const root = (callId: string, call: ToolResultNode['call']): ToolResultNode => ({
  kind: 'tool-result', seq: 3, time: 3_000, callId, call, callTime: 2_000,
  name: call?.name ?? '', args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
  content: [], isError: false,
})

function props(
  block: ToolCallBlock,
  home?: string,
  owners?: ToolCallOwnerProps[],
): ToolTreeProps {
  const snapshot = {} as SessionSnapshot
  const useSession = ((selector: (value: SessionSnapshot) => unknown) => selector(snapshot)) as ToolTreeProps['useSession']
  const renderSlot = ((_key: string, owner: ToolCallOwnerProps, options?: { fallback?: React.ReactNode }) => {
    owners?.push(owner)
    return options?.fallback ?? null
  }) as unknown as ToolTreeProps['renderSlot']
  const fixture: Partial<ToolTreeProps> = {
    useDisclosure,
    useTurnData: () => undefined,
    useSession,
    renderSlot,
    node: {
      key: `tool:${block.callId}`,
      kind: 'tool-call',
      id: block.callId,
      target: 'chat',
      anchorSeq: 'seq' in block ? block.seq : 0,
      location: { kind: 'session' },
      visibility: 'visible',
      data: { root: block },
    },
    openFile: vi.fn(),
    forkAt: vi.fn(),
    useContextMenu: contextMenuHook(),
    sessionId: 'original' as ToolTreeProps['sessionId'],
    resolveFilePath: path => path,
    useHostInfo: ((selector: (info: { home: string | undefined }) => unknown) => selector({ home })) as ToolTreeProps['useHostInfo'],
    t,
  }
  return fixture as ToolTreeProps
}

describe('ToolCallTree', () => {
  it('binds the root fallback file without a Markdown provider', () => {
    const opened = vi.fn()
    const input = props(root('parent', { name: 'read', argsRaw: '{"file_path":"parent.ts"}' }))
    let directory = '/old'
    const view = render(<ToolCallTree {...input}
      useContextMenu={contextMenuHook(opened)} resolveFilePath={path => `${directory}/${path}`} />)
    directory = '/current'
    fireEvent.contextMenu(view.getByRole('button', { name: 'parent.ts' }), { clientX: 12, clientY: 34 })
    expect(opened.mock.calls).toEqual([
      [{ kind: 'file', value: { sessionId: 'original', path: '/current/parent.ts' } }, { x: 12, y: 34 }],
    ])
    expect(input.openFile).not.toHaveBeenCalled()
    expect(view.container.querySelector('[aria-expanded="true"]')).toBeNull()
  })

  it('dispatches preparation through the existing keyed toolview with no argument fields', () => {
    const owners: ToolCallOwnerProps[] = []
    const view = render(<ToolCallTree {...props({
      phase: 'preparing', args: PartialArguments.EMPTY, callId: 'preparing', name: 'write', turn: 1, step: 1, time: 1,
    }, undefined, owners)} />)
    expect(owners[0]).toMatchObject({ phase: 'preparing', callId: 'preparing', toolName: 'write' })
    expect(owners[0]?.block).not.toHaveProperty('argsRaw')
    expect(view.container.querySelector('[data-chat-call-id="preparing"] [data-state="preparing"]')).not.toBeNull()
    expect(view.queryByRole('button')).toBeNull()
  })

  it('forwards one stable disclosure Hook to the dispatched call and closes its open row when the Turn resets', () => {
    const reset = createSnapshotStore(0)
    const useBoundDisclosure = bindDisclosure(reset)
    const owners: ToolCallOwnerProps[] = []
    const block = {
      ...root('parent', { name: 'custom_parent', argsRaw: '{}' }),
      content: [{ type: 'text' as const, text: 'Parent output' }],
    }
    const view = render(<ToolCallTree {...props(block, undefined, owners)} useDisclosure={useBoundDisclosure} />)
    const rows = [...view.container.querySelectorAll<HTMLElement>('[data-expandable]')]
    expect(rows).toHaveLength(1)
    expect(owners.map(owner => owner.useDisclosure)).toEqual([useBoundDisclosure])
    const dispatched = [...owners]
    fireEvent.click(rows[0]!)
    expect(view.getByText('Parent output')).toBeTruthy()

    act(() => { reset.set(1) })
    expect(view.queryByText('Parent output')).toBeNull()
    expect([...view.container.querySelectorAll('[data-expandable]')]).toEqual(rows)
    expect(owners).toEqual(dispatched)
  })

  it('owns the root marker and the generic fallback for a window-truncated call', () => {
    const block = root('w1', null)
    const view = render(<ToolCallTree {...props(block)} />)
    const row = view.container.querySelector('[data-chat-call-id="w1"]')
    expect(row?.getAttribute('data-chat-anchor-key')).toBe('call:w1')
    expect(view.container.querySelector('[data-variant="others"]')).not.toBeNull()
    expect(view.getByText('w1')).toBeTruthy()
  })

  it('dispatches a running call by its wire name', () => {
    const owners: ToolCallOwnerProps[] = []
    const block: ToolCallBlock = {
      phase: 'start' as const, args: PartialArguments.fromText('{"command":"pwd"}'), callId: 'running', name: 'bash', argsRaw: '{"command":"pwd"}',
      turn: 1, step: 0, time: 1_000,
    }
    const treeProps = props(block, undefined, owners)
    render(<ToolCallTree {...treeProps} />)

    expect(owners[0]?.toolName).toBe('bash')
    expect(owners[0]?.phase).toBe('start')
  })

  it('abbreviates a POSIX home path in the generic tool summary', () => {
    const block = root('w1', { name: 'read', argsRaw: '{"path":"/h/docs/a.ts"}' })
    const view = render(<ToolCallTree {...props(block, '/h')} />)
    expect(view.getByText('~/docs/a.ts')).toBeTruthy()
  })
})
