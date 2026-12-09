// The marker stays at the checkpoint position.

import { memo } from 'react'
import { IconApiOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { CompactionSummaryNode } from '../contract/snapshot.ts'
import css from './MessageItem.module.css'

interface CompactionItemProps {
  node: CompactionSummaryNode
  /** Optional command title for a manual compaction folded into this marker. */
  title?: string
  /** Command settlement text used when structured compaction counts are unavailable. */
  fallbackSummary?: string | null
  /** The owning view's locale seat. */
  t: ChatViewSlotProps['t']
}

/**
 * Renders the model-history compaction marker.
 * @param props - the marker node off the snapshot cache.
 * @returns the marker row.
 */
export const CompactionItem = memo(function CompactionItem({ node, title, fallbackSummary, t }: CompactionItemProps) {
  const summary = node.shadowedItemCount !== null && node.shadowedTokenCount !== null
    ? t('message.compaction.completed', {
      items: node.shadowedItemCount,
      tokens: node.shadowedTokenCount,
    })
    : fallbackSummary ?? t('message.compaction.landed')
  return (
    <div className={css.compactionRow} data-compaction-seq={node.seq}>
      <div className={css.compactionMarker}>
        <span className={css.compactionLeading} aria-hidden="true">
          <IconApiOutlineRegular />
        </span>
        <span className={css.compactionTitle}>{title ?? t('message.compaction')}</span>
        <span className={css.compactionSep} aria-hidden />
        <span className={css.compactionSummary}>{summary}</span>
      </div>
    </div>
  )
})
