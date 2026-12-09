/** Recorded job lists and receipts for the compact detail body. */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallBlock } from './tool-call-model.ts'
import type { ToolDetailsModel } from '../components/ToolDetails.tsx'
import { detailBadge, detailList, type DetailItem, type DetailTranslate } from './detail-model-shared.ts'
import { parsedToolCall, singleResultText } from './raw-tool-call.ts'

type Translate = TranslateNS<'conversation'>

const OUTPUT_TRUNCATED = '\n[output truncated]'

function arg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value : ''
}

function receipt(title: string, badge: DetailItem['badge'], t: DetailTranslate, description?: string): ToolDetailsModel {
  return {
    ...detailList([{ title, badge, fields: [], ...(description === undefined ? {} : { description }) }], `${title} · ${badge.label}`, t),
    expandedSummary: title,
  }
}

function jobList(text: string, t: DetailTranslate): ToolDetailsModel | null {
  if (text === '(no background jobs)') return detailList([], t('detail.jobs.count', { count: 0 }), t)
  const items: DetailItem[] = []
  for (const line of text.split('\n')) {
    const match = /^(\S+) \[([^\]]+)\] (\S+) — (.*)$/u.exec(line)
    if (match === null) return null
    const [, id, kind, state, title] = match
    if (id === undefined || kind === undefined || state === undefined || title === undefined) return null
    items.push({ title, subtitle: id, badge: detailBadge(state, t), fields: [{ label: t('detail.field.type'), value: kind }] })
  }
  return detailList(items, t('detail.jobs.count', { count: items.length }), t)
}

/**
 * Derive the job tools' lists and receipts from a successful recorded result, retaining
 * generic output for failures or unsupported data.
 * @param block - Logged root or nested Tool call and its optional result.
 * @param t - Conversation dictionary translator.
 * @returns Localized detail data, or null for raw input/output.
 */
export function detailsCardModel(block: ToolCallBlock, t: Translate): ToolDetailsModel | null {
  if (!('kind' in block) || block.isError) return null
  const call = parsedToolCall(block)
  if (call === null) return null
  const text = singleResultText(block)
  if (text === undefined) return null
  switch (call.name) {
    case 'job_list': return jobList(text, t)
    case 'job_output': {
      const target = arg(call.args, 'job_id')
      const match = /\n\[status: ([^,\]\n]+)(?:, ([^\]\n]+))?\]$/u.exec(text)
      if (match === null || match[1] === undefined) return null
      const output = text.slice(0, match.index)
      const truncated = output.endsWith(OUTPUT_TRUNCATED)
      const code = truncated ? output.slice(0, -OUTPUT_TRUNCATED.length) : output
      const description = [match[2], truncated ? t('detail.output.truncated') : undefined]
        .filter((value): value is string => value !== undefined).join(' · ')
      return {
        ...detailList([{ title: target, badge: detailBadge(match[1], t), fields: [], ...(description === '' ? {} : { description }), code: { text: code } }], `${target} · ${detailBadge(match[1], t).label}`, t),
        expandedSummary: target,
      }
    }
    case 'job_kill': {
      const target = arg(call.args, 'job_id')
      if (text === `requested cancellation of job ${target}`) return receipt(target, { label: t('detail.receipt.cancel'), tone: 'warning' }, t, arg(call.args, 'reason'))
      if (text.startsWith(`job ${target} had already finished `)) return receipt(target, { label: t('detail.receipt.alreadyFinished'), tone: 'neutral' }, t)
      return null
    }
    default: return null
  }
}
