/** Production UserText assembly for component units that supply their own outer Slot seats. */
import { Context } from '@deepseek-ai/cordis'
import { createElement, type ComponentProps, type ReactNode } from 'react'
import { onTestFinished } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { UserTextInput, UserTextNodeOwnerProps } from '../src/client/contract/slots.ts'
import type { UserTextNode } from '../src/client/contract/user-text.ts'
import { UserTextRegistry } from '../src/client/conversation/user-text-registry.ts'
import { QuotedUserText } from '@deepseek-ai/dsh-message-quotes/src/client/QuotedUserText.tsx'
import { quoteRule } from '@deepseek-ai/dsh-message-quotes/src/client/quote-rule.ts'
import { UserText, PlainUserText, SessionReference } from '../src/client/user-text/UserText.tsx'
import { sessionReferenceRule } from '../src/client/user-text/session-reference-rule.ts'
import { collapseWhitespaceRule, trimWhitespaceRule } from '../src/client/user-text/whitespace-rules.ts'
import { createSecretRule } from '../../ui-secret-mask/src/client/secret-rule.ts'
import { SecretText } from '../../ui-secret-mask/src/client/SecretText.tsx'
import { zh as secretMaskZh } from '../../ui-secret-mask/src/client/locales.ts'

type UserTextProps = ComponentProps<typeof UserText>

/**
 * Bind the production evaluator and node components without replacing matching or display behavior.
 * Integration tests install the actual Slot registrations separately.
 * @returns renderer accepting the production Factory's input fields.
 */
export function createUserTextFixture(): (input: UserTextInput) => ReactNode {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const registry = new UserTextRegistry(ctx)
  for (const rule of [
    quoteRule, createSecretRule(), sessionReferenceRule, collapseWhitespaceRule, trimWhitespaceRule,
  ]) registry.register(rule)
  const useUserTextRevision = bindSnapshotSelector({
    getSnapshot: () => registry.getSnapshot(),
    subscribe: listener => registry.subscribe(listener),
  })
  const createUserTextEvaluator = () => registry.createEvaluator()
  const reportTransformFailure = (error: unknown): never => { throw error }
  const t = makeTranslate(secretMaskZh, commonZh)
  const renderSlot: UserTextProps['renderSlot'] = (name: string, input: object, options?: { fallback?: ReactNode }) => {
    if (name !== 'conversation.user.text.node') throw new Error(`Unexpected UserText Slot: ${name}`)
    const owner = input as UserTextNodeOwnerProps & { node: UserTextNode }
    switch (owner.node.id) {
      // The production components only read these owner and locale seats in these units.
      case 'quote': return createElement(QuotedUserText, owner as ComponentProps<typeof QuotedUserText>)
      case 'secret': return createElement(SecretText, { ...owner, t } as ComponentProps<typeof SecretText>)
      case 'text': return createElement(PlainUserText, owner as ComponentProps<typeof PlainUserText>)
      case 'session': return createElement(SessionReference, owner as ComponentProps<typeof SessionReference>)
      default: return options?.fallback ?? null
    }
  }
  const renderText = (input: UserTextInput) => createElement(UserText, {
    ...input,
    useUserTextRevision, createUserTextEvaluator, reportTransformFailure, renderSlot,
  } as UserTextProps)
  return renderText
}
