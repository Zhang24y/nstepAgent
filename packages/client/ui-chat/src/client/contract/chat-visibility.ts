/** Chat-only row visibility; durable events remain intact. */
import type { ChatNode } from './chat-nodes.ts'

/**
 * Exclude complete system prompts and permission commands.
 * Section-attributed in-history system prompt updates remain visible.
 * @param node - projected Chat node.
 * @returns whether the node contributes a visible Chat row.
 */
export function isVisibleChatNode(node: ChatNode): boolean {
  if (node.kind === 'command' && node.data.name === 'permission') return false
  return node.visibility === 'visible'
    && (node.kind !== 'system-prompt' || node.data.message !== undefined)
}
