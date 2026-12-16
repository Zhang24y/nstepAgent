# Learning

[English](learning.md) | 中文

Learning 子系统由 [`@deepseek-ai/dsh-learning`](../../packages/learning/learning/README.zh.md) 拥有，由 [`@deepseek-ai/dsh-client-ui-learning`](../../packages/client/ui-learning/README.zh.md) 渲染。它一次只给一位学习者一个下一步：目标在一段简短的对话里定下来，每一步的完成标准都要有学习者自己的证据，下一步在一次对学习者隐藏的模型会话里决定。行为、配置、提示词和限制见[包 README](../../packages/learning/learning/README.zh.md)。

源码：[`packages/learning/learning/src/index.ts`](../../packages/learning/learning/src/index.ts)

## 服务

`ctx.learning` 是一个 Host 服务，公开方法就是 `learning` Remote 命名空间：浏览器跟随 `follow`（一份完整快照，之后是每一次变化）并调用各个写入方法，别的一概不改学习者的记录。每次写入都在一个 SQLite 事务里完成，最后给出一份新的完整 `LearningSnapshot`。

`learning/startAction` 开始推荐的那一步，或者回到进行中的那一步。`learning/chooseStep` 用另外两种步子之一开始等待中的那一步：这一步换成那种步子的内容，保留自己的 id，也还是第几步，之后不再带别的步子；没有等待中的一步以那种步子出现时，调用以 `learning/no-offer` 失败。

## 定下一步

`submit_next_step` 是定下一步那段会话唯一的工具。一份提交被 JSON schema 拒绝，和被领域规则拒绝一样计入 `maxDecisionRetries`；每次拒绝都点名字段，模型一次重试就能改对。

定下某一步的决定把这一步交成三种步子——`small`、`standard`、`large`：写在 `nextAction` 里的是智能体推荐的那一种，写在 `alternativeActions` 里的是另外两种。三种步子各不相同，每一种都是完整的一步，预计的时间随大小不减；另外两种各有一句说明它适合谁；向学习者提问的决定只有一种。这一步连同三种步子一起保存，学习者开始推荐的那一种，或者另选一种。

## 记录与对话

记录保存在产品数据目录下的一个 SQLite 数据库里；对话原文留在 Session 日志里。在学习数据设置页做的备份只包含记录。

一条行动记录带着一句话说明、要让学习者做的几件事、步子大小和难度，并且在推荐的那一种旁边带着同一步的另外两种步子。开始前问卷的答案存在 `learner_preferences` 里，和 `user_profile` 分开一行：它们是学习者自己的选择，在任何目标存在之前就写进来，而画像要等目标确认之后才由目标对话写成。数据库的布局版本是 5：布局有变就追加一条迁移，已经提交的迁移不再修改。

## 使用方

| 使用方 | 角色 |
|---|---|
| [`@deepseek-ai/dsh-client-ui-learning`](../../packages/client/ui-learning/README.zh.md) | 跟随快照流，渲染今天页、目标页、学习状态栏、最近学习和各个设置页。 |

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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
 * Read the goals the learner finished before the current one, for the Goal page's history. A completed goal
 * is the current goal until the learner starts the next one, and history from then on.
 * @returns the finished goals that are not the current one, newest first, at most {@link MOST_PAST_GOALS};
 * each with its path, its knowledge, and its newest changes.
 */
@Remote pastGoals(): LearningGoalHistory[]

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
 * Decline the waiting goal proposal; the goal dialogue continues with the learner's note. Without a note, a
 * revision the tutoring proposed is reported to that same tutoring conversation ahead of its next turn, and
 * nothing else is said; a revision the goal dialogue submitted says nothing.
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
 * Choose the model every next-step decision and every learning conversation uses. A conversation that is
 * already open takes it from its next step; a step that has begun preparing, and a request already sent,
 * finish on the model they started with.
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
 * Mark the goal completed; its records stay for the Goal page. Nothing waits for the learner on its pages
 * afterwards: a reported gap and a goal change or pause that still waited are closed.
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
 * Read every learning record for a backup file: the cards of started steps come with the answers they
 * took. Conversation transcripts are not included.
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
 * Replace every learning record with a backup's contents. A card comes back with the conversation record
 * of its step and its answer, so a conversation opened again shows its cards as answered; a card of a goal
 * dialogue does not, as goal dialogues are not restored. The database as it was is copied beside itself first.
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
 * Forget the conversations of past steps: the cards each showed and the record that binds its Harness session
 * to the step. The steps keep their learning records, evidence included, and their place on the path. Each
 * Harness session is archived first, so a turn running in it stops and it can no longer be run; its log is not
 * deleted. The step in hand, in progress or being verified, is refused, and so is a step that is not known. A
 * conversation the Harness could not archive stays listed with its step; the others are forgotten all the same,
 * and the refusal says how many stayed.
 * @param actionIds - the steps whose conversations to forget; a step whose conversation was forgotten already is left as it is.
 * @param signal - request cancellation.
 */
@Remote async deleteConversations(actionIds: readonly ActionId[], signal: AbortSignal): Promise<void>

/**
 * Store a goal proposal from the goal-dialogue agent; it waits for the learner.
 * @param sessionId - the goal-dialogue session.
 * @param submission - what the agent understood.
 */
submitGoalProposal(sessionId: SessionId, submission: GoalProposalSubmission): void

/**
 * Record something the learner produced during tutoring. A step that ended takes no more evidence: the call
 * is answered with the coverage its records hold and nothing is stored.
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
 * Store a goal change the tutoring agent proposed; it waits for the learner. The tutoring conversation is
 * told in its own turn that the goal is unchanged until then, and the next card it shows comes without replies.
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

Types: [SessionId](core.zh.md)

Source: [`packages/learning/learning/src/index.ts`](../../packages/learning/learning/src/index.ts)
<!-- END GENERATED cordis-surface -->
