import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandId } from '@deepseek-ai/dsh-commands/types'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import { isVisibleChatNode } from '../src/client/contract/chat-visibility.ts'

const placement = {
  key: 'command:test', id: 'test', target: 'chat', anchorSeq: 1,
  location: { kind: 'unresolved' }, visibility: 'visible',
} as const

function command(args: string | null, outcome: ChatNode<'command'>['data']['outcome'], name: string | null = 'plan'): ChatNode<'command'> {
  return {
    ...placement, kind: 'command',
    data: { kind: 'command', seq: 1, time: 0, commandId: brandString<CommandId>('test'), name, args, outcome },
  }
}

describe('Chat-only command visibility', () => {
  it.each(['on', 'off', null, ''])('keeps a completed command visible whatever its arguments %j', (args) => {
    for (const outcome of [null, { kind: 'success', text: 'done' }, { kind: 'error', text: 'The operation failed' }] as const) {
      const node = command(args, outcome)
      const before = JSON.stringify(node)
      expect(isVisibleChatNode(node)).toBe(true)
      expect(JSON.stringify(node)).toBe(before)
    }
  })

  it('shows only section-attributed system prompt updates', () => {
    const prompt = (data: ChatNode<'system-prompt'>['data']): ChatNode<'system-prompt'> => ({ ...placement, kind: 'system-prompt', data })
    expect(isVisibleChatNode(prompt({ text: '# Prompt' }))).toBe(false)
    expect(isVisibleChatNode(prompt({ text: '# Whole prompt', update: true }))).toBe(false)
    const message = { reset: false, notices: [], changes: [{ name: 'plan:status', change: 'updated' as const, text: 'off', notices: [] }] }
    expect(isVisibleChatNode(prompt({ text: 'off', update: true, message }))).toBe(true)
    expect(isVisibleChatNode({ ...prompt({ text: 'off', update: true, message }), visibility: 'hidden' })).toBe(false)
  })

  it('keeps the existing permission and explicit hidden-node policies', () => {
    expect(isVisibleChatNode(command('on', { kind: 'error', text: 'failure' }, 'permission'))).toBe(false)
    expect(isVisibleChatNode({ ...command('on', { kind: 'error', text: 'failure' }), visibility: 'hidden' })).toBe(false)
  })
})

it('hides complete system prompts and permission commands but shows context injections', () => {
  const prompt: ChatNode<'system-prompt'> = { ...placement, kind: 'system-prompt', data: { text: 'system instructions' } }
  const context: ChatNode<'context'> = {
    ...placement, kind: 'context',
    data: {
      kind: 'context', seq: 1, time: 0, content: [{ type: 'text', text: 'context' }], source: null,
      producer: { role: 'inject', label: null }, form: null,
    },
  }
  expect(isVisibleChatNode(prompt)).toBe(false)
  expect(isVisibleChatNode(context)).toBe(true)
})
