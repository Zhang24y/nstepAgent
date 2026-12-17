---
description: "The learning agent behind nstepAgent: it stores the learner's goals, steps, branches, knowledge, and evidence in one SQLite database, gives every learning conversation its persona, and decides the next step in a hidden model session; for users and maintainers of the learning product."
kind: "package-reference"
---

# @deepseek-ai/dsh-learning

English | [中文](README.zh.md)

## Summary

Mount this service for a learning agent that gives one learner one next step at a time. It keeps the goal, every step, each prerequisite branch, the knowledge items, and the evidence in a SQLite database under the product's data directory; runs the goal dialogue, the tutoring of a step, and a verification as ordinary conversations; and asks a hidden model session for the next step in three sizes whenever one is due. It costs one model call per conversation turn plus one bounded decision call, and confines a code snippet only by its working directory and time limit.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the service in a Web profile with `agents`, `sessions`, `agentDefaultModel`, `agentPresets`, and `llm`; `packages/bundle/nstep-app/cordis.patch.yml`, the `nstep` profile's composition, is the shipped one.

### Minimal configuration

```yaml
- id: learning
  name: '@deepseek-ai/dsh-learning'
```

| Field | Default | Meaning |
|---|---|---|
| `databasePath` | `data/learning/learning.sqlite` under the product's data directory | Where the learning records are kept. |
| `workspaceDirectory` | `data/learning/workspace` under the product's data directory | Working directory of every learning conversation; snippets run in a folder below it. |
| `reviewIntervalDays` | `7` | Days a demonstrated knowledge item goes unassessed before it is due for review. |
| `maxDecisionRetries` | `2` | Submissions the decision model may have refused before the decision fails. |
| `decisionTimeoutMs` | `600000` | Longest wait for one next-step decision. |
| `codeTimeoutSeconds` | `30` | Run time of the code a learner runs on a card, and of a snippet when the model asks for none. |
| `codeMaxTimeoutSeconds` | `120` | Longest run time the model may ask for. |
| `codeMaxOutputChars` | `8000` | Most characters of stdout, and of stderr, that one run returns; a path inside the run directory is shown from the file's name on. |
| `probeTimeoutMs` | `3000` | Longest wait for the model gateway's answer to one connectivity probe; past it the gateway counts as unreachable. |
| `probeRetryMs` | `30000` | Time between two probes while the gateway stays unreachable; a reachable answer is not asked again. |

The Loader fills these defaults from the plugin's schema before it constructs the service; a service constructed directly, as this package's own tests build it, fills the same defaults itself.

The browser reaches the service through the `learning` Remote namespace, which `packages/api/remotes/src/client/index.ts` mounts for the Client. `selectModel` sets the model the product uses; it accepts only a model the chosen provider's catalog lists. Every learning conversation uses the model in use, the ones already open included: each reads it again at the start of every step, so a conversation takes a chosen model from its next step, and a step that has begun preparing finishes on the model it fixed. A conversation opened again later is put on the model in use as it opens, because a conversation keeps the model its earlier requests used when it resumes.

### The conversations

Three kinds of session belong to the service, and it titles each with the goal dialogue's or the step's name, so no model call invents a title:

- The **goal dialogue** asks at most two questions, one per turn, each as a card with replies to click, and ends with a proposal the learner confirms or corrects. The proposal names the goal in one line, restates it as the agent understood it, states the learner's baseline, expectations, and time, and lists in short points what the goal covers and what it leaves out.
- A **step's conversation** teaches one action, and each of the agent's turns ends with a card: an explanation with replies to click, or a question the learner answers on the page. The model records evidence against the action's completion standards and may report a prerequisite gap. Evidence filed for a step that ended changes nothing: the call is answered with the coverage the records hold, so the agent is sent back for no retry. Evidence and verdicts are filed on knowledge items: a concept the model writes as a known item's name with an explanation behind it — after a colon, or in brackets — is filed on that item, not on a second one. Finishing a step marks each knowledge item with passing evidence in it as demonstrated and clears the note written on it, which predates what the learner showed in the step; the next decision writes it again. When evidence recorded outside a verification covers every standard, the agent is told so in its own turn (`STANDARDS_MET_NOTE`) and closes the step with a card instead of asking on. While a branch has the step set aside, the conversation is told so in its own turn (`STEP_ASIDE_NOTE`) and stops teaching it; when the branch is left and the step is back as the next step, the conversation is told that in its own turn (`STEP_RETURNED_NOTE`): as the branch is left while the conversation is open, and otherwise before its first turn after it is opened again. A step dropped for a revised goal, for a goal the learner marks complete, in place of another step the learner asks for, or after two failed verifications, is told instead that it ended (`STEP_ENDED_NOTE`), and takes no more evidence. A conversation opened while its step was set aside guides a revisit and takes no evidence; it is made a tutor again when the step is back. Evidence of a step inside a branch counts toward a branch minimum only through a success criterion that carries it word for word, or carries it and asks more. A branch keeps one to four minimums of at most 60 characters each, and the decision that names a step inside a branch has to make every size of it carry each minimum that no passing evidence covers yet, so a step of the branch that ends has met them all. Under an explanation the page adds two replies of its own, to go a layer deeper or to hear the mechanism itself; the tutoring rules keep them out of the card's own replies and, when the learner picks one, ask for the deeper account — what lies beneath, how it works inside, and when it does not hold.
- A **verification** starts when the learner asks to complete a step with a standard that has no passing evidence. The agent asks one question at a time and judges each answer for the standard it asked about; the verification goes on while a standard is still unasked. Each verdict files its answer as the evidence of the standard it judged and moves the knowledge item it is filed under, so the agent records no evidence of its own during a verification. A question shown while a verification waits — `fill` or `choice` — comes without its replies on the page and is kept without them: the learner answers in their own words, and a reply would be an answer the agent wrote. A verdict on a standard that passing evidence already covers is dropped; one on a standard the verification judged failed is taken as the verdict on the learner's next attempt at it; one on a standard the step does not have is refused. A verdict that reaches the service after its verification is no longer in memory is taken by the records: for a step that ended it files nothing and answers that the step asks for no more (no pending criterion, so the agent stops asking); for a step that still goes on, as after a restore, it is filed as the evidence of the answer without counting a failure. Covering the last standard passes the verification. Once every standard has been judged, the step completes, returns to tutoring when one of them failed, or — after a second failed verification — gives way to a smaller step.

Every card comes from one tool, `show_card`, which the goal dialogue and a step's conversation both have and which ends the agent's turn. A card stays in its turn, outside the folded process, and only the newest card of a conversation takes input. `explain` shows a title and a body; `replies` asks with replies to click alone; `choice` and `fill` take an answer, judged on the page when the card lists what it accepts and by the agent when it lists nothing. A fill compares words, not writing: case, spaces, and punctuation do not count, an ellipsis is the same in either spelling, and a dot between two digits stays part of the number. Two accepted spellings that compare equal are one answer, kept once. The service keeps each card with the answer it took, gives that answer to the agent as the learner's own turn, and answers `cardAnswers` with the answers a conversation's cards took, so a conversation opened again shows its cards as answered. The page's verdict reaches the agent ahead of the answer (`cardVerdictNote`), and the agent's reply and the evidence it records follow it; an answer the page left unjudged carries no verdict. A reply is at most 40 characters, and the tool's description asks the model to keep one near 20. A card that breaks a rule is refused with the field named, so that the model can correct it in the same turn. The first card after the tutoring proposed a goal change is kept without its replies, as a verification's question is: whether the goal changes is for the learner to settle on the page. `code` is an exercise the learner writes and runs on the page: `learning/runCode` runs it where the `full` tier's tools work, on the machine the product serves from, and tells no model, so the learner may run as often as they like; `learning/submitCode` hands in the code of the last run with what it printed, as the learner's turn, and the card then keeps both; that turn is plain text with the code and its output indented by four spaces, not fenced, because the conversation shows a learner's turn as it is written. It says how the run ended the way the page's status line does — 「运行完了，用时 X 秒。」「程序出错了，用时 X 秒。」「运行超时，已经停了。」「代码没能运行。」 — and leaves the exit status out.

A fourth session is hidden from the learner: the **decision**, one model session whose only tool is `submit_next_step`. A decision that names a step to take submits it in three sizes — `small`, `standard`, and `large` — and says which size it recommends. Every step a decision submits carries a one-sentence summary, its size, and its difficulty, lists one to four things it has the learner do — a question lists none — and needs one to four success criteria; its two other sizes are stored beside it, each a whole step with a line on whom it suits. `learning/startAction` starts the recommended size. `learning/chooseStep` starts a waiting step at one of its other sizes: the step takes that size's content and keeps its id and its number, and the call fails with `learning/no-offer` when no step waits or the waiting step does not come in that size.

`learning/deleteConversations` deletes the conversations of the steps it names: their cards are forgotten and each step lets go of its conversation, while the step, its evidence, and its verdicts stay, so the path and the progress are as they were. The Harness is asked to archive each conversation first, so that it opens no more; one the Harness no longer holds is forgotten all the same. The step in hand, in progress or being verified, is refused with `learning/conversation-in-hand`, and a step that is not stored with `learning/no-action`. A conversation the Harness could not archive stays listed; the others asked for are forgotten all the same, and the refusal (`learning/not-archived`) says how many stayed. Each item of the snapshot's path names the conversation its step still has (`sessionId`), which the page opens from the path.

A step's tool tier decides what its conversation can run: `none` is conversation only, `code` adds `run_snippet`, and `full` mounts the `nstep-full` preset with the shell and filesystem tools. The Python that `run_snippet` and a code card's Run button start is the interpreter that ships with the product when the Host names it (`DSH_PRIMARY_RUNTIME`), and otherwise the `python3` on the PATH; the shipped interpreter runs without `PYTHONHOME` and `PYTHONPATH`, with its own packages alone. In the `full` tier `@deepseek-ai/dsh-learning/command-gate` reads each shell command before it runs, each snippet `run_snippet` is given (one of the shell as a command; one in another language is asked about without being read, since its code is written in the call), and each file a filesystem tool is given (`read`, `read_image`, `write`, `edit`, `apply_patch`, `grep`, `glob`): a call that reads or writes outside the conversation's working directory, reaches the network, or cannot be read from its text runs only once the learner allows it on the page, and PowerShell commands are always asked about. The card gives the reason in English and in Chinese, and names a path as the call wrote it; a path that lies in the directory by name and leaves it only through a link is told as where the link leads. The reading is of the command's text alone — a script, a package script, or a server it starts is not looked into — and `run_snippet` is not read at all. A command the model itself asks to run outside its sandbox is asked about by the Harness, as in any profile.

Lines the page shows as one line have a cap: a step's title 40 characters, or 100 when the step is a question to the learner; its summary 60; each thing it has the learner do 40; each success criterion 60; and the line on whom a size suits 120. A proposal's title is capped at 50 characters, its restatement at 300, each of its three facts at 120, and each of at most 8 points of scope and 6 of limits at 50. A blank title, summary, description, restatement, point, or line on whom a size suits, and any line over its cap, is refused with the field named, as a card is. The prompts and the tools' parameter descriptions ask for plain text without Markdown marks; no rule checks for a mark.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`LearningService` is a Cordis service that owns one `LearningStore` over a SQLite database and a set of agents. Every write enters through a Remote method of the service, changes the store inside one transaction, and ends in `publish()`, which builds a complete `LearningSnapshot` and pushes it to every follower of the `learning/follow` stream. The pages render that snapshot and nothing else, so state changes in one place.

`modelConfigured` is read from the route's catalog (`ctx.llm.isModelInCatalog`), which costs no network call. `modelReachable` comes from a probe: for a route the adapter declares without a catalog of its own, the service asks its model listing (`ctx.llm.discoverModels`, under the pi-ai adapter's settings namespace, which resolves the route's stored endpoint and key) once as it starts, again on every route or credential event, on its own every `probeRetryMs` while the last answer is a failure, and from a publish once the retry interval has passed. A probe that fails or outlives `probeTimeoutMs` reports `false`; a failure of the listing itself (no discovery registered, an unusable key, a protocol with no listing) keeps the last answer. The answer never gates a conversation.

A card is stored by the tool call that showed it and takes one answer: a later answer to the same card returns the first. A reply clicked on a card is not stored; it goes to the conversation as the learner's message, as the composer would send it.

`exportData` holds every learning record, the cards of started steps with the answers they took included. `restoreData` rebuilds the conversation record of each started step and hangs that step's cards back on it, so a conversation opened again shows its cards as answered. A card of a goal dialogue is left out, as goal dialogues are not restored; so is a card whose step never started, is not in the backup, or shows another conversation than its step's. A backup written before cards were kept holds none and restores without them.

A goal proposal is stored on the goal change it proposes, together with its scope and its limits. Confirming the change moves the title, the description, and the restatement onto the goal and the three facts onto the learner's profile. A revision the tutoring agent proposes carries no scope and no limits; that conversation is told in its own turn (`GOAL_CHANGE_PROPOSED_NOTE`) that the proposal waits for the learner, and when the learner declines it without a note it is told so the same way (`GOAL_CHANGE_DECLINED_NOTE`). Confirming a revision sets aside the open branches and the step in progress, a verification open on it included: they were decided for the goal as it was. The next-step decision for the revised goal then runs at once instead of waiting for that step to end, and it is told what gave way. A revision that changes the subject takes its base, its expectations, and its time from what the learner says of the new subject: the goal-dialogue prompt and the note that opens the revision (`【修订目标】`) both say that the old goal's are about the old subject.

A completed goal stays the current goal until the learner starts the next one. `learning/pastGoals` reads the goals that are history by then, newest first and at most 20, each with its path, its knowledge, its newest changes, and the time it was completed, for the Goal page to show them read-only.

A decision's submission is applied as the next-step tool accepted it, with none of the learner's writes in between: a decision still being made when the learner pauses, completes, restores, or clears the goal is discarded instead of applied to a goal it no longer describes. A retry keeps the reason a failed decision was asked for; only a gap report may cut into a step in progress. A write that leaves an active goal with no step in progress, no step waiting to start, and no goal change to settle asks for the next step again, as a restart does. A gap report the learner agreed to fill, when a restart interrupts the decision that agreement asked for, is open again, so the page asks the learner once more; one whose decision opened a branch stays accepted. Completing the goal closes a gap report and a goal change or pause that still waited for the learner, and a restart does the same for a goal completed before: nothing waits on the pages of a completed goal.

An agent gets its persona on `agent/created`: the goal-dialogue prompt, the tutoring prompt with the step's learning context, or the decision prompt. The context numbers each completion standard with the index the evidence tool takes and names an action kind or a mastery state in words rather than in the stored enumeration. The conversation of a step that ended carries a note that asks for no more evidence.

A decision that names a step stores it as the recommended action, with its two other sizes beside it. `learning/chooseStep` takes the size asked for from that list, overwrites the action's content with it, and empties the list, so the step keeps its id and its sequence and no step is set aside as replaced; a conversation opened for it is told the size it tutors.

The decision is one agent whose tools are masked to `submit_next_step`. A submission the JSON schema refuses counts towards the attempts like one the rules refuse, and each refusal names the field to change, so a model corrects its arguments in one retry. A turn that ends with nothing submitted and nothing wrong — the model wrote its thinking and made no call — is asked once more within the same decision, under the same time limit, before the decision fails.

The rules read a step together with its other sizes: a decision that names a step brings two other sizes, except a question to the learner (`clarify_goal`), which comes in one; the three sizes are all different; and every size is a whole step, the two others each with a line on whom it suits and free to take the kind of work that suits it, any but a question; the recommended size takes the kind its decision names. `src/constants.ts` holds each cap — `STEP_*` for a step, `GOAL_*` for a proposal — above the lengths the prompts ask for, so a line longer than the prompt asks for is still accepted.

The database keeps its layout version in `PRAGMA user_version`. A change to the layout appends a migration, each migration runs in its own transaction, and a committed migration is never edited. Layout version 4 gives an action its summary, its tasks, its size, its difficulty, and the same step at its two other sizes; an action stored by an earlier version, or restored from a backup written by one, keeps an empty summary, no tasks, no size, no difficulty, and no other sizes. Layout version 5 adds the table of the learner's answers to the welcome questionnaire (`learner_preferences`). A file a newer build wrote is refused with `LEARNING_SCHEMA_VERSION`.

| File | Holds |
|---|---|
| `src/index.ts` | The service: conversations, evidence, verification, the decision, export and restore, and deleting a conversation. |
| `src/config.ts` | The deployment-varying choices and the default of each. |
| `src/domain.ts` | Pure rules: coverage of the standards, mastery, the derived state, validation of a goal proposal, a decision, and a card. |
| `src/store.ts`, `src/schema.ts` | The SQLite tables, their migrations, and every query. |
| `src/prompts.ts`, `src/tools-goal.ts`, `src/tools-teach.ts` | What each model session reads and may call. |
| `src/runtime-tools.ts` | The tools registered into one agent's scope: the card, the decision submitter, the verification submitter, and the snippet runner. |
| `src/command-classify.ts`, `src/command-gate.ts` | The reading of a shell command, a snippet, or the file a filesystem tool is given, before it runs, and the `tools/pre-execute` listener that has the learner allow the calls that read or write outside the working directory, reach the network, or cannot be read. |

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Request context and condition

#### What the model sees

Each learning agent receives one complete persona in place of the harness persona: the goal-dialogue prompt, the tutoring prompt with the step's learning context, or the decision prompt. The next-step decision additionally receives the rendered learning state as its user turn, and the verification instruction reaches the tutoring agent as an `instructions` context message. A submission the model gets wrong comes back to it as the tool's refusal, naming the field. An answer the learner gives a card reaches the agent as the learner's turn, and the turn the card ended is not resumed: the agent is asked again when the learner answers. Ahead of that turn the page's verdict reaches the agent as an instruction, which also says what to record of the answer — a pass for one that was right, a fail for a wrong pick — and `record_evidence` refuses a pass that quotes the wrong option the learner last picked, until they answer a card again. Once a goal proposal is stored, the goal dialogue is told (`GOAL_SUBMITTED_NOTE`) to point the learner at it in one sentence. The requests the page itself sends, to start, resume, or complete a step, carry the product as their source: the model reads them as the learner's turn, and the page shows them as rows that say the product sent them. The goal-dialogue prompt asks for a proposal in plain text — a one-line title, a restatement of a few sentences, point lists for what the goal covers and leaves out, and a description for the steps that follow — and the parameter descriptions of `submit_goal_proposal` state each length. The decision prompt asks for the next step in its three sizes, which differ in how far each advances and how closely the agent guides, with every line plain text and short and a line on whom each other size suits; the parameter descriptions of `submit_next_step` state each length. The learning context of a step names its size and lists what it has the learner do; a step whose difficulty is `stretch` adds a note to hint and not to answer. After the tutoring proposes a goal change, the turn it is in is asked for two or three sentences on what would change and why, with a card that offers no reply; a revision the goal dialogue submits is followed by one sentence, as a first submission is. An explanation ends with the replies of its card alone: the two the page adds beneath it — to go a layer deeper, or to hear the mechanism — are not the model's to write, and the learner's pick of one is their own turn, which the tutoring rules answer with the deeper account asked for. A shell command the command gate holds back runs, and is answered to the model, only once the learner allows it on the page; one the learner refuses does not run.

#### Token effect

Fixed per kind of session, plus the step's context and the bounded decision input: the goal, the learner's profile, the knowledge items, the last 200 pieces of evidence, the action history, the open branches and gap flags, and the tail of the conversation that just ended. A decision that names a step answers with three steps, one per size.

#### KV Cache effect

The persona is stable for the life of a session, so its prefix stays reusable. A new step starts a new session; a goal dialogue that revises an existing goal receives its note as an injected message after that prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Consumer-visible gap** — `run_snippet` and a code card's Run button confine code only by its working directory and time limit; neither uses the harness sandbox. In the `full` tier the gate asks before `run_snippet` runs: a snippet of the shell by its words, one in another language without being read. Code the learner writes runs as the user the product runs as.
- **Consumer-visible gap** — a code card keeps unsubmitted code in the browser's local storage, per conversation and card, and clears it once the card is handed in or the records are cleared or replaced. Drafts left in a conversation that will never open again stay there, with no cap on their count; they are plain text on the same machine as `~/.nstep-agent`.
- A criterion that rewords a branch minimum, however lightly, does not stand for it. The decision that names a step inside a branch is refused until every size of it carries each minimum still open, word for word, which costs one more exchange of the hidden decision when the model rewords one.
- **Consumer-visible gap** — `modelConfigured` asks only whether the route in use lists the model in use (`ctx.llm.isModelInCatalog`), and `modelReachable` probes only a route that declares an endpoint of its own, by its model listing. A catalog route is never called before a conversation, a stored key the provider refuses is still reported as configured, and a listing the gateway answers while its model calls fail reads as reachable; the conversation fails with that call's error.
- **Consumer-visible gap** — a backup holds every card and the answers it took, but not the conversations that showed them. A restored card hangs on the rebuilt record of its step, so its answer comes back into view; a card of a goal dialogue is not restored, as goal dialogues are not, and neither is one whose step never started, is not in the backup, or shows another conversation than its step's.
- **Consumer-visible gap** — the command gate reads a shell command by its text, and a filesystem tool by the path it is given. A script, a package script, a build tool, a test runner, or a server that the command starts runs as it would without the gate, and so does a search through the files of the directory, a link among them leading out of it included; the code `run_snippet` is given in a language other than the shell is asked about without being read. It keeps a model that stays in sight of the learner inside the working directory; it is not a sandbox.
- **Consumer-visible gap** — a deleted conversation is archived in the Harness, not erased: its log stays in the product's data directory, and only the cards the learning records kept are forgotten.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The prompts are meant to be tuned by real use: change a prompt in `src/prompts.ts`, keep its rule test in `tests/prompts.spec.ts`, and walk the change through the product as `packages/client/ui-learning/README.md#dev-note` describes.

</details>
