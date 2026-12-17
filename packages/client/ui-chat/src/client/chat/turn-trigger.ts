/** Presentation of durable non-human messages claimed to begin a Turn. */
import type { ContextMessageNode } from '../contract/snapshot.ts'
import type { ChatKey } from '../locale.ts'

/** Existing primitive glyph selected for a Turn trigger's source family. */
export type TurnTriggerIcon = 'continue' | 'github' | 'job' | 'plugin' | 'request' | 'schedule' | 'webhook'

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function field(source: Record<string, unknown>, key: string): string {
  return typeof source[key] === 'string' ? source[key] : ''
}

/**
 * Describe a waking message using its recorded source.
 * @param node - durable context, including the original notification body.
 * @returns localized title, source-family icon, the sentence said of it once opened where the source has its own, and
 * compact presentation for continuation receipts.
 */
export function turnTriggerDetails(node: ContextMessageNode): {
  title: ChatKey
  icon: TurnTriggerIcon
  explanation?: ChatKey
  compact?: true
} {
  const source = record(node.source)
  const kind = field(source, 'kind')
  let title: ChatKey = 'message.trigger.request'
  let icon: TurnTriggerIcon = 'request'
  let explanation: ChatKey | undefined
  switch (kind) {
    case 'retry':
      if (node.content.length === 0) return { title: 'message.continuation.requested', icon: 'continue', compact: true }
      break
    case 'webhook': {
      const github = field(source, 'provider') === 'github'
      title = github ? 'message.trigger.github' : 'message.trigger.webhook'
      icon = github ? 'github' : 'webhook'
      break
    }
    case 'schedule':
      title = 'message.trigger.schedule'
      icon = 'schedule'
      break
    case 'tool-jobs':
      title = 'message.trigger.job'
      icon = 'job'
      break
    case 'cordis-host-runner':
      title = 'message.trigger.plugin'
      icon = 'plugin'
      break
    // A request the learning product sends for the learner, as when a button starts a step, is no notification: the
    // sentence under it says who sent the words.
    case 'nstep-learning':
      title = 'message.trigger.learning'
      explanation = 'message.trigger.learningExplanation'
      break
    default:
      // Custom sources remain visible without attributing unrecorded identity or success.
      break
  }
  return explanation === undefined ? { title, icon } : { title, icon, explanation }
}
