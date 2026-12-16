/**
 * Model-facing parameter schemas and argument parsers shared by the learning tools.
 * @module @deepseek-ai/dsh-learning/tool-schemas
 */

import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ParameterSchemaSpec, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import { cardViolations, normalizeCardAnswer } from './domain.ts'
import type {
  AlternativeActionProposal,
  BranchProposal,
  CodeLanguage,
  EvidenceSubmission,
  GapFlagSubmission,
  GoalChangeSubmission,
  GoalProposalSubmission,
  LearningCard,
  LearningMastery,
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
/** What a decision's schema offers for a knowledge item's mastery: `demonstrated` is granted by evidence alone. */
const REPORTABLE_MASTERY = ['unknown', 'introduced', 'developing', 'needs_review'] as const satisfies readonly LearningMastery[]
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

/**
 * A list of answers with each answer once: two spellings that a fill compares as equal are one answer.
 * @param answers - the answers as the model wrote them.
 * @returns the first of each.
 */
function onceEach(answers: readonly string[]): string[] {
  const seen = new Set<string>()
  return answers.filter((answer) => {
    const key = normalizeCardAnswer(answer)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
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
  title: { type: 'string', required: true, description: '一句话的目标，不超过 25 个字。' },
  description: { type: 'string', required: true, description: '完整的目标描述，包含用户提到的范围和限制；给后面的环节看，可以长。' },
  understanding: { type: 'string', required: true, description: '两三句话、不超过 100 个字，只写基础、想达到、时间、范围各栏放不下的东西：差距在哪里、先做哪一部分、你按什么假设来写；不要复述各栏已有的内容，开头和结尾也不要是「你想……」「你现在……」这样的重述。用户会在页面上确认，要让他一眼看出你理解对了。对他说话，用「你」或者不写人称，不要把他叫「用户」。' },
  scope: {
    type: 'array',
    items: { type: 'string' },
    description: '目标范围内的要点，2 到 5 条，每条一句、不超过 20 个字。',
  },
  limits: {
    type: 'array',
    items: { type: 'string' },
    description: '不做的部分和硬性的截止日期，每条不超过 20 个字；不要把基础和时间再说一遍。没有就给空数组。',
  },
  baseline: { type: 'string', description: '用户已有的基础和相关经验，一两句话。' },
  expectations: { type: 'string', description: '用户期望达到的结果，一两句话。' },
  timeConstraint: { type: 'string', description: '用户能投入的时间，一句话；没问到就按目标估一个，并写明是估计。' },
  changeReason: { type: 'string', description: '修订时：用户想改什么，一句话。' },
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
    scope: optionalStringList(input.scope, 'scope').map(point => point.trim()),
    limits: optionalStringList(input.limits, 'limits').map(point => point.trim()),
    baseline: optionalString(input.baseline, 'baseline'),
    expectations: optionalString(input.expectations, 'expectations'),
    timeConstraint: optionalString(input.timeConstraint, 'timeConstraint'),
    changeReason: optionalString(input.changeReason, 'changeReason'),
  }
}

/** Parameters of `record_evidence`. */
export const EVIDENCE_PARAMETERS = {
  concept: { type: 'string', required: true, description: '这条证据对应的知识点：学习上下文里「相关知识点的掌握情况」有的，照抄那里的名字；没有再起一个短名字，名字后面不带说明。' },
  evidenceType: { type: 'string', enum: EVIDENCE_TYPES, required: true, description: '证据的类型。' },
  content: { type: 'string', required: true, description: '逐字引用用户的话或代码。' },
  outcome: { type: 'string', enum: EVIDENCE_OUTCOMES, required: true, description: 'pass 表示用户做对了；fail 表示没做对。' },
  criteria: { type: 'array', items: { type: 'integer' }, description: '这条证据证明了完成标准的第几项（从 0 开始），至少写一项。用户的回答没有证明任何一项时，不调用这个工具。' },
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
  title: { type: 'string', description: '一句话的标题：explain 是讲解的题目，replies 是用户在回答什么；choice、fill 可以不写，题目在 question 里，写了就是这是什么练习（「认音 1」）。纯文字，不带 Markdown 记号，不要把 question 再写一遍。' },
  body: { type: 'string', description: '正文（markdown，可以用列表、表格和代码块）。不要用字符拼出示意图（横线、竖线、星号凑成的图在页面上对不齐）。中文句子里用「」引号，不用英文直引号；只有代码才用代码块和行内代码。explain 是讲解；replies 的问题也可以写在这里。' },
  question: { type: 'string', description: '题目，一句话，只写要用户答的那一问。choice、fill 用；title 和 body 里不要再写一遍。' },
  options: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', required: true, description: '一个选项的原文，纯文字，不带 Markdown 记号。' },
        correct: { type: 'boolean', required: true, description: '是不是正确答案。' },
      },
    },
    description: '单选题的选项：2 到 5 个，恰好一个的 correct 是 true。choice 用。',
  },
  accepted: {
    type: 'array',
    items: { type: 'string' },
    description: '填空题算对的写法，可以列几种，比较时不分大小写，不看空白和标点的写法（「...」和「…」算一样）。不列就由你来判断对错。fill 用。',
  },
  explanation: { type: 'string', description: '用户作答之后给他看的一两句讲解。choice、fill 用。' },
  chips: {
    type: 'array',
    items: { type: 'string' },
    description: '卡片下面的快捷回应：1 到 6 个，每个尽量在 20 个字以内，最多 40 个。用户点一下，等于说了这句话，后面不会再跟别的内容。它就是用户自己要说的一句话：纯文字，不带 Markdown 记号，也不加「用户：」这类前缀。每一句都要替他说出具体内容：他可能卡在哪里（「第 2 个音我不确定」），或者想要什么（「换个例子」）。不要放「好了」「写完了」「画完了，说结果」「我有一个问题」这类回应：用户点了它，你什么内容也拿不到。fill 和 choice 卡片的快捷回应只放求助的话，不放答案，也不放「我记得，先答」这种说了还没答的话。要用户报数、写答案、交东西时，出 fill 或 code 卡片，它们有输入的地方。',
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
    accepted: onceEach(optionalStringList(input.accepted, 'accepted').map(item => item.trim())),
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
        concept: { type: 'string', required: true, description: '这一条对应的知识点：写它的名字，学习上下文里有的照抄。' },
        passed: { type: 'boolean', required: true, description: '用户是否通过了这一条。' },
        feedback: { type: 'string', description: '给用户的一句反馈。' },
      },
    },
    description: '这一题问到的那条标准的判定；还没出题问过的标准不写。',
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

/** The sizes a step comes in, smallest first. */
export const STEP_SIZES = ['small', 'standard', 'large'] as const
/** How hard a step is for the learner. */
const STEP_DIFFICULTIES = ['gentle', 'moderate', 'stretch'] as const

/** The fields of one step, as the recommended one and each of its other sizes carry them. */
const STEP_FIELDS = {
  actionType: { type: 'string', enum: ACTION_TYPES, required: true, description: '这一步是学、练、读、做、复习还是回答一个问题。' },
  title: { type: 'string', required: true, description: '这一步的题目，不超过 20 个字，纯文字，不带编号和 Markdown 记号。' },
  summary: { type: 'string', required: true, description: '一句话说这一步让用户做什么，不超过 40 个字，纯文字。' },
  tasks: {
    type: 'array',
    items: { type: 'string' },
    description: '这一步要让用户做的 2 到 4 件事（最多 4 条），每条一件事、不超过 20 个字，纯文字，不写编号。写具体做的事，不要把 successCriteria 换个说法再写一遍。',
  },
  description: { type: 'string', required: true, description: '给带学的智能体看的完整说明：这一步要做什么、怎么带。可以长。' },
  estimatedMinutes: { type: 'integer', description: '预计投入的分钟数。' },
  successCriteria: {
    type: 'array',
    items: { type: 'string' },
    description: '2 到 4 条完成标准（最多 4 条），每条一句话、不超过 30 个字，写成不看资料时能做到的事（比如「不看资料，能说出医疗险怎么赔」），必须可以验证：能凭他在对话里写下或选出的内容来判，不写「脱口而出」「不卡壳」这种看不出来的。纯文字。这些字是摆给用户看的：用「你」或者不写人称，不要把他叫「用户」。在补课支线里，这里逐字照抄支线的最低要求。',
  },
  relatedKnowledge: { type: 'array', items: { type: 'string' }, description: '这一步会练到的知识点，每个一个短名字（两到八个字），按验证了什么来起（「断点自诊」，不是「口语能力」）。还没开始学的内容不列进来。' },
  toolTier: { type: 'string', enum: TOOL_TIERS, description: '这一步允许的工具档位，默认 none。' },
  size: {
    type: 'string',
    enum: STEP_SIZES,
    required: true,
    description: '步子大小。small：只推进一个最小的点，带着做，预计 10 到 20 分钟。standard：推进一个完整的要点，预计 25 到 45 分钟。large：一次推进一个阶段或几个要点，用户自己做的部分多，预计 60 到 90 分钟。',
  },
  difficulty: {
    type: 'string',
    enum: STEP_DIFFICULTIES,
    required: true,
    description: '这一步对这位用户的难度，按内容定。同一件事范围越大越难：小步不高于标准，标准不高于整段。gentle：轻松，多半是他已经会的。moderate：适中，有新东西。stretch：有挑战，要他自己想清楚很多。',
  },
} satisfies ParameterSchemaSpec

/** Parameters of `submit_next_step`. */
export const NEXT_STEP_PARAMETERS = {
  decision: { type: 'string', enum: DECISIONS, required: true, description: '你为用户选定的决定。' },
  rationale: { type: 'string', required: true, description: '第一句说为什么是这一种步子而不是另外两种，和另外两种各比一处：多做了什么、少做了什么（30 个字以内）；后面说为什么是这一步。用户会在页面上看到：直接对他说，用「你」称呼他，不要把他叫「用户」。' },
  // Number or null: a model that cannot say writes null, and that is the one field it may.
  confidence: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '你对这个决定的把握，0 到 1；拿不准就填 null。' },
  sessionSummary: { type: 'string', description: '刚结束的对话里发生了什么：用户懂了什么、卡在哪里。' },
  knowledgeUpdates: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        concept: { type: 'string', required: true, description: '知识点的名字。' },
        description: { type: 'string', description: '它现在的进展：哪一部分验证过了，哪一部分还没练到。' },
        mastery: {
          type: 'string', enum: REPORTABLE_MASTERY, required: true, description: '掌握程度。「已掌握」只能由证据产生，这里不报。introduced 是接触过但还没做对；还没开始学的知识点不报。',
        },
      },
    },
    description: '对各知识点掌握程度的更新：刚刚完成的那一步练到的知识点都报一次。',
  },
  // nextAction, alternativeActions, and branchProposal stay plain objects rather than object-or-null
  // unions: a union reports only "matched 0 branches", while a plain object names the field that is
  // wrong. The prompt says to omit them.
  nextAction: {
    type: 'object',
    additionalProperties: false,
    properties: STEP_FIELDS,
    description: '你推荐的那一种步子；resume_mainline 和 pause 不需要，这时省略这个字段。',
  },
  alternativeActions: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...STEP_FIELDS,
        rationale: { type: 'string', required: true, description: '一句话、30 个字以内：这一种步子比另外两种多做什么、少做什么，什么情况下选它；要和他真实的情况对得上，不替它说好话。对他说话，开头不带「适合」两个字。' },
      },
    },
    description: '同一步的另外两种步子，恰好两个，和 nextAction 的 size 三者各不相同（small、standard、large 各一个）。每个字段都要完整填写。clarify_goal 不要给。',
  },
  branchProposal: {
    type: 'object',
    additionalProperties: false,
    properties: {
      knowledgeGap: { type: 'string', required: true, description: '缺什么。' },
      whyRequired: { type: 'string', required: true, description: '为什么必须补。' },
      minimumScope: { type: 'string', required: true, description: '最低补到什么程度。' },
      successCriteria: {
        type: 'array', items: { type: 'string' }, required: true,
        description: '支线的最低掌握要求，1 到 4 条，每条一句话、不超过 60 个字，写成不看资料时能做到的事。支线里每定一步，三种步子的 successCriteria 都逐字照抄这些要求，可以再各加一条自己的：一步的证据只算到原样带着的最低要求上。',
      },
      exitCondition: { type: 'string', required: true, description: '什么时候结束支线。' },
      returnPoint: { type: 'string', required: true, description: '回主线之后从哪里继续。' },
    },
    description: 'start_branch 必须给出；其他决定省略这个字段。',
  },
} satisfies ParameterSchemaSpec

/** Read the fields of one step, as `nextAction` and each of `alternativeActions` carries them. */
function parseStep(step: Record<string, unknown>, label: string): NextActionProposal {
  return {
    actionType: enumValue(step.actionType, ACTION_TYPES, `${label}.actionType`),
    title: requireString(step.title, `${label}.title`),
    summary: requireString(step.summary, `${label}.summary`),
    tasks: optionalStringList(step.tasks, `${label}.tasks`),
    description: requireString(step.description, `${label}.description`),
    estimatedMinutes: optionalInteger(step.estimatedMinutes, `${label}.estimatedMinutes`),
    successCriteria: optionalStringList(step.successCriteria, `${label}.successCriteria`),
    relatedKnowledge: optionalStringList(step.relatedKnowledge, `${label}.relatedKnowledge`),
    toolTier: step.toolTier === undefined ? 'none' : enumValue(step.toolTier, TOOL_TIERS, `${label}.toolTier`),
    size: enumValue(step.size, STEP_SIZES, `${label}.size`),
    difficulty: enumValue(step.difficulty, STEP_DIFFICULTIES, `${label}.difficulty`),
  } satisfies NextActionProposal
}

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
    nextAction: next === null ? null : parseStep(next, 'nextAction'),
    alternativeActions: records(input.alternativeActions ?? [], 'alternativeActions').map((item, index) => ({
      ...parseStep(item, `alternativeActions[${index}]`),
      rationale: requireString(item.rationale, `alternativeActions[${index}].rationale`),
    }) satisfies AlternativeActionProposal),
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
