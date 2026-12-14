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
| `TodayPage` | `main` key `today` | The goal in its current state, the next step in its sizes, and the cards where the learner decides. |
| `GoalPage` | `main` key `goal` | The goal, its starting point, the path, the knowledge, and its history. |
| `TodayIcon`, `GoalIcon` | `sidebar.panellist` | The navigation rows of the two pages. |
| `RecentLearning` | `sidebar.workspaces`, priority −10 | The goal the learner is on and the learning conversations, newest first; it shadows the session browser. |
| `LearningRightbar` | `rightbar` | The learning status column. |
| `StatusColumnToggle` | `conversation.session.header.corner` | Opens the column over the conversation where the frame cannot dock it. |
| `LearningBrandMark`, `LearningBrandName` | `sidebar.brand.mark`, `sidebar.brand.name` | The product's mark and name. |
| `DataSettings` | `settings.section` id `learning-data` | Export, restore, and clear the learning records. Export keeps the file through `ctx.fileActions`: Desktop asks where, and the page says the backup was saved, or nothing when the learner puts the save away; a browser only starts the download. |
| `SettingsNoticeLink` | `settings.notice` | Draws nothing; hands the settings shell's open action to the model. |
| `ModelPicker` | `settings.models.footer` id `learning-model` | Which model the product uses, chosen from the live model catalog. |
| `InstructionCaption` | `conversation.chat.user.before` | Says above its bubble that the product sent a message: the request that starts, resumes, or verifies a step. |
| `LearningPlaceholder` | `conversation.input.placeholder` | What to write in the conversation on screen: the goal dialogue, a step, a verification, a step a branch set aside, or a step that is over. |
| `LearningTurnProcess` | `conversation.chat.node` key `turn-process`, priority −10 | The row above a finished turn: nothing to see for a turn that ended well, one line for a turn that was stopped or failed. |
| `StepTailNote` | `conversation.chat.turnTail` id `learning-step-tail` | Under the last turn of a step's conversation. Once every standard is met, a card asks for the step to be finished right there and glows once as it arrives, then follows the request in place: under way, the step over and its next step being decided, or the next step not decided and offered to be asked for again. For what else became of a step, a line: that its next step waits on the Today page, or nowhere because the goal is complete; that a step a branch set aside comes back, with the way to the Today page; and that a step another replaced is gone, as one that ended with its branch is too. |
| `LearningCardView` | `tool.call.toolview` key `show_card` | The card each turn of a learning conversation ends with: an explanation with replies to click, a question answered on the page, or a question with replies alone. |
| `Nothing` | `conversation.input.overlay` id `slash-menu`; `settings.general.group.display.item` id `transcript-view`; both at priority −10 | Draws nothing. Each entry takes the place of a control of the coding product. |

Once the `main` registrations exist the plugin selects the Today panel, so the product opens there. The composition turns off the frame's own session controls for it: `ui-workspace` with `sessionControls: false` restores no Conversation at startup and registers no session or Workspace command, and `ui-sidebar` with `newSession: false` offers no New Session.

### The Today page

The page renders the goal's state from `LearningSnapshot.state`: no goal (a question box that starts the goal dialogue), being understood, being decided, waiting to start, in progress, paused, or complete. Above the state card it shows every card that waits for a decision — a prerequisite gap and a suggested pause; the card of a gap says each of its lines as a label apart from what it says. A goal understanding or change that waits replaces the state card. Every conversation starts from this page: starting a step or the goal dialogue calls the backend and then reveals the returned conversation in place.

A step that waits to start is offered in its sizes, as “A step and its sizes” below describes: one that comes in several is one card a size, each with the way to start it. Under the cards, `StepCompare` sets the sizes beside each other, a row a size: each other size with one sentence on whom it suits, and the recommended one with the first sentence of its reason; the whole reason and the step's brief for its tutor sit behind a disclosure, beside the way to decide the step again. A step in one size has its reason as a paragraph. A step in progress is shown by its facts, with the way back into its conversation and, inside a branch, the way back to the mainline; while a verification waits, the page says how many standards still need an answer. Above the cards it marks the step that finished last as done, while the learner waits for what follows it. Confirming a goal understanding brings the learner back to this page, where the next step is decided and offered.

### The status column

The column docks when the frame is at least 1024px wide (`DOCK_MIN_VIEWPORT`), can keep 300px beside a 400px center, and has a goal to show; it reports each presentation to `ctx.layout` in the commit that renders it. The frame itself lets the column dock from 768px, but a conversation that narrow wraps every other word, so below 1024px the conversation header's corner control opens the column over the conversation instead.

What the column shows follows the surface that fills the main column. Only beside a conversation does the column take decisions and name the step that finished last. In a conversation, the cards of a goal understanding or change, of a reported prerequisite gap, and of a suggested pause are answered in the column; a decision being made says so there and a failed decision offers its retry, unless the conversation on screen is the one of the step the decision follows, where the note under the conversation says it. A step in progress with a standard no evidence covers yet offers, in the step itself, to finish ahead of the evidence, which starts the verification; the way to finish a step whose standards are all met is the end of its conversation (`StepTailNote`), never the column. Beside the Goal page the column points a waiting decision to the Today page and leaves the goal, the path, and the knowledge to the Goal page. The Today page owns the decision cards and the choice of the next step itself.

With nothing waiting for a decision, the column opens on the goal — its name, which opens the Goal page, and how many steps are done, with a paused goal saying so — and then on the step: the one in progress, or the one that waits to start. Beside a conversation, once the next step is decided, it first marks the step that finished last as done. On the Today page the page shows a waiting step in its sizes; everywhere else the column does: a step with several sizes as one row a size and no card of the step below them (each size has standards of its own, and the Today page shows the step at length), with, in a conversation, an outlined control under the rows to the fuller choice on the Today page, and a step with one size through the way to the Today page. On the Today page the column shows no card of the step, as the page shows it in its main column. Opened on the conversation of an earlier step from the recent list, the column shows that step as it stands, read-only and without its standards, and offers no way to finish a step: that shows only beside the conversation of the step in progress itself; while a step waits to start, the column names that step under the one on show, as the way to the Today page goes to it. Under the steps come the branch it lies in, with the way back to the mainline, the path, and the knowledge. The knowledge lists only what the learner has something recorded against — an item never assessed is on the Goal page alone — the most established first and, within one standing, the one changed last first; the column lists six and a line for the rest.

The column is one surface: every line of its text starts on one axis, 20px in; a hairline sets one block from the next; nothing is framed inside it; and its labels are set apart by size and color, not by letter spacing. When the next-step decision that was running lands, the column glows once (`useColumnFlash`, in the color the frame's own right column flashes).

Some lines appear only when they say something. The way to finish a step ahead of its evidence shows only while a standard still lacks evidence and only for a step in progress: a step being verified is asked about in its conversation, and a step whose standards are all met is finished from the end of its conversation. While a verification waits, the column says how many standards still need an answer only where that verification's questions are not on screen, that is, outside the conversation. With no step to show, the column says so only while nothing is being decided. The path holds the steps that were started, at most the last eight and a line for those it leaves out: a step that still waits is no step walked, a path that would hold the step on screen alone is not shown, and beside the conversation of the step that finished last that step is left out, as the line above names it — on a page laid over that conversation the path keeps the step.

### The recent-learning region

The first card of the sidebar's learning region names the goal the learner is on; its title opens the Goal page. Under the title the card says where the goal stands. Once the goal's dialogue has begun and proposed nothing yet, it says the goal is being understood. While the goal is still being settled, it says so. With a step in hand, it keeps to the goal where the status column has the step: beside that step's conversation, and on the pages, where the column or the main column shows the step and how far along it is. Where nothing else on screen says it — a frame too narrow for the column, or the conversation of another step, which the column shows in its place — the card gives the step's number and kind, one line for how far that step is along its standards, and the count beside it. With a step waiting to start, it says the next step is ready; with neither, it counts the steps that are done. A paused goal says so beside that line, and a completed goal says it is completed. With no goal, the card says how to start one and offers the way to the Today page.

The list under the card holds the learning conversations the snapshot carries, newest first, each by its step's title on one line with how that step stands and a time under it; a row opens its conversation. The list appears only when there is a conversation to return to. A row is marked as the one on screen only while a conversation fills the main column: the Today page and the Goal page cover a conversation without closing it. The collapsed rail keeps the first four conversations as icons.

### What a learning conversation keeps

A learning conversation keeps the editor and Send, and takes text only: the composition sets `ui-conversation` to `contextMeter: false` for the context-usage reading under the composer and to `attachments: false` for the add button and every file intake, and the typed-trigger menu, which would offer files, compaction, and other commands, gives way — `Nothing` takes the `slash-menu` overlay at priority −10. Settings keep language, appearance, Enter behavior, shortcuts, the models, and the learning data; the row for tool-call display gives way the same way. The placeholder chain entry names what to write in the kind of conversation on screen.

The row the coding product draws above each finished turn — its duration and the way to open the turn's process — gives way too: `LearningTurnProcess`, registered below it at priority −10, draws nothing above a turn that ended well and only announces it to a screen reader. A turn that was stopped or failed still says so in one line. Under the last turn, `StepTailNote`, an entry of `conversation.chat.turnTail`, says where the learner stands once there is something to do about it: a card finishes a step whose standards all have passing evidence from there — it glows once as it arrives, waits while the request is under way, and then says the step is over and its next step is being decided, or was not decided and can be asked for again — and a line says of a step that is over what became of it. Where the status column shows the sizes of the next step beside the conversation, an outlined button on the line sends the learner across to them: the column brings them into view, sets the focus on the first of them, and glows, as it does when they land in it. Where the column cannot dock, the line leads on to the Today page. The entry is told by the slot whether its turn is the conversation's last, and speaks only under that one.

### The cards of a conversation

Each turn of a learning conversation ends with a card the agent shows through `show_card`. The plugin keeps that tool's card in the turn with `ctx.chatTurnTools`, so it stands beside the reply rows and outside the folded process. The card reads its content from the call's arguments. `explain` shows a title on one line and a body as Markdown; `replies` asks with replies to click; `choice` lists one control per option; `fill` takes what the learner writes in a field that grows with the answer; Enter submits it and Shift+Enter breaks the line. A question, and what a card says about an answer, are Markdown, as the body is: a model puts code into them. A title, an option, and a reply are shown as one line of plain words, whatever marks the model wrote around them. A reply is sent through the conversation's own `send`, as the learner's message, as the line that is shown. An answer goes to `remote.learning.answerCard`, which judges it and returns what it kept; the card then shows the verdict, the option picked, the one that was right, and the card's explanation. A fill is judged by its words alone: one unlike the reference answers is said not to match them, not to be wrong, and the agent says whether the meaning is right.

Only the newest card shown in a conversation takes input, and only while the conversation is idle. A card whose reply was sent is closed. A reply that only asks to complete the step is not shown: completing a step is the page's own button, and such a reply would send the agent words alone. On a question or a code card, neither is a reply that gives no answer (`写好了`, `画完了，说结果`, `我记得，先答`, `我数出来了，但不确定对不对`): the answer is written and the code handed in on the card, and such a reply would close it with nothing in its place. A question shown while a verification of the step waits has no replies at all: each would be an answer the agent wrote. Once the step a conversation belongs to is over, no card in it takes input, whatever its position: a reply or an answer would go into a step that no longer takes them. A reply or an answer that does not go through is said on the card, which then takes input again. A call the tool refused shows one quiet line, and only when no later call of the conversation left a card: when the agent corrects the card in the same turn, the refusal leaves nothing on screen. A reply that runs past one line grows to a second one. `code` is an editor that grows with its code, up to 440px, above a Run button: the learner writes, runs as often as they like, and reads what the run printed under the card; `remote.learning.runCode` runs it and no model hears of it. Hand in to the agent can be clicked once the code on screen is the code of the last run, and calls `remote.learning.submitCode`. The conversation's `CardBoard` keeps what the learner wrote, so a card that leaves the screen shows it again.

### The text the model wrote

Every text a learning surface shows of a goal, a step, or a card was written by a model, which puts Markdown marks, list markers, and line breaks into fields the page gives one line to. `present.ts` reads such a text for the page; it changes what is shown and never what is stored. `line` returns a text as one line: invisible characters and line breaks go, the marks of emphasis, code, links, and footnotes come off while every word and every letter of the code stays, and a list marker, an ordinal, or a heading mark in front is dropped. `item` is `line` without the punctuation a sentence ends with, for a title or one item of a list; a question keeps its mark. `points` reads a text the model wrote as a list into its items, each without its marker — also when the list stands on one line, split by semicolons or sentence ends. `isRich` says whether a text carries more than plain words — several lines, emphasis, code, a list, a link, or a footnote — and `Prose` lays such a text out as Markdown while a plain sentence stays one paragraph. `summaryOf` is the one sentence a step is shown by: the step's own summary or, when the step carries none, the first sentence of what its tutor reads. `when` gives a stored timestamp for a list row: the time today, else the date, in the reader's locale.

So a field the page gives one line to — a goal's or a step's title, a task, a standard, an option, a reply, a knowledge item's name, a branch's gap and exit condition — is cleaned. A field that carries prose — a goal's understanding, the profile, a change's reason, a step's rationale and full brief, a knowledge item's description — goes through `Prose`. The scope and the limits of a goal proposal are listed as points; a proposal that lists neither shows the points of its description. The Goal page shows the understanding the learner confirmed alone: a goal's description is written for the stages that follow, and no page shows it. A reply or an option the learner clicks goes into the conversation as that cleaned line, as the learner's own turn; the service judges an option by its words with the marks left out.

### A step and its sizes

Every surface shows a step through the same pieces. `StepFacts` gives the step's kind, its number, the branch it lies in, and, for a step that was started, how it stands; its title; the one sentence it comes down to; its standards, each marked as having evidence or not, with the count and one progress line; and, on one line, its difficulty and its time, set off by dots. The Today page sets it in the page's type and lists the few things the step has the learner do; the status column sets it in a smaller type and lists none, as the conversation's cards say them as they come. In the status column a step on hand keeps to where it stands — its number and how it stands, the dot beside them turning while a verification runs — its title, the count and the progress line, and its standards behind dsh's `DisclosureRow`; the one sentence and the difficulty and time wait for a step that has not started, as the rows of a waiting step say them too. A step that waits to be chosen in its sizes shows no standards (`standards`).

A waiting step comes in sizes. `choicesOf` lists them smallest first: the size the agent recommends and the two it was decided with; a step that carries no size of its own ranks as the standard one, and a step decided without others is one choice. `StepChoices` lays them out as cards on the Today page, one card a size with its title, its one sentence, how long and how hard it is, and the way to start it; the recommended size carries the one primary action. `StepCompare` sets the sizes under the cards, a row a size with its name and the one sentence on whom it is for: another size by its own reason, without the word that says it suits and speaking to the learner (`suitsOf`), the recommended one by the first sentence of its reason, with one accent edge. `StepRows` lays them out as rows in the status column: a row names its size and how long and how hard it is, and clicking it starts that size; the recommended row is marked. Where the sizes share their title, the title is said once above the rows and each row says its size's one sentence. The recommended size starts through `start`; another starts through `chooseStep`, which calls `remote.learning.chooseStep` and reveals the conversation it returns. The cards sit side by side and stack below 520px.

### The label colors

The plugin marks `<body>` with `data-nstep`, and `product.css` resolves the theme's third label color to the second one there. That color reaches 3.7:1 on the page background where the second reaches 5.8:1, so every transcript timestamp and settings hint in the product reads at 4.5:1 or more; the plugin's own styles name the second or first label color directly.

### The model in use

The last row of the Models page chooses the model every next-step decision and every new learning conversation uses. `remote.session.modelCatalog()` lists the providers that offer at least one model, and a choice goes through `remote.learning.selectModel`. A provider that names a credential offers no model until its key is stored, and one that names none, such as the local gateway, offers its models at once, so the row reads the catalog again on every adapter, model, settings, and credential event, and it names the model in use together with its provider while no provider lists it. A conversation that is already open keeps the model it started with.

### Failures

A failed request publishes a notice in the learning view; the page that made the request shows it with the backend's message and a control that clears it. While the stream is offline the pages show the reason and a retry instead of stale state. A retry restarts the stream; after the stream failed for good, the model follows the learning state again. The model follows the state for as long as the plugin runs.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

`LearningModel` is the plugin's object layer: React-free, it implements `HostObservable<LearningView>`, follows the stream through `RemoteSnapshotStream` under `remoteAccess.whenAccess('learning/follow', …)`, and counts requests in flight in the same published view. The view keeps one reference until something in it changes. `learningFace` names every callback once; components receive the model only through the renderer-bound `useLearning` selector hook and never see `ctx`. The model also keeps one `CardBoard` per conversation that showed a card: which card on screen takes input, the reply each card sent, and the answer each took. The board reads the answers the backend kept once (`remote.learning.cardAnswers`); an answer given since the board opened is the one shown. `cardFace` binds a conversation's board to each of its cards as the `useCards` selector hook.

The view also says whether a conversation fills the main column (`onConversation`). The plugin reports it from the layout's panel state through `LearningModel.reportConversation`, and the sidebar marks a conversation as the one on screen only while it is true. What a model wrote reaches a surface through `present.ts`, a module of pure readers with no React and no state, so the rule for a one-line text and for prose is kept in one place. Copy is locale-owned: the plugin registers the `learning` namespace with eight dictionaries, and Simplified Chinese is the key set the others are typed against.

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
- **Consumer-visible gap** — the recent-learning region lists the last eight learning conversations the snapshot carries and shows a title, a status, and a time only; conversations are not searched.
- **Consumer-visible gap** — a learning conversation that is already open keeps the model it started with until the server restarts it; a model chosen later applies to the next decision and to new conversations.
- **Consumer-visible gap** — a learning conversation takes text only. Attachments, which the product brief leaves for later, have no way in: no add button, and no picked, dropped, or pasted file.
- **Consumer-visible gap** — a code card's editor is a plain text field, without syntax highlighting. What the learner wrote there is not stored: opened again, the card shows the code as it was handed in, or as it began.
- **Consumer-visible gap** — a card reads its content from the call's arguments on the page, and its earlier answers from the backend. A conversation whose cards the backend no longer holds, as after a backup is restored or the data is cleared, shows them unanswered, and an answer from one is refused.
- **Consumer-visible gap** — a turn that ended well leaves no row above its content, so the page offers no way to open that turn's process.
- **Consumer-visible gap** — a one-line text loses only the marks `present.ts` knows; a construct it does not, such as a table, stays as written in a one-line field.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This package exists only in nstepAgent, the learning product this fork of the Web GUI builds; its composition is `packages/bundle/nstep-app/cordis.patch.yml`. A control of the coding product is removed by registering `Nothing` below it — by id for a list entry, by priority for a single seat — never by editing the package that owns the control. Where the learning product keeps something of a control, its own component takes the seat the same way: `LearningTurnProcess` under the row above a finished turn.

A change is walked through in a real browser before it is called done: start the product in a throwaway home against a scripted local model, follow one learner from the first goal to a finished branch, and keep the console clean at 1440, 768, and 375.

</details>
