import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Paths through the learning service that many tests start from or pass along: a goal the model
 * proposes, a first step, a tutoring agent that calls one of its tools, and a decision that settles.
 */
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { vi } from 'vitest'
import type {
  AlternativeActionProposal, GoalProposalSubmission, LearningAction, LearningDecision, LearningToolTier, NextActionProposal,
  NextStepSubmission,
} from '../src/types.ts'
import type { Harness, HarnessOptions, Reply } from './harness.ts'
import { PROVIDER, callsTool, learnerSays, says, startLearning, wire } from './harness.ts'

/** A request that is never cancelled, as the pages send. */
export const signal = (): AbortSignal => new AbortController().signal

/** What the goal-dialogue agent submits for a new goal. */
export const GOAL = {
  kind: 'create' as const,
  title: '学会写自动化脚本',
  description: '用 Python 处理每天的记录。',
  understanding: '你想用 Python 自动整理每天的记录。',
  scope: ['读写表格', '整理成想要的格式'],
  limits: ['不做网页'],
  baseline: '会一点 Python',
  expectations: '能自己写出脚本',
  timeConstraint: '每周五小时',
  changeReason: '',
} satisfies GoalProposalSubmission

/** The action type each decision that names an action expects. */
const ACTION_TYPE = {
  start_learning: 'learn', practice: 'practice', read: 'read', build: 'build', review: 'review', clarify_goal: 'clarify',
} as const satisfies Partial<Record<LearningDecision, LearningAction['actionType']>>

/** Two success criteria, as the scripts' steps use. */
export const CRITERIA = ['能不看资料说出这一步的要点', '能自己做出这一步的练习']

/** How long a step of each size takes in the scripts. */
const SIZE_MINUTES = { small: 15, standard: 30, large: 60 } as const

/** How a step of each size is titled in the scripts. */
const SIZE_WORD = { small: '小步', standard: '标准', large: '整段' } as const

/**
 * The two other sizes of a step, as the decision writes them for a step it recommends at `size`.
 * @param step - the recommended size of the step.
 * @returns the same step at each of the other two sizes.
 */
function otherSizes(step: NextActionProposal): AlternativeActionProposal[] {
  return (['small', 'standard', 'large'] as const).filter(size => size !== step.size).map(size => ({
    ...step,
    title: `${step.title}（${SIZE_WORD[size]}）`,
    summary: `换一种步子：${step.title}。`,
    estimatedMinutes: SIZE_MINUTES[size],
    size,
    rationale: `想${size === 'small' ? '先走一小步' : '一次走远一点'}的时候选它。`,
  }))
}

/**
 * A decision as the model submits it: one step on the mainline, with two success criteria, in three sizes.
 * @param decision - the decision; its step takes the matching action type.
 * @param title - the step's title.
 * @param fields - overrides of the step the decision recommends.
 * @returns the submission.
 */
export function step(
  decision: keyof typeof ACTION_TYPE,
  title: string,
  fields: Partial<NextActionProposal> = {},
): NextStepSubmission {
  const next: NextActionProposal = {
    actionType: ACTION_TYPE[decision],
    title,
    summary: `先${title}。`,
    tasks: ['读一遍材料'],
    description: `做法：${title}。`,
    estimatedMinutes: SIZE_MINUTES.standard,
    successCriteria: [...CRITERIA],
    relatedKnowledge: [],
    toolTier: 'none',
    size: 'standard',
    difficulty: 'moderate',
    ...fields,
  }
  return {
    decision,
    rationale: `先做「${title}」。`,
    confidence: 0.8,
    nextAction: next,
    // A step that asks a question comes in one size; every other step comes in three.
    alternativeActions: decision === 'clarify_goal' ? [] : otherSizes(next),
    branchProposal: null,
    sessionSummary: '',
    knowledgeUpdates: [],
  }
}

/** Wait until no decision is running and every conversation has finished its turn. */
export async function settleDecision(h: Harness): Promise<void> {
  await h.until(() => h.service.read().decision.phase !== 'running')
  await h.idle()
}

/**
 * Choose the learning model, as the Models page does, and make the choice the model in use. The harness mounts
 * no configuration editor, so the service that keeps the default model would keep the old one after a save.
 * @param h - the harness.
 * @param model - the model to choose, on the scripted route.
 */
export async function chooseModel(h: Harness, model: string): Promise<void> {
  const inUse = vi.spyOn(h.ctx.agentDefaultModel, 'currentSelection')
  vi.spyOn(h.ctx.agentDefaultModel, 'saveSelection').mockImplementation(async (selection) => {
    inUse.mockReturnValue({ ...selection })
  })
  await h.service.selectModel({ provider: PROVIDER, model }, signal())
}

/** The report of the decision that failed; a decision in another phase fails the test. */
export function failureOf(h: Harness): string {
  const decision = h.service.read().decision
  if (decision.phase !== 'failed') throw new Error(`the decision is ${decision.phase}, not failed`)
  return decision.error
}

/** What the tutoring agent reports when the learner lacks a prerequisite. */
export const GAP = { gap: '不知道 DataFrame 是什么', whyItBlocks: '读表之前要先懂它', minimumNeeded: '能说出它是什么' }

/** The decision that leaves the mainline for a branch, with the branch's first step. */
const BRANCH_FIRST: NextActionProposal = {
  actionType: 'learn', title: '补课：DataFrame 是什么', summary: '先弄懂 DataFrame。', tasks: ['用例子认清 DataFrame'], description: '用例子讲清 DataFrame。',
  estimatedMinutes: 20, successCriteria: ['能用自己的话说出 DataFrame 是什么'], relatedKnowledge: [], toolTier: 'none',
  size: 'standard', difficulty: 'gentle',
}

/** The decision that leaves the mainline for a branch, with the branch's first step. */
export const BRANCH: NextStepSubmission = {
  decision: 'start_branch',
  rationale: '先补上缺的前置知识。',
  confidence: 0.7,
  nextAction: BRANCH_FIRST,
  alternativeActions: otherSizes(BRANCH_FIRST),
  branchProposal: {
    knowledgeGap: GAP.gap, whyRequired: GAP.whyItBlocks, minimumScope: GAP.minimumNeeded,
    successCriteria: ['能用自己的话说出 DataFrame 是什么'], exitCondition: '能说出 DataFrame 是什么', returnPoint: '回到「读懂一张表」',
  },
  sessionSummary: '',
  knowledgeUpdates: [],
}

/** The decision that closes the innermost branch and returns to the mainline. */
export const MAINLINE: NextStepSubmission = {
  decision: 'resume_mainline', rationale: '支线的最低要求已经达到。', confidence: 0.9,
  nextAction: null, alternativeActions: [], branchProposal: null, sessionSummary: '', knowledgeUpdates: [],
}

/** Passing evidence for the first criterion, as the branch scripts record it. */
export const BRANCH_EVIDENCE = {
  concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [0],
} as const

/**
 * Have the tutoring agent report a gap, let the learner accept, and start the step of the branch the
 * decision opens. The step in progress is set aside meanwhile.
 * @param h - the harness
 * @param sessionId - the conversation of the step to branch from
 * @returns the started step of the new branch.
 */
export async function openBranch(h: Harness, sessionId: SessionId): Promise<LearningAction> {
  await tutorCalls(h, sessionId, 'flag_gap', GAP)
  const flag = h.service.read().gapFlags[0]
  if (flag === undefined) throw new Error('the gap report was not stored')
  h.model.replies.decide.push(() => callsTool('submit_next_step', wire(BRANCH)))
  await h.service.acceptGap(flag.id, signal())
  await settleDecision(h)
  const branchSession = await h.service.startAction(signal())
  await h.idle()
  const current = h.service.read().currentAction
  if (current === null || current.sessionId !== branchSession) throw new Error('the branch step did not start')
  return current
}

/** Say what to learn and let the goal-dialogue agent submit its understanding. */
export async function proposeGoal(h: Harness, submission: Record<string, unknown> = GOAL): Promise<SessionId> {
  h.model.replies.goal.push(() => callsTool('submit_goal_proposal', submission), () => says('我提交了对目标的理解，请确认。'))
  const dialogue = await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
  await h.until(() => h.service.read().goalProposal !== null)
  await h.idle()
  return dialogue
}

/** Confirm the waiting goal understanding and let the decision submit the given next step. */
export async function confirmGoal(h: Harness, first: NextStepSubmission = step('start_learning', '读懂一张表')): Promise<void> {
  h.model.replies.decide.push(() => callsTool('submit_next_step', wire(first)))
  await h.service.confirmGoal(signal())
  await settleDecision(h)
}

/** Take the learner to a started first step. */
export async function toFirstStep(
  h: Harness,
  options: { toolTier?: LearningToolTier; criteria?: string[]; decision?: NextStepSubmission } = {},
): Promise<LearningAction> {
  await proposeGoal(h)
  const defaultStep = step('start_learning', '读懂一张表', {
    ...options.toolTier === undefined ? {} : { toolTier: options.toolTier },
    ...options.criteria === undefined ? {} : { successCriteria: options.criteria },
  })
  await confirmGoal(h, options.decision ?? defaultStep)
  const sessionId = await h.service.startAction(signal())
  await h.idle()
  const action = h.service.read().currentAction
  if (action === null || action.sessionId !== sessionId) throw new Error('the first step did not start')
  return action
}

/** Have the tutoring agent of one conversation call a tool after the learner says something. */
export async function tutorCalls(
  h: Harness, sessionId: SessionId, name: string, args: unknown, closing: Reply = () => says('好。'),
): Promise<void> {
  h.model.replies.teach.push(() => callsTool(name, args), closing)
  const agent = h.agent(sessionId)
  if (agent === undefined) throw new Error('the tutoring conversation is not live')
  agent.followup(learnerSays('我来说说我的理解。'))
  await h.idle()
}

/** Cover every success criterion of the step in progress with passing evidence, so that asking to complete it does. */
export async function coverCriteria(h: Harness, sessionId: SessionId): Promise<void> {
  const count = h.service.read().currentAction?.successCriteria.length ?? 0
  for (let index = 0; index < count; index += 1) {
    await tutorCalls(h, sessionId, 'record_evidence', {
      concept: 'DataFrame', evidenceType: 'recall', content: '它是一张表', outcome: 'pass', criteria: [index],
    })
  }
}

/**
 * Finish the step in progress at once: passing evidence covers every criterion, so asking to complete it
 * does. The decision that follows submits the given decision, or whatever the script holds next.
 * @param h - the harness
 * @param sessionId - the step's conversation
 * @param decision - what the decision submits once the step is finished
 */
export async function finishStep(h: Harness, sessionId: SessionId, decision?: NextStepSubmission): Promise<void> {
  await coverCriteria(h, sessionId)
  if (decision !== undefined) h.model.replies.decide.push(() => callsTool('submit_next_step', wire(decision)))
  await expectComplete(h)
}

/** Ask to complete the step and wait for the decision that follows. */
export async function expectComplete(h: Harness): Promise<void> {
  await h.service.requestComplete(signal())
  await settleDecision(h)
}

/** The requests one conversation made. */
export function requestsOf(h: Harness, sessionId: SessionId): GenerateOptions[] {
  return h.model.requests.filter(item => item.sessionId === sessionId)
}

/** The requests the private decision conversations made. */
export function decideRequests(h: Harness): GenerateOptions[] {
  return h.model.requests.filter(item => (item.tools ?? []).some(tool => tool.name === 'submit_next_step'))
}

/** One run of the service on a directory, in a test that stops it and runs it again. */
type Phase = (h: Harness) => Promise<void>

/**
 * Run the service on one directory, stop it, and run it again on the same directory.
 * @param before - what the first run does.
 * @param after - what the second run does; it must not close the harness.
 * @param options - what the second run mounts with.
 */
export async function acrossRestart(before: Phase, after: Phase, options: HarnessOptions = {}): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-learning-restart-'))
  try {
    const first = await startLearning({ root })
    try {
      await before(first)
    } finally {
      await first.close(true)
    }
    const second = await startLearning({ ...options, root })
    try {
      await after(second)
    } finally {
      await second.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
