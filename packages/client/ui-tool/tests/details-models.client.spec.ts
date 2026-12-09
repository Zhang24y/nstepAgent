/** Job detail adapters accept the exact recorded result text and retain safe fallback paths. */
import { describe, expect, it } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en, zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { statusLine } from '@deepseek-ai/dsh-tool-jobs/src/render.ts'
import { detailBadge, detailList } from '../src/client/tool/models/detail-model-shared.ts'
import { detailsCardModel } from '../src/client/tool/models/details-card-model.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

const t = makeTranslate(en, commonEn)

function output(name: string, text: string, args: Record<string, unknown> = {}): ToolResultNode {
  return {
    kind: 'tool-result', seq: 10, time: 2_000, callTime: 1_000, callId: `${name}-1`,
    name, args: PartialArguments.fromText(JSON.stringify(args)),
    call: { name, argsRaw: JSON.stringify(args) }, content: [{ type: 'text', text }], isError: false, subCalls: [],
  }
}

function details(name: string, text: string, args: Record<string, unknown> = {}) {
  return detailsCardModel(output(name, text, args), t)
}

describe('shared detail values', () => {
  it('localizes a recorded job status and keeps an unknown one verbatim', () => {
    const translate = makeTranslate(zh, commonZh)
    expect(detailBadge('completed', t)).toEqual({ label: 'Completed', tone: 'success' })
    expect(detailBadge('killed', translate)).toEqual({ label: '已取消', tone: 'warning' })
    expect(detailBadge('failed', t)).toEqual({ label: 'Failed', tone: 'error' })
    expect(detailBadge('error', t)).toEqual({ label: 'Failed', tone: 'error' })
    expect(detailBadge('running', translate)).toEqual({ label: '运行中', tone: 'info' })
    expect(detailBadge('unknown', t)).toEqual({ label: 'unknown', tone: 'neutral' })
    expect(detailList([], 'none', t)).toMatchObject({ summary: 'none', caption: 'Recorded result', empty: 'No results' })
  })
})

describe('job detail adapters', () => {
  it('presents the background-job list with its recorded status and type', () => {
    const translate = makeTranslate(zh, commonZh)
    const listed = detailsCardModel(output('job_list', 'j1 [bash] running — Build\nj2 [pwsh] completed — Test'), translate)
    expect(listed?.summary).toBe('2 个后台任务')
    expect(listed?.items).toEqual([
      { title: 'Build', subtitle: 'j1', badge: { label: '运行中', tone: 'info' }, fields: [{ label: '类型', value: 'bash' }] },
      { title: 'Test', subtitle: 'j2', badge: { label: '已完成', tone: 'success' }, fields: [{ label: '类型', value: 'pwsh' }] },
    ])
    expect(detailsCardModel(output('job_list', '(no background jobs)'), t)).toMatchObject({ items: [], summary: '0 background jobs', empty: 'No results' })
  })

  it('expands job output with its status, qualifier, and truncation notice', () => {
    expect(details('job_output', `hello\n[output truncated]\n${statusLine({ status: 'completed' })}`, { job_id: 'j1' })?.items[0])
      .toMatchObject({ title: 'j1', badge: { label: 'Completed' }, description: 'Output truncated', code: { text: 'hello' } })
    expect(details('job_output', `hello\n${statusLine({ status: 'completed', detail: 'exit code: 0' })}`, { job_id: 'j1' })?.items[0])
      .toMatchObject({ description: 'exit code: 0', code: { text: 'hello' } })
    expect(details('job_output', `hello\n${statusLine({ status: 'completed' })}`, { job_id: 'j1' })?.items[0]?.description).toBeUndefined()
    expect(details('job_output', `hello\n${statusLine({ status: 'completed' })}`, { job_id: 'j1' })?.expandedSummary).toBe('j1')
    // A non-string job id leaves the title empty rather than inventing one.
    expect(details('job_output', `hello\n${statusLine({ status: 'running' })}`, { job_id: 7 })?.items[0]?.title).toBe('')
  })

  it('renders the kill receipts and keeps unexpected wording generic', () => {
    expect(details('job_kill', 'requested cancellation of job j1', { job_id: 'j1', reason: 'stop' })?.items[0])
      .toMatchObject({ title: 'j1', badge: { label: 'Cancellation requested', tone: 'warning' }, description: 'stop' })
    expect(details('job_kill', 'requested cancellation of job j1', { job_id: 'j1' })?.summary).toContain('Cancellation requested')
    expect(details('job_kill', 'job j1 had already finished completed', { job_id: 'j1' })?.items[0])
      .toMatchObject({ title: 'j1', badge: { label: 'Already finished', tone: 'neutral' } })
    expect(details('job_kill', 'unexpected', { job_id: 'j1' })).toBeNull()
    expect(details('unknown', 'x')).toBeNull()
  })

  it('keeps malformed or unsuccessful results on the generic path', () => {
    expect(details('job_list', 'j1 without brackets')).toBeNull()
    expect(details('job_list', '')).toBeNull()
    expect(details('job_output', 'no status line', { job_id: 'j1' })).toBeNull()
    const block = output('job_list', '(no background jobs)')
    expect(detailsCardModel({ ...block, isError: true }, t)).toBeNull()
    expect(detailsCardModel({ ...block, call: null }, t)).toBeNull()
    expect(detailsCardModel({ ...block, call: { name: 'job_list', argsRaw: '{' } }, t)).toBeNull()
    expect(detailsCardModel({ ...block, content: [] }, t)).toBeNull()
    expect(detailsCardModel({ ...block, content: [...block.content, { type: 'text', text: 'Extra' }] }, t)).toBeNull()
    expect(detailsCardModel({ phase: 'start', args: PartialArguments.fromText('{}'), callId: 'c1', name: 'job_list', argsRaw: '{}', turn: 1, step: 1, time: 1000, subCalls: [] }, t)).toBeNull()
    // A PTC dispatch child of a job tool reads the same way.
    expect(detailsCardModel({ ...block, parentCallId: 'parent' }, t)?.summary).toBe('0 background jobs')
  })
})
