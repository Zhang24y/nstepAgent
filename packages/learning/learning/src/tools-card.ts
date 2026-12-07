/**
 * The card tool, as both the goal-dialogue tools and the tutoring tools mount it: the agent ends one of
 * its turns with a card, and the learning service stores it for the page to take the learner's answer.
 * @module @deepseek-ai/dsh-learning/tools-card
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-learning'
import { createShowCardTool } from './runtime-tools.ts'

/**
 * Register `show_card` in the mounting agent's scope; the cards it shows are stored through the learning service.
 * @param ctx - the agent's scope, carrying the tool registry and the learning service.
 */
export function registerCardTool(ctx: Context): void {
  ctx.effect(() => ctx.tools.register(createShowCardTool({
    show: (sessionId, card, callId) => { ctx.learning.showCard(sessionId, card, callId) },
  })), 'learning: card tool')
}
