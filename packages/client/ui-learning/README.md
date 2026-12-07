---
description: "Learning surfaces for nstepAgent, the learning product this fork of the Web GUI builds: the Today page, the Goal page, the learning status column, the recent-learning region, and the learning data settings page; for users and maintainers of the learning experience."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-learning

English | [中文](README.zh.md)

## Summary

The learning product shows one goal at a time and, at any moment, one thing to do about it. This plugin owns what the learner sees outside a conversation — the **Today** page, the **Goal** page, the **learning status** column, the **recent learning** region, the brand row, and the **learning data** settings page — and the card each turn of a conversation ends with. One `LearningModel` follows the backend's `learning/follow` stream and carries every write; each registration receives it as the `useLearning` hook and plain callbacks, and each card as the `useCards` hook.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin in a Web profile beside `learning`, `ui-layout`, `ui-sidebar`, `ui-workspace`, `ui-conversation`, and `ui-settings`; the composition lives in `packages/bundle/nstep-app/cordis.patch.yml`, the `nstep` profile's own layer. The `learning` Remote namespace must be mounted for the Client, which `packages/api/remotes/src/client/index.ts` does.

| Registration | Slot | What it shows |
|---|---|---|
| `TodayPage` | `main` key `today` | The goal in its current state and the cards where the learner decides. |
| `GoalPage` | `main` key `goal` | The goal, its starting point, the path, the knowledge, and its history. |
| `TodayIcon`, `GoalIcon` | `sidebar.panellist` | The navigation rows of the two pages. |
| `RecentLearning` | `sidebar.workspaces`, priority −10 | The learning conversations, newest first; it shadows the session browser. |
| `LearningRightbar` | `rightbar` | The learning status column. |
| `StatusColumnToggle` | `conversation.session.header.corner` | Opens the column over the conversation where the frame cannot dock it. |
| `LearningBrandMark`, `LearningBrandName` | `sidebar.brand.mark`, `sidebar.brand.name` | The product's mark and name. |
| `DataSettings` | `settings.section` id `learning-data` | Export, restore, and clear the learning records. |
| `SettingsNoticeLink` | `settings.notice` | Draws nothing; hands the settings shell's open action to the model. |
| `ModelPicker` | `settings.models.footer` id `learning-model` | Which model the product uses, chosen from the live model catalog. |
| `InstructionCaption` | `conversation.chat.user.before` | Says above its bubble that the product sent a message: the request that starts, resumes, or verifies a step. |
| `LearningPlaceholder` | `conversation.input.placeholder` | What to write in the conversation on screen: the goal dialogue, a step, a verification, or a step that is over. |
| `LearningCardView` | `tool.call.toolview` key `show_card` | The card each turn of a learning conversation ends with: an explanation with replies to click, a question answered on the page, or a question with replies alone. |
| `Nothing` | `conversation.input.permission`, `conversation.input.model`; `conversation.composer.dock` ids `activity` and `usage`; `conversation.input.overlay` ids `command-popup` and `slash-menu`; `settings.general.group.display.item` ids `permission`, `transcript-view`, `performance-usage`; `settings.general.group.updates.item` id `current-version`; all at priority −10 | Draws nothing. Each entry takes the place of a control of the coding product. |

Once the `main` registrations exist the plugin selects the Today panel, so the product opens there. The composition turns off the frame's own session controls for it: `ui-workspace` with `sessionControls: false` restores no Conversation at startup and registers no session or Workspace command, and `ui-sidebar` with `newSession: false` offers no New Session.

### The Today page

The page renders the goal's state from `LearningSnapshot.state`: no goal (a question box that starts the goal dialogue), being understood, being decided, waiting to start, in progress, paused, or complete. Above the state card it shows every card that waits for a decision — a prerequisite gap and a suggested pause. A goal understanding or change that waits replaces the state card. Every conversation starts from this page: starting a step or the goal dialogue calls the backend and then reveals the returned conversation in place.

### The status column

The column docks when the frame is at least 1024px wide (`DOCK_MIN_VIEWPORT`), can keep 300px beside a 400px center, and has a goal to show; it reports each presentation to `ctx.layout` in the commit that renders it. The frame itself lets the column dock from 768px, but a conversation that narrow wraps every other word, so below 1024px the conversation header's corner control opens the column over the conversation instead. Beside a conversation the column carries the step's controls (complete, return to the mainline) and the decision cards; beside the Goal page it points back to Today when a decision waits.

### What a learning conversation keeps

A learning conversation keeps the editor and Send, and takes text only. The permission preset and the per-conversation model selector are the coding product's, because the model is set once on the Models page, so `Nothing` takes both seats at priority −10; the composer's command menu and typed-trigger menu, which would offer files, compaction, a permission preset, and a per-conversation model, give way the same way. The token-speed and cache pills under the composer give way too; the composition sets `ui-conversation` to `contextMeter: false` for the third reading and to `attachments: false` for the add button and every file intake, and disables `ui-attachment`. Settings keep language, appearance, Enter behavior, shortcuts, the models, and the learning data; the rows for tool-call display, the default permission, usage detail, and the installed version give way the same way. The placeholder chain entry names what to write in the kind of conversation on screen.

### The cards of a conversation

Each turn of a learning conversation ends with a card the agent shows through `show_card`. The plugin keeps that tool's card in the turn with `ctx.chatTurnTools`, so it stands beside the reply rows and outside the folded process. The card reads its content from the call's arguments. `explain` shows a title and a body as Markdown; `replies` asks with replies to click; `choice` lists one control per option; `fill` takes what the learner writes. A question, and what a card says about an answer, are Markdown, as the body is: a model puts code into them. A reply is sent through the conversation's own `send`, as the learner's message. An answer goes to `remote.learning.answerCard`, which judges it and returns what it kept; the card then shows the verdict, the option picked, the one that was right, and the card's explanation.

Only the newest card shown in a conversation takes input, and only while the conversation is idle. A card whose reply was sent is closed. A reply or an answer that does not go through is said on the card, which then takes input again. A call the tool refused shows one quiet line, and only when no later call of the conversation left a card: when the agent corrects the card in the same turn, the refusal leaves nothing on screen. A reply that runs past one line grows to a second one. `code` is an editor above a Run button: the learner writes, runs as often as they like, and reads what the run printed under the card; `remote.learning.runCode` runs it and no model hears of it. Hand in to the agent can be clicked once the code on screen is the code of the last run, and calls `remote.learning.submitCode`. The conversation's `CardBoard` keeps what the learner wrote, so a card that leaves the screen shows it again.

### The label colors

The plugin marks `<body>` with `data-nstep`, and `product.css` resolves the theme's third label color to the second one there. That color reaches 3.7:1 on the page background where the second reaches 5.8:1, so every transcript timestamp, folded process row, and settings hint in the product reads at 4.5:1 or more; the plugin's own styles name the second or first label color directly.

### The model in use

The last row of the Models page chooses the model every next-step decision and every new learning conversation uses. `remote.session.modelCatalog()` lists the providers that offer at least one model, and a choice goes through `remote.learning.selectModel`. A provider that names a credential offers no model until its key is stored, and one that names none, such as the local gateway, offers its models at once, so the row reads the catalog again on every adapter, model, settings, and credential event, and it names the model in use together with its provider while no provider lists it. A conversation that is already open keeps the model it started with.

### Failures

A failed request publishes a notice in the learning view; the page that made the request shows it with the backend's message and a control that clears it. While the stream is offline the pages show the reason and a retry instead of stale state. A retry restarts the stream; after the stream failed for good, the model follows the learning state again. The model follows the state for as long as the plugin runs.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

`LearningModel` is the plugin's object layer: React-free, it implements `HostObservable<LearningView>`, follows the stream through `RemoteSnapshotStream` under `remoteAccess.whenAccess('learning/follow', …)`, and counts requests in flight in the same published view. The view keeps one reference until something in it changes. `learningFace` names every callback once; components receive the model only through the renderer-bound `useLearning` selector hook and never see `ctx`. The model also keeps one `CardBoard` per conversation that showed a card: which card on screen takes input, the reply each card sent, and the answer each took. The board reads the answers the backend kept once (`remote.learning.cardAnswers`); an answer given since the board opened is the one shown. `cardFace` binds a conversation's board to each of its cards as the `useCards` selector hook.

<a id="model-experience"></a>
## Model Experience

### Request context and condition

#### What the model sees

Nothing from this package. It makes no model request and registers no prompt section, tool, or instruction; the composer placeholder it adds stays on screen and never enters a draft. Every model-facing rule lives in `@deepseek-ai/dsh-learning`.

#### Token effect

None; this package adds no tokens to any request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


- **Consumer-visible gap** — only the current goal has a page. A goal the learner finished moves to history when the next one starts and is no longer reachable from the interface.
- **Consumer-visible gap** — the recent-learning region lists the last eight learning conversations the snapshot carries and shows a title and a status only; conversations are not searched.
- **Consumer-visible gap** — a learning conversation that is already open keeps the model it started with until the server restarts it; a model chosen later applies to the next decision and to new conversations.
- **Consumer-visible gap** — a learning conversation takes text only. Attachments, which the product brief leaves for later, have no way in: no add button, and no picked, dropped, or pasted file.
- **Consumer-visible gap** — a code card's editor is a plain text field, without syntax highlighting. What the learner wrote there is not stored: opened again, the card shows the code as it was handed in, or as it began.
- **Consumer-visible gap** — a card reads its content from the call's arguments on the page, and its earlier answers from the backend. A conversation whose cards the backend no longer holds, as after a backup is restored or the data is cleared, shows them unanswered, and an answer from one is refused.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This package exists only in nstepAgent, the learning product this fork of the Web GUI builds; its composition is `packages/bundle/nstep-app/cordis.patch.yml`. A control of the coding product is removed by registering `Nothing` below it — by id for a list entry, by priority for a single seat — never by editing the package that owns the control.

A change is walked through in a real browser before it is called done: start the product in a throwaway home against a scripted local model, follow one learner from the first goal to a finished branch, and keep the console clean at 1440, 768, and 375.

</details>
