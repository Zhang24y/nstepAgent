/**
 * Fixed domain limits of the learning agent.
 * @module @deepseek-ai/dsh-learning/constants
 */

/** Maximum nesting depth of branches. */
export const MAX_BRANCH_DEPTH = 3

/** Failed verifications of one action before the next step is split smaller. */
export const MAX_VERIFY_FAILURES = 2

/** Length cap of the dialogue tail handed to the next-step decision. */
export const DIALOGUE_TAIL_CHARS = 6000

/** Length cap of a single evidence record's quoted content. */
export const EVIDENCE_CONTENT_CHARS = 4000

/** Agent preset ids of the four conversation worlds. */
export const PRESET_GOAL = 'nstep-goal'
/** Agent preset of a step's conversation: the tutoring tools and compaction. */
export const PRESET_LEARN = 'nstep-learn'
/** Agent preset of a `full` step: the tutoring tools, the shell and filesystem tools, and compaction. */
export const PRESET_FULL = 'nstep-full'
