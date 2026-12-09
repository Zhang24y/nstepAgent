/** Recorded-value formatting shared by the job detail adapters. */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolDetailItem, ToolDetailsModel } from '../components/ToolDetails.tsx'

/** Translator supplied by the conversation slot. */
export type DetailTranslate = TranslateNS<'conversation'>
/** A compact detail row derived from durable tool output. */
export type DetailItem = ToolDetailItem

const STATUS_KEYS = {
  running: 'detail.status.running',
  failed: 'detail.status.failed', error: 'detail.status.failed',
  completed: 'detail.status.completed',
  killed: 'detail.status.killed',
} as const

/**
 * Give a recorded job status its localized name and a static semantic color.
 * @param status - Result status, retained verbatim when the vocabulary is unknown.
 * @param t - Conversation translator.
 * @returns A badge that does not imply a live subscription.
 */
export function detailBadge(status: string, t: DetailTranslate): DetailItem['badge'] {
  const key = Object.hasOwn(STATUS_KEYS, status) ? STATUS_KEYS[status as keyof typeof STATUS_KEYS] : undefined
  const tone = status === 'completed' ? 'success'
    : status === 'failed' || status === 'error' ? 'error'
      : status === 'killed' ? 'warning'
        : status === 'running' ? 'info' : 'neutral'
  return { label: key === undefined ? status : t(key), tone }
}

/**
 * Give a result list consistent historical context and empty-state copy.
 * @param items - Recorded result rows.
 * @param summary - Collapsed-row summary.
 * @param t - Conversation translator.
 * @returns A complete compact detail model.
 */
export function detailList(items: readonly DetailItem[], summary: string, t: DetailTranslate): ToolDetailsModel {
  return { items, summary, caption: t('detail.recordedResult'), empty: t('detail.empty') }
}
