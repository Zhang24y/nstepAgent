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

/** Length cap of a conversation card's title. */
export const CARD_TITLE_CHARS = 80
/** Length cap of the question a choice or a fill asks. */
export const CARD_QUESTION_CHARS = 400
/** Length cap of what a choice or a fill says about the answer. */
export const CARD_EXPLANATION_CHARS = 600
/** Length cap of an explanation card's markdown body. */
export const CARD_BODY_CHARS = 1500
/** Most options a choice lists. */
export const MAX_CARD_OPTIONS = 5
/** Length cap of one option of a choice. */
export const CARD_OPTION_CHARS = 200
/** Most replies one card offers. */
export const MAX_CARD_CHIPS = 6
/**
 * Length cap of one reply of a card. The tool's description asks the model to keep a reply near half
 * of it; the cap leaves room for the longer replies models write, which a card shows on two lines.
 */
export const CARD_CHIP_CHARS = 40
/** Length cap of the code a code card opens with. */
export const CARD_STARTER_CHARS = 2000
/** Length cap of the code the learner runs on a card. */
export const CARD_CODE_CHARS = 4000
/** Length cap of one accepted answer of a fill card, and of the learner's answer to a card. */
export const CARD_ANSWER_CHARS = 500

/** Agent preset ids of the four conversation worlds. */
export const PRESET_GOAL = 'nstep-goal'
/** Agent preset of a step's conversation: the tutoring tools and compaction. */
export const PRESET_LEARN = 'nstep-learn'
/** Agent preset of a `full` step: the tutoring tools, the shell and filesystem tools, and compaction. */
export const PRESET_FULL = 'nstep-full'
