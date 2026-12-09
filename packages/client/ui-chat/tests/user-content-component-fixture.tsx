/** Production user content for component units; registry integration uses SlotTestRuntime. */
import { createElement, type ComponentProps } from 'react'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UserTextInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createUserTextFixture } from '../../ui-conversation/tests/user-text-component-fixture.client.tsx'
import type { UserContentInput } from '../src/client/contract/slots.ts'
import { UserContent } from '../src/client/chat/UserContent.tsx'

/**
 * Bind real text parsing and business renderers for one component-test lifetime.
 * @returns renderer accepting prepared content and Chat locale.
 */
export function createUserContentFixture() {
  const renderUserText = createUserTextFixture()
  return (
    input: UserContentInput,
    t: PropsLocale<'chat'>['t'],
  ) => {
    const renderFactory: PropsRenderFactories['renderFactorySlot'] = (name, owner) => {
      if (name !== 'conversation.user.text') throw new Error(`Unexpected user content Factory: ${name}`)
      return renderUserText(owner as UserTextInput)
    }
    return createElement(UserContent, { ...input, renderFactorySlot: renderFactory, t } as ComponentProps<typeof UserContent>)
  }
}
