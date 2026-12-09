// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import type { StartedToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { GenericToolCard } from '../src/client/tool/toolviews/GenericToolCard.tsx'
import { FileMutationRow } from '../src/client/tool/toolviews/file-mutation-row.tsx'
import { ReadRow } from '../src/client/tool/toolviews/read-row.tsx'
import { ReadImageRow } from '../src/client/tool/toolviews/read-image-row.tsx'
import { SearchRow } from '../src/client/tool/toolviews/search-row.tsx'
import { DetailsRow } from '../src/client/tool/toolviews/details-row.tsx'
import { BashRow } from '../src/client/tool/toolviews/bash-sample.tsx'
import { parsedToolCall } from '../src/client/tool/models/raw-tool-call.ts'
import { toolRowModel } from '../src/client/tool/models/tool-call-model.ts'

afterEach(cleanup)

type Props = Parameters<typeof GenericToolCard>[0] & Parameters<typeof ReadImageRow>[0]

function preparation(name: string, args = new PartialArguments()): Extract<Props, { phase: 'preparing' }> {
  return {
    getFileTriggerProps: () => ({}),
    useContextMenu: contextMenuHook(), resolveFilePath: path => path,
    phase: 'preparing', callId: 'call', toolName: name,
    block: { phase: 'preparing', args, callId: 'call', name, turn: 1, step: 1, time: 1, subCalls: [] },
    cwd: '/workspace', t: makeTranslate(en, common), useDisclosure, openFile: vi.fn(),
  } as Extract<Props, { phase: 'preparing' }>
}

describe('tool preparation', () => {
  it.each(['read', 'write', 'edit'])('%s does not expose a malformed completed path as a file link', (name) => {
    const args = PartialArguments.fromText(String.raw`{"file_path":"unsafe.txt\q"}`)
    const props = preparation(name, args)
    expect(toolRowModel(name, props.block).filePath).toBeUndefined()
    expect(args.invalid).toBe(true)
  })

  it.each([
    ['read', ReadRow], ['read_image', ReadImageRow], ['write', FileMutationRow], ['edit', FileMutationRow], ['apply_patch', FileMutationRow],
    ['grep', SearchRow], ['glob', SearchRow], ['job_list', DetailsRow],
    ['run_code', GenericToolCard], ['custom_tool', GenericToolCard],
  ] as const)('%s has a tool-owned prefix without arguments or disclosure', (name, Component) => {
    const props = preparation(name)
    const view = render(<Component {...props} />)
    expect(view.container.querySelector('[data-state="preparing"]')).not.toBeNull()
    expect(view.container.querySelector('svg')).not.toBeNull()
    expect(view.container.textContent?.trim()).not.toBe('')
    expect(view.queryByRole('button')).toBeNull()
    expect(view.container.querySelector('pre')).toBeNull()
    expect(parsedToolCall(props.block)).toBeNull()
    expect(toolRowModel(name, props.block)).toMatchObject({ state: 'preparing', bodyRaw: null, output: null, filePath: undefined })
    fireEvent.click(view.container.firstElementChild!)
    fireEvent.keyDown(view.container.firstElementChild!, { key: 'Enter' })
    expect(view.container.querySelector('[aria-expanded="true"]')).toBeNull()
  })

  it.each([['write', 'content'], ['edit', 'new_string']])('%s hides content progress without a path', (name, field) => {
    const args = new PartialArguments()
    args.append(`{"${field}":"hello`)
    const view = render(<FileMutationRow {...preparation(name, args)} />)
    expect(view.queryByText('1KB')).toBeNull()
    expect(view.queryByRole('button')).toBeNull()
  })

  it('shows a streamed job-list description through dispatch and creation', () => {
    const args = new PartialArguments()
    const props = preparation('job_list', args)
    const view = render(<DetailsRow {...props} />)
    expect(view.getByText('List background jobs')).toBeTruthy()
    args.append('{"description":"List the running')
    view.rerender(<DetailsRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('List the running')).toBeTruthy()
    args.append(' jobs"}')
    view.rerender(<DetailsRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('List the running jobs')).toBeTruthy()
    const argsRaw = JSON.stringify({ description: 'List the running jobs' })
    const started: StartedToolCall = {
      ...props.block, phase: 'start', args: PartialArguments.fromText(argsRaw), argsRaw,
    }
    view.rerender(<DetailsRow {...props} phase="start" block={started} />)
    expect(view.getByText('List the running jobs')).toBeTruthy()
    const settled: ToolResultNode = {
      kind: 'tool-result', seq: 3, time: 3, callId: 'call', callTime: 2, name: 'job_list',
      args: started.args, call: { name: 'job_list', argsRaw }, isError: false, subCalls: [],
      content: [{ type: 'text', text: 'j1 [bash] running — Build' }],
    }
    view.rerender(<DetailsRow {...props} phase="result" block={settled} />)
    expect(view.queryByText('List the running jobs', { exact: true })).toBeNull()
    fireEvent.click(view.getByRole('button', { expanded: false }))
    expect(view.getByText('Build')).toBeTruthy()
    expect(view.getByText('j1')).toBeTruthy()
  })

  it('names patch files once the streamed patch text completes', () => {
    const args = new PartialArguments()
    const props = preparation('apply_patch', args)
    const view = render(<FileMutationRow {...props} />)
    args.append(String.raw`{"input":"*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new`)
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(toolRowModel('apply_patch', props.block, '/workspace').summary).toBe('')
    expect(view.queryByText('src/a.ts')).toBeNull()
    args.append(String.raw`\n*** End Patch"}`)
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('Edit')).toBeTruthy()
    expect(view.getByText('src/a.ts')).toBeTruthy()
  })

  it('retains the file row through streamed arguments, dispatch, and result', () => {
    const args = new PartialArguments()
    const props = preparation('write', args)
    const view = render(<FileMutationRow {...props} />)
    const preparingRow = view.container.querySelector('[data-tool="write"]')
    args.append('{"file_path":"hello')
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(view.queryByRole('button')).toBeNull()
    args.append('.txt"')
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('hello.txt')).toBeTruthy()
    expect(view.queryByText('1KB')).toBeNull()
    args.append(',"content":"hello')
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('hello.txt')).toBeTruthy()
    expect(view.getByText('1KB')).toBeTruthy()
    args.append('"}')
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('1KB')).toBeTruthy()
    fireEvent.click(view.getByText('hello.txt'))
    expect(props.openFile).not.toHaveBeenCalled()
    const started: StartedToolCall = {
      phase: 'start', args: PartialArguments.fromText('{"file_path":"hello.txt","content":"hello"}'), callId: 'call', name: 'write', turn: 1, step: 1, time: 2, subCalls: [],
      argsRaw: '{"file_path":"hello.txt","content":"hello"}',
    }
    view.rerender(<FileMutationRow {...props} phase="start" block={started} />)
    const row = view.container.querySelector('[data-tool="write"]')
    expect(row).toBe(preparingRow)
    expect(view.getByText('hello.txt')).toBeTruthy()
    expect(view.container.querySelector('[data-state="running"]')).not.toBeNull()
    expect(view.getByText('1KB')).toBeTruthy()
    expect(row?.textContent).toMatch(/1KB.*\+1 -0/)
    fireEvent.click(view.getByText('hello.txt'))
    expect(props.openFile).not.toHaveBeenCalled()
    const result: ToolResultNode = {
      kind: 'tool-result', seq: 3, time: 3, callId: 'call', callTime: 2,
      name: 'write', args: PartialArguments.fromText(started.argsRaw),
      call: { name: 'write', argsRaw: started.argsRaw }, content: [], isError: false, subCalls: [],
      meta: { operation: 'create', path: '/workspace/hello.txt' },
    }
    view.rerender(<FileMutationRow {...props} phase="result" block={result} />)
    expect(view.container.querySelector('[data-tool="write"]')).toBe(row)
    expect(view.container.querySelector('[data-state="ok"]')).not.toBeNull()
    expect(view.getByText('1KB')).toBeTruthy()
    expect(row?.textContent).toMatch(/1KB.*\+1 -0/)
    fireEvent.click(view.getByRole('button', { name: 'hello.txt' }))
    expect(props.openFile).toHaveBeenCalledWith('/workspace/hello.txt')
  })

  it('keeps the combined edit size before diff totals in every stage', () => {
    const argsRaw = JSON.stringify({ file_path: 'hello.txt', old_string: 'a'.repeat(600), new_string: 'b'.repeat(425) })
    const args = PartialArguments.fromText(argsRaw)
    const props = preparation('edit', args)
    const view = render(<FileMutationRow {...props} />)
    const row = view.container.querySelector('[data-tool="edit"]')
    expect(view.getByText('2KB')).toBeTruthy()
    const started: StartedToolCall = { ...props.block, phase: 'start', argsRaw }
    view.rerender(<FileMutationRow {...props} phase="start" block={started} />)
    expect(row?.textContent).toMatch(/2KB.*\+1 -1/)
    const result: ToolResultNode = {
      kind: 'tool-result', seq: 3, time: 3, callId: 'call', callTime: 2,
      name: 'edit', args, call: { name: 'edit', argsRaw }, content: [], isError: false, subCalls: [],
      meta: { diffs: [{ path: 'hello.txt', oldText: 'before', newText: 'after' }] },
    }
    view.rerender(<FileMutationRow {...props} phase="result" block={result} />)
    expect(view.container.querySelector('[data-tool="edit"]')).toBe(row)
    expect(row?.textContent).toMatch(/2KB.*\+1 -1/)
  })

  it('retains the generic title and tool-name rule when arguments arrive', () => {
    const name = 'custom_tool'
    const props = preparation(name)
    const view = render(<GenericToolCard {...props} />)
    expect(view.getByText('Tool call', { exact: true })).toBeTruthy()
    expect(toolRowModel(name, props.block).summary).toBe(name)
    expect(view.queryByRole('button')).toBeNull()
    const started: StartedToolCall = {
      phase: 'start', args: PartialArguments.fromText('{"prompt":"Inspect this file"}'), callId: 'call', name, turn: 1, step: 1, time: 2, subCalls: [],
      argsRaw: '{"prompt":"Inspect this file"}',
    }
    view.rerender(<GenericToolCard {...props} phase="start" block={started} />)
    expect(view.getByText('Tool call', { exact: true })).toBeTruthy()
    expect(view.getByText('custom_tool · Inspect this file', { exact: true })).toBeTruthy()
    expect(view.getByRole('button', { expanded: false })).toBeTruthy()
    const result: ToolResultNode = {
      kind: 'tool-result', seq: 3, time: 3, callId: 'call', callTime: 2,
      name, args: PartialArguments.fromText(started.argsRaw),
      call: { name, argsRaw: started.argsRaw }, content: [], isError: false, subCalls: [],
    }
    view.rerender(<GenericToolCard {...props} phase="result" block={result} />)
    expect(view.getByText('Tool call', { exact: true })).toBeTruthy()
    expect(view.getByText('custom_tool · Inspect this file', { exact: true })).toBeTruthy()
  })

  it('updates edit progress when the combined strings cross a kilobyte', () => {
    const args = new PartialArguments()
    args.append(`{"file_path":"hello.txt","old_string":"${'a'.repeat(600)}","new_string":"`)
    const props = preparation('edit', args)
    const view = render(<FileMutationRow {...props} />)
    expect(view.getByText('1KB')).toBeTruthy()
    args.append('b'.repeat(424))
    expect(args.refresh()).toBe(false)
    args.append('b')
    expect(args.refresh()).toBe(true)
    view.rerender(<FileMutationRow {...props} block={{ ...props.block }} />)
    expect(view.getByText('2KB')).toBeTruthy()
  })

  it('shows a streamed Bash description without enabling expansion', () => {
    const args = new PartialArguments()
    args.append('{"description":"List files')
    const view = render(<BashRow {...preparation('bash', args)} useSessions={vi.fn()} />)
    expect(view.container.querySelector('[data-state="preparing"]')).not.toBeNull()
    expect(view.getByText('List files')).toBeTruthy()
    expect(view.queryByRole('button')).toBeNull()
  })
})
