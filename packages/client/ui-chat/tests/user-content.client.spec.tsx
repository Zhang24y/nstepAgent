import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
// @vitest-environment jsdom
import { useState, type ReactNode } from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent, type RenderResult, within } from '@testing-library/react'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { PropsRenderFactories, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UserContentAttachment, UserContentData, UserContentInput } from '../src/client/contract/slots.ts'
import { UserContent } from '../src/client/chat/UserContent.tsx'
import { en, NS, zh } from '../src/client/locale.ts'
import type { UserTextInjected } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { UserTextRegistry } from '../../ui-conversation/src/client/conversation/user-text-registry.ts'
import { UserText, PlainUserText, SessionReference } from '../../ui-conversation/src/client/user-text/UserText.tsx'
import { sessionReferenceRule } from '../../ui-conversation/src/client/user-text/session-reference-rule.ts'
import { collapseWhitespaceRule, trimWhitespaceRule } from '../../ui-conversation/src/client/user-text/whitespace-rules.ts'

afterEach(cleanup)

const file: FileAttachmentRef = {
  attachmentId: brandString<AttachmentId>(`sha256:${'b'.repeat(64)}`), name: 'notes.txt', bytes: 23,
}
const filePart: UserContentAttachment = { type: 'file', file }
const empty: UserContentData = { text: '', attachments: [], extraBlocks: [] }
const USER_STACK = '[data-slot="root"] > [data-slot-factory="conversation.chat.user.content"]:only-child > :only-child'
type RenderSeats = PropsRenderSlots<'conversation.approval.detail'> & PropsRenderFactories

async function bench() {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  locale.register('common', { en: commonEn, zh: commonZh })
  locale.register(NS, { en, zh })
  locale.setLocale('en')
  runtime.slots.installLocale(locale)
  await runtime.mount({ inject: ['slots'], apply: (ctx) => {
    ctx.slots.provideRoot({ props: { useContextMenu: contextMenuHook() } })
    const userText = new UserTextRegistry(ctx)
    for (const rule of [sessionReferenceRule, collapseWhitespaceRule, trimWhitespaceRule]) {
      userText.register(rule)
    }
    ctx.slots.registerFactory({
      name: 'conversation.user.text', scope: 'session', inline: true,
      children: { 'conversation.user.text.node': { kind: 'keyed', scope: 'session', inline: true } },
      inject: (): UserTextInjected => ({
        hooks: { userTextRevision: {
          getSnapshot: () => userText.getSnapshot(), subscribe: listener => userText.subscribe(listener),
        } },
        createUserTextEvaluator: () => userText.createEvaluator(),
        reportTransformFailure: (error: unknown): never => { throw error },
      }),
    }, UserText)
    ctx.slots.register({ name: 'conversation.user.text.node', key: 'text' }, PlainUserText)
    ctx.slots.register({ name: 'conversation.user.text.node', key: 'session' }, SessionReference)
  } })
  const mountContent = () => runtime.mount({ inject: ['slots'], apply: (ctx) => {
    ctx.slots.registerFactory({ name: 'conversation.chat.user.content', scope: 'session', locale: NS }, UserContent)
  } })
  const owner = await mountContent()
  await runtime.sessions.add({ id: 'user-content' })
  const session = runtime.sessions.retainFor(runtime.ctx, brandString<SessionId>('user-content'))
  const captured: { seats?: RenderSeats; setContent?: (content: ReactNode) => void } = {}
  await runtime.root.declare({
    'conversation.approval.detail': { kind: 'single', scope: 'session' },
  }, function TestRoot(props) {
    const [content, setContent] = useState<ReactNode>(null)
    captured.seats = props
    captured.setContent = setContent
    return content
  })
  const view = runtime.renderRoot()
  const { seats, setContent } = captured
  if (seats === undefined || setContent === undefined) throw new Error('User content fixture root did not render')
  const { SessionProvider } = seats
  const factory = (input: UserContentInput) => seats.renderFactorySlot('conversation.chat.user.content', input)
  const render = (content: ReactNode, scoped = true): RenderResult => {
    const update = (next: ReactNode): void => {
      act(() => { setContent(scoped ? <SessionProvider session={session}>{next}</SessionProvider> : next) })
    }
    update(content)
    return { ...view, rerender: update }
  }
  return { runtime, locale, owner, mountContent, factory, render, SessionProvider }
}

describe('user Content Factory', () => {
  it('renders prepared text directly without a row, admission markers, time, or copy controls', async () => {
    const b = await bench()
    const text = '**literal user text**\nsecond line'
    const view = b.render(b.factory({ content: { ...empty, text }, facts: {} }))
    const textNode = view.getByText('**literal user text** second line')
    expect(textNode.textContent).toBe(text)
    expect(textNode.closest('div')?.matches(`${USER_STACK} > [data-message-bubble]:only-child`)).toBe(true)
    expect(view.container.querySelector('strong, time, [role="status"], [data-pending-steering], [data-submission-echo]')).toBeNull()
    expect(view.queryAllByRole('button')).toHaveLength(0)
    expect(view.container.querySelector('[data-message-attachments]')).toBeNull()
    expect(b.runtime.factoryOf('conversation.chat.user.content')).toMatchObject({
      component: UserContent, scope: 'session', locale: 'chat',
    })
  })

  it('keeps file attachments in their prepared order', async () => {
    const b = await bench()
    const content: UserContentData = {
      ...empty, text: 'Prepared text', attachments: [filePart, { type: 'file', file: { ...file, name: 'last.md' } }],
    }
    const view = b.render(b.factory({ content, facts: {} }))
    const attachments = view.container.querySelector('[data-message-attachments]')
    expect([...attachments?.children ?? []].map(child => child.textContent)).toEqual(['notes.txtTXT 23B', 'last.mdMD 23B'])
    expect(view.getByTitle('notes.txt')).toBeTruthy()
    expect(view.getByText('Prepared text')).toBeTruthy()
    expect(view.queryAllByRole('button')).toHaveLength(0)
  })

  it('reuses one prepared value in unrelated parents', async () => {
    const b = await bench()
    await b.runtime.sessions.add({ id: 'other-user-content' })
    const other = b.runtime.sessions.retainFor(b.runtime.ctx, brandString<SessionId>('other-user-content'))
    const content: UserContentData = Object.freeze({
      text: 'Already prepared', attachments: Object.freeze([filePart]), extraBlocks: Object.freeze([]),
    })
    const input: UserContentInput = { content, facts: {} }
    const { SessionProvider } = b
    const view = b.render(<>
      <section data-testid="first">{b.factory(input)}</section>
      <aside data-testid="second"><SessionProvider session={other}>{b.factory(input)}</SessionProvider></aside>
    </>)
    for (const parent of ['first', 'second']) {
      const section = within(view.getByTestId(parent))
      expect(section.getByText('Already prepared')).toBeTruthy()
      expect(section.getByTitle('notes.txt')).toBeTruthy()
    }
  })

  it('binds live Chat locale labels for reference summaries and opaque extra blocks', async () => {
    const b = await bench()
    const block = { type: 'future-block', value: 'x'.repeat(20_001) }
    const content: UserContentData = { ...empty, extraBlocks: [block], referenceLabels: ['Alpha', 'Beta'] }
    const view = b.render(b.factory({ content, facts: {} }))
    expect(view.getByText('Referenced session · Alpha, Beta')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '▸ Extra content block' }))
    expect(view.container.querySelector('pre')?.textContent).toContain('"type": "future-block"')
    expect(view.container.querySelector('pre')?.textContent).toContain(
      `… truncated, ${JSON.stringify(block, null, 2).length} characters total`,
    )
    act(() => { b.locale.setLocale('zh') })
    expect(view.getByText('引用会话 · Alpha、Beta')).toBeTruthy()
    expect(view.getByRole('button', { name: '▾ 附加内容块' })).toBeTruthy()
    expect(view.container.querySelector('pre')?.textContent).toContain(
      `… 已截断，共 ${JSON.stringify(block, null, 2).length} 字符`,
    )
  })

  it('keeps an empty prepared value empty', async () => {
    const b = await bench()
    const view = b.render(b.factory({ content: empty, facts: {} }))
    expect(view.container.textContent).toBe('')
    expect(view.container.querySelector(`${USER_STACK}:empty`)).not.toBeNull()
    expect(view.container.querySelector('[data-message-attachments]')).toBeNull()
    expect(view.queryAllByRole('button')).toHaveLength(0)
  })

  it('removes live content on owner disposal and renders it again after registration', async () => {
    const b = await bench()
    const view = b.render(b.factory({ content: { ...empty, text: 'Reusable content' }, facts: {} }))
    expect(view.getByText('Reusable content')).toBeTruthy()
    await b.owner.dispose()
    expect(view.queryByText('Reusable content')).toBeNull()
    expect(() => b.runtime.factoryOf('conversation.chat.user.content')).toThrow('no definition')
    await b.mountContent()
    expect(view.getByText('Reusable content')).toBeTruthy()
  })

  it('requires a Session binding even when the prepared value has no attachments', async () => {
    const b = await bench()
    const message = "strict session factory 'conversation.chat.user.content' rendered without a scope binding"
    const suppressExpectedError = (event: ErrorEvent): void => {
      if (event.error instanceof Error && event.error.message === message) event.preventDefault()
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    window.addEventListener('error', suppressExpectedError)
    try {
      expect(() => b.render(b.factory({ content: { ...empty, text: 'Unbound content' }, facts: {} }), false))
        .toThrow(message)
    } finally {
      window.removeEventListener('error', suppressExpectedError)
      error.mockRestore()
    }
  })
})
