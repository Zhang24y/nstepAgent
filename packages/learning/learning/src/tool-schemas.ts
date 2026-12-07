/**
 * Model-facing parameter schemas and argument parsers shared by the learning tools.
 * @module @deepseek-ai/dsh-learning/tool-schemas
 */

import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ParameterSchemaSpec, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import { cardViolations } from './domain.ts'
import type {
  BranchProposal,
  CodeLanguage,
  EvidenceSubmission,
  GapFlagSubmission,
  GoalChangeSubmission,
  GoalProposalSubmission,
  LearningCard,
  NextActionProposal,
  NextStepSubmission,
  VerificationVerdict,
} from './types.ts'

const DECISIONS = [
  'start_learning', 'practice', 'read', 'build', 'review', 'clarify_goal', 'start_branch', 'resume_mainline', 'pause',
] as const
const ACTION_TYPES = ['learn', 'practice', 'read', 'build', 'review', 'explore', 'clarify'] as const
const TOOL_TIERS = ['none', 'code', 'full'] as const
const MASTERY = ['unknown', 'introduced', 'developing', 'demonstrated', 'needs_review'] as const
const EVIDENCE_TYPES = ['recall', 'explanation', 'exercise', 'code', 'summary'] as const
const EVIDENCE_OUTCOMES = ['pass', 'fail'] as const
const CARD_KINDS = ['explain', 'choice', 'fill', 'replies', 'code'] as const
const CODE_LANGUAGES: readonly CodeLanguage[] = ['python', 'javascript', 'bash']

/**
 * Report one malformed model-supplied value as an argument error the model can correct.
 * @param value - the value the model gave
 * @param field - the field's name, for the error
 * @returns the value.
 */
export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new ToolArgsError([`${field} must be a string`])
  return value
}

/**
 * Read an optional model-supplied string; an absent value reads as empty.
 * @param value - the value the model gave
 * @param field - the field's name, for the error
 * @returns the value, or an empty string.
 */
export function optionalString(value: unknown, field: string): string {
  if (value === undefined || value === null) return ''
  return requireString(value, field)
}

/**
 * Read a model-supplied list of strings; an absent value reads as empty.
 * @param value - the value the model gave
 * @param field - the field's name, for the error
 * @returns the list, or an empty list.
 */
export function optionalStringList(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new ToolArgsError([`${field} must be an array of strings`])
  return value.map((item, index) => requireString(item, `${field}[${index}]`))
}

/**
 * Read a model-supplied list of safe integers; an absent value reads as empty.
 * @param value - the value the model gave
 * @param field - the field's name, for the error
 * @returns the list, or an empty list.
 */
export function optionalIntegerList(value: unknown, field: string): number[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new ToolArgsError([`${field} must be an array of integers`])
  return value.map((item, index) => {
    if (typeof item !== 'number' || !Number.isSafeInteger(item)) throw new ToolArgsError([`${field}[${index}] must be an integer`])
    return item
  })
}

/**
 * Read an optional model-supplied integer; an absent value reads as null.
 * @param value - the value the model gave
 * @param field - the field's name, for the error
 * @returns the number, or null.
 */
export function optionalInteger(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new ToolArgsError([`${field} must be an integer`])
  return value
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  const text = requireString(value, field)
  if (!(allowed as readonly string[]).includes(text)) throw new ToolArgsError([`${field} must be one of ${allowed.join(', ')}`])
  return text as T
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ToolArgsError([`${field} must be an object`])
  return value as Record<string, unknown>
}

function records(value: unknown, field: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new ToolArgsError([`${field} must be an array of objects`])
  return value.map((item, index) => record(item, `${field}[${index}]`))
}

/** A tool output rendered to the model as one JSON text block. */
export interface TextOutput<O extends ValueSchemaSpec> {
  readonly schema: O
  render(_args: unknown, value: unknown): { type: 'text'; text: string }[]
}

/** Declare a JSON-valued tool output that the model reads as text. */
function jsonOutput<O extends ValueSchemaSpec>(schema: O): TextOutput<O> {
  return {
    schema,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  }
}

/** Parameters of `submit_goal_proposal`. */
export const GOAL_PROPOSAL_PARAMETERS = {
  kind: { type: 'string', enum: ['create', 'revise'], required: true, description: 'create 建立新目标；revise 修订已有目标。' },
  title: { type: 'string', required: true, description: '一句话的目标。' },
  description: { type: 'string', required: true, description: '完整的目标描述，含范围和限制。' },
  understanding: { type: 'string', required: true, description: '你对目标的复述，用户会在页面上确认。' },
  baseline: { type: 'string', description: '用户已有的基础和相关经验。' },
  expectations: { type: 'string', description: '用户期望达到的结果。' },
  timeConstraint: { type: 'string', description: '用户能投入的时间。' },
  changeReason: { type: 'string', description: '修订时：用户想改什么。' },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `submit_goal_proposal`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the submission.
 */
export function parseGoalProposal(args: unknown): GoalProposalSubmission {
  const input = record(args, 'arguments')
  return {
    kind: enumValue(input.kind, ['create', 'revise'], 'kind'),
    title: requireString(input.title, 'title'),
    description: requireString(input.description, 'description'),
    understanding: requireString(input.understanding, 'understanding'),
    baseline: optionalString(input.baseline, 'baseline'),
    expectations: optionalString(input.expectations, 'expectations'),
    timeConstraint: optionalString(input.timeConstraint, 'timeConstraint'),
    changeReason: optionalString(input.changeReason, 'changeReason'),
  }
}

/** Parameters of `record_evidence`. */
export const EVIDENCE_PARAMETERS = {
  concept: { type: 'string', required: true, description: '这条证据对应的知识点。' },
  evidenceType: { type: 'string', enum: EVIDENCE_TYPES, required: true, description: '证据的类型。' },
  content: { type: 'string', required: true, description: '逐字引用用户的话或代码。' },
  outcome: { type: 'string', enum: EVIDENCE_OUTCOMES, required: true, description: 'pass 表示用户做对了；fail 表示没做对。' },
  criteria: { type: 'array', items: { type: 'integer' }, description: '这条证据证明了完成标准的第几项（从 0 开始）。' },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `record_evidence`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the submission.
 */
export function parseEvidence(args: unknown): EvidenceSubmission {
  const input = record(args, 'arguments')
  return {
    concept: requireString(input.concept, 'concept'),
    evidenceType: enumValue(input.evidenceType, EVIDENCE_TYPES, 'evidenceType'),
    content: requireString(input.content, 'content'),
    outcome: enumValue(input.outcome, EVIDENCE_OUTCOMES, 'outcome'),
    criteria: optionalIntegerList(input.criteria, 'criteria'),
  }
}

/** The value `record_evidence` returns: how the action's criteria stand now. */
export const EVIDENCE_OUTPUT = jsonOutput({
  type: 'object',
  additionalProperties: false,
  properties: {
    coveredCriteria: { type: 'array', items: { type: 'integer' }, required: true },
    pendingCriteria: { type: 'array', items: { type: 'integer' }, required: true },
    allCovered: { type: 'boolean', required: true },
  },
})

/** A value shaped like {@link EvidenceResult}, as `EVIDENCE_OUTPUT` infers it. */
export type EvidenceOutputValue = { coveredCriteria: number[]; pendingCriteria: number[]; allCovered: boolean }

/** Parameters of `flag_gap`. */
export const GAP_FLAG_PARAMETERS = {
  gap: { type: 'string', required: true, description: '用户缺的前置知识。' },
  whyItBlocks: { type: 'string', required: true, description: '它怎么挡住当前这一步。' },
  minimumNeeded: { type: 'string', required: true, description: '补到什么程度就够。' },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `flag_gap`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the submission.
 */
export function parseGapFlag(args: unknown): GapFlagSubmission {
  const input = record(args, 'arguments')
  return {
    gap: requireString(input.gap, 'gap'),
    whyItBlocks: requireString(input.whyItBlocks, 'whyItBlocks'),
    minimumNeeded: requireString(input.minimumNeeded, 'minimumNeeded'),
  }
}

/** Parameters of `propose_goal_change`. */
export const GOAL_CHANGE_PARAMETERS = {
  title: { type: 'string', required: true, description: '修订后的目标，一句话。' },
  description: { type: 'string', required: true, description: '修订后的完整目标描述。' },
  reason: { type: 'string', required: true, description: '为什么要调整。' },
  reuseAnalysis: { type: 'string', description: '已有的学习成果里哪些还能用。' },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `propose_goal_change`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the submission.
 */
export function parseGoalChange(args: unknown): GoalChangeSubmission {
  const input = record(args, 'arguments')
  return {
    title: requireString(input.title, 'title'),
    description: requireString(input.description, 'description'),
    reason: requireString(input.reason, 'reason'),
    reuseAnalysis: optionalString(input.reuseAnalysis, 'reuseAnalysis'),
  }
}

/** Parameters of `show_card`. */
export const SHOW_CARD_PARAMETERS = {
  kind: {
    type: 'string',
    enum: CARD_KINDS,
    required: true,
    description: 'explain 是讲解；replies 是提问，让用户点一个回答，不判对错；choice 是要判对错的单选题，必须给 options（每个选项带 correct）；fill 是要判对错的填空题，可以给 accepted；code 是让用户在卡片里写代码、自己点运行、再把结果交给你的练习。',
  },
  title: { type: 'string', description: '一句话的标题：explain 是讲解的题目，replies 是用户在回答什么。' },
  body: { type: 'string', description: '正文（markdown，可以用列表和代码块）。explain 是讲解；replies 的问题也可以写在这里。' },
  question: { type: 'string', description: '题目。choice、fill 用。' },
  options: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', required: true, description: '一个选项的原文。' },
        correct: { type: 'boolean', required: true, description: '是不是正确答案。' },
      },
    },
    description: '单选题的选项：2 到 5 个，恰好一个的 correct 是 true。choice 用。',
  },
  accepted: {
    type: 'array',
    items: { type: 'string' },
    description: '填空题算对的写法，可以列几种，比较时不分大小写、不看首尾空白和句末标点。不列就由你来判断对错。fill 用。',
  },
  explanation: { type: 'string', description: '用户作答之后给他看的一两句讲解。choice、fill 用。' },
  chips: {
    type: 'array',
    items: { type: 'string' },
    description: '卡片下面的快捷回应：1 到 6 个，每个尽量在 20 个字以内，最多 40 个。用户点一下，等于说了这句话，后面不会再跟别的内容。',
  },
  language: { type: 'string', enum: CODE_LANGUAGES, description: 'code 卡片的代码用什么语言运行；不填是 python。' },
  starter: { type: 'string', description: 'code 卡片的格子里预先写好的开头代码，可以不填。' },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `show_card`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the card.
 */
export function parseShowCard(args: unknown): LearningCard {
  const input = record(args, 'arguments')
  const options = input.options === undefined || input.options === null ? [] : records(input.options, 'options')
  const card: LearningCard = {
    kind: enumValue(input.kind, CARD_KINDS, 'kind'),
    title: optionalString(input.title, 'title').trim(),
    body: optionalString(input.body, 'body').trim(),
    question: optionalString(input.question, 'question').trim(),
    options: options.map((option, position) => {
      if (typeof option.correct !== 'boolean') throw new ToolArgsError([`options[${position}].correct must be a boolean`])
      return { text: requireString(option.text, `options[${position}].text`).trim(), correct: option.correct }
    }),
    accepted: optionalStringList(input.accepted, 'accepted').map(item => item.trim()),
    explanation: optionalString(input.explanation, 'explanation').trim(),
    chips: optionalStringList(input.chips, 'chips').map(item => item.trim()),
    // A model that leaves the language out, or writes null for it, gets the language most learners write.
    language: input.language === undefined || input.language === null ? 'python' : enumValue(input.language, CODE_LANGUAGES, 'language'),
    starter: optionalString(input.starter, 'starter'),
  }
  const violations = cardViolations(card)
  if (violations.length > 0) throw new ToolArgsError(violations)
  return card
}

/** An acknowledgement: the record is stored and waits for the learner. */
export const ACK_OUTPUT = jsonOutput({
  type: 'object',
  additionalProperties: false,
  properties: { recorded: { type: 'boolean', required: true } },
})

/** Parameters of `submit_verification`. */
export const VERIFICATION_PARAMETERS = {
  userAnswer: { type: 'string', required: true, description: '逐字引用用户的回答。' },
  verdicts: {
    type: 'array',
    required: true,
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        index: { type: 'integer', required: true, description: '完成标准的序号（从 0 开始）。' },
        concept: { type: 'string', required: true, description: '这一条对应的知识点。' },
        passed: { type: 'boolean', required: true, description: '用户是否通过了这一条。' },
        feedback: { type: 'string', description: '给用户的一句反馈。' },
      },
    },
    description: '对每一条待验证的完成标准给出判定。',
  },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `submit_verification`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the submission.
 */
export function parseVerification(args: unknown): { userAnswer: string; verdicts: VerificationVerdict[] } {
  const input = record(args, 'arguments')
  const list = input.verdicts
  if (!Array.isArray(list)) throw new ToolArgsError(['verdicts must be an array of objects'])
  return {
    userAnswer: requireString(input.userAnswer, 'userAnswer'),
    verdicts: list.map((item, position) => {
      const verdict = record(item, `verdicts[${position}]`)
      const index = verdict.index
      const passed = verdict.passed
      if (typeof index !== 'number' || !Number.isSafeInteger(index)) {
        throw new ToolArgsError([`verdicts[${position}].index must be an integer`])
      }
      if (typeof passed !== 'boolean') throw new ToolArgsError([`verdicts[${position}].passed must be a boolean`])
      return {
        index,
        concept: requireString(verdict.concept, `verdicts[${position}].concept`),
        passed,
        feedback: optionalString(verdict.feedback, `verdicts[${position}].feedback`),
      }
    }),
  }
}

/** The value `submit_verification` returns. */
export const VERIFICATION_OUTPUT = jsonOutput({
  type: 'object',
  additionalProperties: false,
  properties: {
    completed: { type: 'boolean', required: true },
    pendingCriteria: { type: 'array', items: { type: 'integer' }, required: true },
  },
})

/** A value shaped like {@link VerificationResult}, as `VERIFICATION_OUTPUT` infers it. */
export type VerificationOutputValue = { completed: boolean; pendingCriteria: number[] }

/** Parameters of `submit_next_step`. */
export const NEXT_STEP_PARAMETERS = {
  decision: { type: 'string', enum: DECISIONS, required: true, description: '你为用户选定的决定。' },
  rationale: { type: 'string', required: true, description: '为什么是这一步，用户会在页面上看到。' },
  // Number or null: a model that cannot say writes null, and that is the one field it may.
  confidence: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '你对这个决定的把握，0 到 1；拿不准就填 null。' },
  sessionSummary: { type: 'string', description: '刚结束的对话里发生了什么：用户懂了什么、卡在哪里。' },
  knowledgeUpdates: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        concept: { type: 'string', required: true },
        description: { type: 'string' },
        mastery: { type: 'string', enum: MASTERY, required: true },
      },
    },
    description: '对各知识点掌握程度的更新。',
  },
  // Both stay plain objects rather than object-or-null unions: a union reports only "matched 0
  // branches", while a plain object names the field that is wrong. The prompt says to omit them.
  nextAction: {
    type: 'object',
    additionalProperties: false,
    properties: {
      actionType: { type: 'string', enum: ACTION_TYPES, required: true },
      title: { type: 'string', required: true, description: '这一步的标题。' },
      description: { type: 'string', required: true, description: '这一步要做什么。' },
      estimatedMinutes: { type: 'integer', description: '预计投入的分钟数。' },
      successCriteria: { type: 'array', items: { type: 'string' }, description: '可验证的完成标准。' },
      relatedKnowledge: { type: 'array', items: { type: 'string' }, description: '这一步涉及的知识点。' },
      toolTier: { type: 'string', enum: TOOL_TIERS, description: '这一步允许的工具档位，默认 none。' },
    },
    description: '下一步行动；resume_mainline 和 pause 不需要，这时省略这个字段。',
  },
  branchProposal: {
    type: 'object',
    additionalProperties: false,
    properties: {
      knowledgeGap: { type: 'string', required: true, description: '缺什么。' },
      whyRequired: { type: 'string', required: true, description: '为什么必须补。' },
      minimumScope: { type: 'string', required: true, description: '最低补到什么程度。' },
      successCriteria: { type: 'array', items: { type: 'string' }, description: '支线的最低掌握要求。' },
      exitCondition: { type: 'string', required: true, description: '什么时候结束支线。' },
      returnPoint: { type: 'string', required: true, description: '回主线之后从哪里继续。' },
    },
    description: 'start_branch 必须给出；其他决定省略这个字段。',
  },
} satisfies ParameterSchemaSpec

/**
 * Parse the arguments of `submit_next_step`.
 * @param args - the model's arguments, as parsed JSON
 * @returns the submission.
 */
export function parseNextStep(args: unknown): NextStepSubmission {
  const input = record(args, 'arguments')
  const next = input.nextAction === undefined || input.nextAction === null ? null : record(input.nextAction, 'nextAction')
  const branch = input.branchProposal === undefined || input.branchProposal === null ? null
    : record(input.branchProposal, 'branchProposal')
  const confidence = input.confidence
  return {
    decision: enumValue(input.decision, DECISIONS, 'decision'),
    rationale: requireString(input.rationale, 'rationale'),
    confidence: confidence === undefined || confidence === null ? null : Number(confidence),
    sessionSummary: optionalString(input.sessionSummary, 'sessionSummary'),
    knowledgeUpdates: records(input.knowledgeUpdates ?? [], 'knowledgeUpdates').map((item, index) => ({
      concept: requireString(item.concept, `knowledgeUpdates[${index}].concept`),
      description: optionalString(item.description, `knowledgeUpdates[${index}].description`),
      mastery: enumValue(item.mastery, MASTERY, `knowledgeUpdates[${index}].mastery`),
    })),
    nextAction: next === null ? null : {
      actionType: enumValue(next.actionType, ACTION_TYPES, 'nextAction.actionType'),
      title: requireString(next.title, 'nextAction.title'),
      description: requireString(next.description, 'nextAction.description'),
      estimatedMinutes: optionalInteger(next.estimatedMinutes, 'nextAction.estimatedMinutes'),
      successCriteria: optionalStringList(next.successCriteria, 'nextAction.successCriteria'),
      relatedKnowledge: optionalStringList(next.relatedKnowledge, 'nextAction.relatedKnowledge'),
      toolTier: next.toolTier === undefined ? 'none' : enumValue(next.toolTier, TOOL_TIERS, 'nextAction.toolTier'),
    } satisfies NextActionProposal,
    branchProposal: branch === null ? null : {
      knowledgeGap: requireString(branch.knowledgeGap, 'branchProposal.knowledgeGap'),
      whyRequired: requireString(branch.whyRequired, 'branchProposal.whyRequired'),
      minimumScope: requireString(branch.minimumScope, 'branchProposal.minimumScope'),
      successCriteria: optionalStringList(branch.successCriteria, 'branchProposal.successCriteria'),
      exitCondition: requireString(branch.exitCondition, 'branchProposal.exitCondition'),
      returnPoint: requireString(branch.returnPoint, 'branchProposal.returnPoint'),
    } satisfies BranchProposal,
  }
}
