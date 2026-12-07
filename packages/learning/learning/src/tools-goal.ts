/**
 * Goal-dialogue tools: mounted into a goal-dialogue agent's scope by its preset.
 * The agent asks its questions as cards and uses `submit_goal_proposal` to hand the learner a goal to confirm.
 * @module @deepseek-ai/dsh-learning/tools-goal
 */

import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-learning'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { ACK_OUTPUT, GOAL_PROPOSAL_PARAMETERS, parseGoalProposal } from './tool-schemas.ts'
import { registerCardTool } from './tools-card.ts'

/** Cordis plugin name. */
export const name = 'learning-goal-tools'

/** The scoped tool registry and the learning service these tools write to. */
export const inject = ['tools', 'learning']

/** Register `submit_goal_proposal`, and the card each question arrives as, in the mounting agent's scope. */
export function apply(ctx: Context): void {
  registerCardTool(ctx)
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'submit_goal_proposal',
    description: '提交你对目标的理解。对话信息够了就调用一次；用户会在页面上确认，或者告诉你哪里不对。',
    parameters: GOAL_PROPOSAL_PARAMETERS,
    output: ACK_OUTPUT,
    // oxlint-disable-next-line typescript/require-await -- a tool's execute is a Promise by contract; a refusal thrown here must reject it
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new HarnessError('submit_goal_proposal runs only inside a goal dialogue', 'LEARNING_NOT_TEACHING')
      ctx.learning.submitGoalProposal(session.id, parseGoalProposal(args))
      return { recorded: true }
    },
  })), 'learning: goal proposal tool')
}
