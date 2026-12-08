# Learning

English | [中文](learning.zh.md)

The Learning subsystem is owned by [`@deepseek-ai/dsh-learning`](../../packages/learning/learning/README.md) and rendered by [`@deepseek-ai/dsh-client-ui-learning`](../../packages/client/ui-learning/README.md). It gives one learner one next step at a time: a goal is established in a short dialogue, every step carries completion standards that need the learner's own evidence, and the next step is decided in a hidden model session. Behavior, configuration, prompts, and limits are on the [package README](../../packages/learning/learning/README.md).

Source: [`packages/learning/learning/src/index.ts`](../../packages/learning/learning/src/index.ts)

## Service

`ctx.learning` is a Host service whose public methods are the `learning` Remote namespace: the browser follows `follow` (one complete snapshot, then every change) and calls the write methods, and nothing else changes the learner's records. Every write runs inside one SQLite transaction and ends in a new complete `LearningSnapshot`.

`learning/startAction` starts the recommended step, or returns to the one in progress. `learning/chooseStep` starts the waiting step at one of its other sizes: the step takes that size's content, keeps its id and its number, and comes without other sizes afterwards; the call fails with `learning/no-offer` when no waiting step comes in that size.

## The decision

`submit_next_step` is the only tool of the decision session. A submission the JSON schema refuses and one the domain rules refuse both count towards `maxDecisionRetries`, and each refusal names the field to change, so a model corrects its arguments in one retry.

A decision that names a step submits it in three sizes — `small`, `standard`, and `large` — as `nextAction`, the size the agent recommends, and `alternativeActions`, the other two. The three sizes are all different, each is a whole step, and the estimated time does not shrink from a smaller size to a larger one; the two others each say whom they suit, and a decision that asks the learner a question comes in one size. The step is stored with all three, and the learner starts the recommended size or chooses another.

## Records and conversations

The records live in one SQLite database under the product's data directory; conversation transcripts stay in the Session log. A backup made on the learning data settings page contains the records only.

An action record carries a one-sentence summary, the things it has the learner do, its size, its difficulty, and, beside the size the agent recommends, the same step at its two other sizes. The welcome questionnaire's answers live in `learner_preferences`, one row apart from `user_profile`: they are the learner's own choices, stored before any goal exists, while the profile is prose the goal dialogue writes after a goal is confirmed. The database is at layout version 5: a layout change appends a migration, and a committed migration is never edited.

## Consumers

| Consumer | Role |
|---|---|
| [`@deepseek-ai/dsh-client-ui-learning`](../../packages/client/ui-learning/README.md) | Follows the snapshot stream and renders the Today page, the Goal page, the status column, recent learning, and the settings pages. |

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxlearning--learningservice"></a>

### `ctx.learning` — `LearningService`

The learning agent service.

```ts cordis-catalog
/**
 * Build everything the pages render from the store and the in-memory run state.
 * @returns everything the pages render, derived from the store and the in-memory run state.
 */
snapshot(): LearningSnapshot

/**
 * Read the complete learning state.
 * @returns the complete learning state.
 */
@Remote read(): LearningSnapshot

/**
 * Follow the learning state; every connection starts with a complete snapshot.
 * @param signal - generation cancellation.
 * @returns the baseline snapshot and every later one.
 */
@Remote({ mode: 'stream' }) async *follow(signal: AbortSignal): AsyncIterable<LearningFrame>

/**
 * Start or continue the goal dialogue with something the learner said.
 * @param text - the learner's words.
 * @param signal - request cancellation.
 * @returns the conversation session that carries the dialogue.
 */
@Remote async sayToGoal(text: string, signal: AbortSignal): Promise<SessionId>

/**
 * Apply the goal proposal that waits for the learner.
 * @param signal - request cancellation.
 */
@Remote async confirmGoal(signal: AbortSignal): Promise<void>

/**
 * Decline the waiting goal proposal; the goal dialogue continues with the learner's note.
 * @param note - what the learner wants changed.
 * @param signal - request cancellation.
 */
@Remote async declineGoal(note: string, signal: AbortSignal): Promise<void>

/**
 * Start the recommended action, or return to the one in progress.
 * @param signal - request cancellation.
 * @returns the conversation session that carries the action.
 */
@Remote async startAction(signal: AbortSignal): Promise<SessionId>

/**
 * Start the waiting next step at one of its other sizes. The step takes that size's content and keeps
 * its id and its place in the goal.
 * @param size - the size to start the step at.
 * @param signal - request cancellation.
 * @returns the conversation session that carries the action.
 */
@Remote async chooseStep(size: LearningStepSize, signal: AbortSignal): Promise<SessionId>

/**
 * Replace the recommended action because the learner declined it.
 * @param reason - why the learner declined it.
 * @param signal - request cancellation.
 */
@Remote async adjustAction(reason: string, signal: AbortSignal): Promise<void>

/**
 * Ask to complete the current action. It completes at once when passing evidence
 * already covers every success criterion; otherwise a verification starts.
 * @param signal - request cancellation.
 * @returns what happened.
 */
@Remote async requestComplete(signal: AbortSignal): Promise<CompleteResult>

/**
 * Leave the innermost branch and put its saved mainline action back as the next step.
 * @param signal - request cancellation.
 */
@Remote async returnToMainline(signal: AbortSignal): Promise<void>

/**
 * Agree to fill a reported gap; the next-step decision decides how.
 * @param flagId - the reported gap.
 * @param signal - request cancellation.
 */
@Remote async acceptGap(flagId: GapFlagId, signal: AbortSignal): Promise<void>

/**
 * Decline a reported gap.
 * @param flagId - the reported gap.
 * @param signal - request cancellation.
 */
@Remote async dismissGap(flagId: GapFlagId, signal: AbortSignal): Promise<void>

/**
 * Choose the model every next-step decision and every new learning conversation uses. A
 * conversation already open keeps the model it started with.
 * @param choice - provider route and model id, as the Models page lists them.
 * @param signal - request cancellation.
 * @throws RemoteError when the choice is blank or the provider does not offer the model.
 */
@Remote async selectModel(choice: LearningModelChoice, signal: AbortSignal): Promise<void>

/**
 * Pause the goal; nothing is decided or started until it resumes.
 * @param signal - request cancellation.
 */
@Remote async pauseGoal(signal: AbortSignal): Promise<void>

/**
 * Resume the paused goal and decide the next step when none is waiting.
 * @param signal - request cancellation.
 */
@Remote async resumeGoal(signal: AbortSignal): Promise<void>

/**
 * Mark the goal completed; its records stay for the Goal page.
 * @param signal - request cancellation.
 */
@Remote async completeGoal(signal: AbortSignal): Promise<void>

/**
 * Run the next-step decision again after it failed. A decision that may cut into a step in
 * progress keeps that right when it is run again.
 * @param signal - request cancellation.
 */
@Remote async retryDecision(signal: AbortSignal): Promise<void>

/**
 * Read every learning record for a backup file. Conversation transcripts are not included.
 * @returns every learning record, for a backup file. Conversation transcripts are not included.
 */
@Remote exportData(): LearningExport

/**
 * Store the welcome questionnaire's answers. They shape how the learner is taught, never what they learn,
 * so this is stored before any goal exists.
 * @param preferences - the answer chosen at each step of the questionnaire.
 * @param signal - request cancellation.
 */
@Remote async savePreferences(preferences: LearningPreferences, signal: AbortSignal): Promise<void>

/**
 * Replace every learning record with a backup's contents. The database as it
 * was is copied beside itself first.
 * @param data - a backup produced by `exportData`.
 * @param signal - request cancellation.
 */
@Remote async restoreData(data: LearningExport, signal: AbortSignal): Promise<void>

/**
 * Delete every learning record. Conversation transcripts are not learning records and stay.
 * @param signal - request cancellation.
 */
@Remote async clearData(signal: AbortSignal): Promise<void>

/**
 * Store a goal proposal from the goal-dialogue agent; it waits for the learner.
 * @param sessionId - the goal-dialogue session.
 * @param submission - what the agent understood.
 */
submitGoalProposal(sessionId: SessionId, submission: GoalProposalSubmission): void

/**
 * Record something the learner produced during tutoring.
 * @param sessionId - the tutoring session.
 * @param submission - the evidence.
 * @returns how the action's success criteria stand now.
 */
recordEvidence(sessionId: SessionId, submission: EvidenceSubmission): EvidenceResult

/**
 * Store a knowledge gap the tutoring agent reported.
 * @param sessionId - the tutoring session.
 * @param submission - the gap.
 */
flagGap(sessionId: SessionId, submission: GapFlagSubmission): void

/**
 * Store a goal change the tutoring agent proposed; it waits for the learner.
 * @param sessionId - the tutoring session.
 * @param submission - the proposed change.
 */
proposeGoalChange(sessionId: SessionId, submission: GoalChangeSubmission): void

/**
 * Store a card the agent ended one of its turns with, so the page can take the learner's answer to it.
 * @param sessionId - the conversation that showed the card.
 * @param card - the card.
 * @param callId - the tool call that showed it; the card's id.
 */
showCard(sessionId: SessionId, card: LearningCard, callId: CardId): void

/**
 * Record how the learner answered a card, and have the agent answer to it. The first answer is the one kept.
 * @param callId - the card.
 * @param answer - the option the learner picked, or what they wrote.
 * @param signal - request cancellation.
 * @returns the answer as it is kept, with whether it was right; null when the agent judges it.
 */
@Remote async answerCard(callId: CardId, answer: string, signal: AbortSignal): Promise<LearningCardAnswer>

/**
 * Run what the learner wrote on a code card. The run reaches no model: the learner may run a card as often as
 * they like, and the agent hears of it only when they hand it in.
 * @param callId - the code card.
 * @param code - the code as the learner wrote it.
 * @param signal - request cancellation.
 * @returns what the run printed, how it ended, and how long it took.
 */
@Remote async runCode(callId: CardId, code: string, signal: AbortSignal): Promise<LearningCodeRun>

/**
 * Hand the code the learner wrote on a code card, with what its last run printed, to the agent as the learner's own
 * turn. The code is the code of that run, so the agent judges what ran.
 * @param callId - the code card.
 * @param signal - request cancellation.
 * @returns the answer as it is kept; the agent judges it.
 */
@Remote async submitCode(callId: CardId, signal: AbortSignal): Promise<LearningCardAnswer>

/**
 * The answers a conversation's cards have taken, so a page opened again shows them as answered.
 * @param sessionId - the conversation.
 * @returns every answered card of that conversation, oldest first.
 */
@Remote cardAnswers(sessionId: SessionId): LearningCardAnswer[]
```

Types: [SessionId](core.md)

Source: [`packages/learning/learning/src/index.ts`](../../packages/learning/learning/src/index.ts)
<!-- END GENERATED cordis-surface -->
