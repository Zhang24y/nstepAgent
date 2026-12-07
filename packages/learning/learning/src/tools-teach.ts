/**
 * Tutoring tools: mounted into a tutoring agent's scope by its preset. The
 * agent records evidence, reports knowledge gaps, and proposes goal changes;
 * it never chooses the next step.
 * @module @deepseek-ai/dsh-learning/tools-teach
 */

import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-learning'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { registerCardTool } from './tools-card.ts'
import {
  ACK_OUTPUT,
  EVIDENCE_OUTPUT,
  EVIDENCE_PARAMETERS,
  GAP_FLAG_PARAMETERS,
  GOAL_CHANGE_PARAMETERS,
  parseEvidence,
  parseGapFlag,
  parseGoalChange,
} from './tool-schemas.ts'

/** Cordis plugin name. */
export const name = 'learning-teach-tools'

/** The scoped tool registry and the learning service these tools write to. */
export const inject = ['tools', 'learning']

/** Register the tutoring tools, and the card every tutoring turn ends with, in the mounting agent's scope. */
export function apply(ctx: Context): void {
  registerCardTool(ctx)
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'record_evidence',
    description: '记下用户亲手产出的一条证据：不看资料答对、自己写出代码、清楚复述。「说懂了」不算证据。',
    parameters: EVIDENCE_PARAMETERS,
    output: EVIDENCE_OUTPUT,
    // oxlint-disable-next-line typescript/require-await -- a tool's execute is a Promise by contract; a refusal thrown here must reject it
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new HarnessError('record_evidence runs only inside a tutoring conversation', 'LEARNING_NOT_TEACHING')
      return ctx.learning.recordEvidence(session.id, parseEvidence(args))
    },
  })), 'learning: evidence tool')
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'flag_gap',
    description: '报告用户缺一个前置知识、不补就进行不下去。要不要为此绕出去补课由用户决定；报告之后继续带完当前这一步。',
    parameters: GAP_FLAG_PARAMETERS,
    output: ACK_OUTPUT,
    // oxlint-disable-next-line typescript/require-await -- a tool's execute is a Promise by contract; a refusal thrown here must reject it
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new HarnessError('flag_gap runs only inside a tutoring conversation', 'LEARNING_NOT_TEACHING')
      ctx.learning.flagGap(session.id, parseGapFlag(args))
      return { recorded: true }
    },
  })), 'learning: gap flag tool')
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'propose_goal_change',
    description: '建议调整长期目标。用户确认之后才生效。',
    parameters: GOAL_CHANGE_PARAMETERS,
    output: ACK_OUTPUT,
    // oxlint-disable-next-line typescript/require-await -- a tool's execute is a Promise by contract; a refusal thrown here must reject it
    async execute(args, exec) {
      const session = exec.agent?.session
      if (session === undefined) throw new HarnessError('propose_goal_change runs only inside a tutoring conversation', 'LEARNING_NOT_TEACHING')
      ctx.learning.proposeGoalChange(session.id, parseGoalChange(args))
      return { recorded: true }
    },
  })), 'learning: goal change tool')
}
