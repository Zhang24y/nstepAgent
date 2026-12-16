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

/** Length cap of a goal's title. */
export const GOAL_TITLE_CHARS = 50
/** Length cap of the agent's restatement of a goal. */
export const GOAL_UNDERSTANDING_CHARS = 300
/** Length cap of the learner's baseline, expectations, and time, as a proposal states each. */
export const GOAL_FACT_CHARS = 120
/** Most points a goal's scope lists. */
export const MAX_GOAL_SCOPE = 8
/** Most limits a goal lists. */
export const MAX_GOAL_LIMITS = 6
/** Length cap of one point of a goal's scope or limits. */
export const GOAL_POINT_CHARS = 50
/** Most finished goals the Goal page's history lists, newest first. */
export const MOST_PAST_GOALS = 20

/** Length cap of a step's title. */
export const STEP_TITLE_CHARS = 40
/** Length cap of the title of a step that asks the learner a question; its title is the question. */
export const STEP_QUESTION_CHARS = 100
/** Length cap of a step's one-sentence summary. */
export const STEP_SUMMARY_CHARS = 60
/** Most things one step has the learner do. */
export const MAX_STEP_TASKS = 4
/** Length cap of one thing a step has the learner do. */
export const STEP_TASK_CHARS = 40
/** Length cap of one of a step's success criteria. */
export const STEP_CRITERION_CHARS = 60
/** Most standards a step is held to. */
export const MAX_STEP_CRITERIA = 4
/** Length cap of why one size of a step suits the learner. */
export const STEP_OFFER_RATIONALE_CHARS = 120

/** Agent preset ids of the four conversation worlds. */
export const PRESET_GOAL = 'nstep-goal'
/** Agent preset of a step's conversation: the tutoring tools and compaction. */
export const PRESET_LEARN = 'nstep-learn'
/** Agent preset of a `full` step: the tutoring tools, the shell and filesystem tools, and compaction. */
export const PRESET_FULL = 'nstep-full'
