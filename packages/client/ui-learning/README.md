---
description: "Learning surfaces for nstepAgent, the learning product this fork of the Web GUI builds: the Today page, the Goal page, the learning status column, the recent-learning region, the learning data settings page, and the open source licenses settings page; for users and maintainers of the learning experience."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-learning

English | [中文](README.zh.md)

## Summary

The learning product shows one goal at a time and, at any moment, one thing to do about it. This plugin owns what the learner sees outside a conversation — the **Today** page, the **Goal** page, the **learning status** column, the **recent learning** region, the brand row, the **learning data** and **open source licenses** settings pages — and the card each turn of a conversation ends with. One `LearningModel` follows the backend's `learning/follow` stream and carries every write; each registration receives it as the `useLearning` hook and plain callbacks, and each card as the `useCards` hook.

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
| `GoalPage` | `main` key `goal` | The goal, its starting point, the step in its own card — the one in progress, or the one that waits — and what the branch it lies in fills and when it ends, the path, the knowledge, its changes, and under them the goals finished before it, each read-only. |
| `TodayIcon`, `GoalIcon` | `sidebar.panellist` | The navigation rows of the two pages. |
| `RecentLearning` | `sidebar.workspaces`, priority −10 | The goal the learner is on, the step in hand with how far along it is beside a conversation, and the learning conversations, newest first, which `Manage` (`recent.manage`) turns into boxes, to delete the picked ones together; it shadows the session browser. |
| `LearningRightbar` | `rightbar` | The learning status column: the goal, the steps walked, and the knowledge, a line each; nothing is decided in it. Over the conversation it is a named dialog: Escape closes it, a dialog opened inside it takes the first Escape, and the focus returns to the control that opened it. |
| `StatusColumnToggle` | `conversation.session.header.corner` | Opens the column over the conversation where the frame cannot dock it. |
| `LearningBrandMark`, `LearningBrandName` | `sidebar.brand.mark`, `sidebar.brand.name` | The product's mark and name. |
| `DataSettings` | `settings.section` id `learning-data` | Export, restore, and clear the learning records. Export keeps the file through `ctx.fileActions`: Desktop asks where, and the page says the backup was saved, or nothing when the learner puts the save away; a browser only starts the download. |
| `LicenseSettings` | `settings.section` id `licenses` | The product’s license and its third-party notices, each as the repository keeps it. `scripts/gen-license-documents.ts` renders the root `LICENSE` and `THIRD_PARTY_NOTICES.md` into `src/client/locales/license-documents.ts`, and `--check` verifies that module. |
| `SettingsNoticeLink` | `settings.notice` | Draws nothing; hands the settings shell's open action to the model. |
| `ModelPicker` | `settings.models.footer` id `learning-model` | Which model the product uses, chosen from the live model catalog. |
| `LearningPlaceholder` | `conversation.input.placeholder` | What to write in the conversation on screen: the goal dialogue, a step, a verification, a step a branch set aside, or a step that is over. |
| `LearningTurnProcess` | `conversation.chat.node` key `turn-process`, priority −10 | The row above a finished turn: nothing to see for a turn that ended well, one line for a turn that was stopped or failed. |
| `StepTailNote` | `conversation.chat.turnTail` id `learning-step-tail` | Under the last turn of a step's conversation, the flow of the step. While a standard still lacks evidence, an outlined way to finish the step ahead of it, which starts the verification; once every standard is met, a card asks for the step to be finished right there and glows as the way arrives — once for each arrival, and not again when the note is drawn under a new turn — then follows the request in place: under way, the step over and its next step being decided, or the next step not decided and offered to be asked for again. A next step that waits is chosen there, in its sizes as rows or by its one start, with the way to the Today page. A change of the goal waits there as the card it is confirmed on. For what else became of a step, a line: that its next step waits on the Today page; that a step a branch set aside comes back, with the way to the Today page; that a step another replaced is gone, as one that ended with its branch is too; and that the goal is complete. |
| `LearningCardView` | `tool.call.toolview` key `show_card` | The card each turn of a learning conversation ends with: an explanation with replies to click, a question answered on the page, or a question with replies alone. |
| `Nothing` | `conversation.input.overlay` id `slash-menu`; `settings.general.group.display.item` id `transcript-view`; both at priority −10 | Draws nothing. Each entry takes the place of a control of the coding product. |

Once the `main` registrations exist the plugin selects the Today panel, so the product opens there. The composition turns off the frame's own session controls for it: `ui-workspace` with `sessionControls: false` restores no Conversation at startup and registers no session or Workspace command, and `ui-sidebar` with `newSession: false` offers no New Session.

### The Today page

The page renders the goal's state from `LearningSnapshot.state`: no goal (a question box that starts the goal dialogue), being understood, being decided, waiting to start, in progress, paused, or complete. Above the state card it shows every card that waits for a decision — a prerequisite gap and a suggested pause; the card of a gap says each of its lines as a label apart from what it says. A goal understanding or change that waits replaces the state card. A reported gap, a suggested pause, a failed decision's retry, and the way out of a branch are decided on this page alone. Every conversation starts from this page: starting a step or the goal dialogue calls the backend and then reveals the returned conversation in place. Under a failed decision's retry the page says the model is most likely taking long to think, or the gateway is not answering, and to choose a faster model if it keeps happening (`blocked.hint`).

While `LearningSnapshot.modelReachable` is `false` — the route in use declares an endpoint of its own and it did not answer the service's probe — a status line above the state card says that the local model gateway cannot be reached; the start controls stay usable, so the learner can still try. Nothing shows while the field is absent or `true`, nor above the card that sends the learner to the model settings.

A step that waits to start is offered in its sizes, as “A step and its sizes” below describes: one that comes in several is one card a size, each with the way to start it; under the cards of a waiting step of a branch sits the way back to the mainline, which asks first. Under the cards, `StepCompare` sets the sizes beside each other, a row a size: each other size with one sentence on whom it suits, and the recommended one with the first sentence of its reason; the whole reason and the step's brief for its tutor sit behind a disclosure, beside the way to decide the step again. A step in one size has its reason as a paragraph. A step in progress is shown by its facts, with the way back into its conversation and, inside a branch, the way back to the mainline; while a verification waits, the page says how many standards still need an answer. Above the cards it marks the step that finished last as done while the learner waits for what follows it, and only while that step lies on the way to the one shown: on the mainline, or in a branch still open. A step of a branch that has closed is not named, as the step shown was proposed before it (`lastDoneToName`). Confirming a goal understanding brings the learner back to this page, where the next step is decided and offered.

### The status column

The column docks when the frame is at least 1024px wide (`DOCK_MIN_VIEWPORT`), can keep 300px beside a 400px center, and has a goal to show; it reports each presentation to `ctx.layout` in the commit that renders it. The frame itself lets the column dock from 768px, but a conversation that narrow wraps every other word, so below 1024px the conversation header's corner control opens the column over the conversation instead. Over the conversation the column is the top layer (`useModalLayer`): Escape closes it, a dialog opened inside it takes the first Escape, and the focus goes back to the control that opened it.

The column decides nothing: the next step is chosen and a step is completed at the end of its conversation, a reported gap, a suggested pause, and the way back to the mainline are on the Today page; a failed decision's retry is on the Today page and under the last turn of the conversation whose step it followed; and a change of the goal is confirmed in the conversation that proposed it. Beside a conversation the column says a request that failed there, as the end of the conversation is where its action was taken. Beside the Goal page it keeps to the goal, as that page lists the path and the knowledge itself.

The column holds three short parts, a line each. The goal opens it: its name, which opens the Goal page, and how many steps are done, with a paused goal saying so. Under it the path holds the steps that were started, earliest first, at most the last eight with a line for those it leaves out, each beginning at one line and named by its title and how it stands — the step where a branch begins says so before its dot, and the steps after it in that branch do not; a title that runs over two lines shares its words between them — done, current, verifying, set aside, or skipped; a step that still waits to be started is no step walked. A step that kept its conversation opens it from its title; one whose conversation was deleted, or that never opened one, only reads. Under the path the knowledge lists what the learner has something recorded against — an item never assessed is on the Goal page alone — the most established first and, within one standing, the one changed last first; the column lists six and a line for the rest. Beside the Goal page the column shows the goal alone. A link of the column that takes the learner to a page or a conversation closes the column where it covered the conversation.

The column is one surface: every line of its text starts on one axis, 20px in; a hairline sets one block from the next; nothing is framed inside it; and its labels are set apart by size and color, not by letter spacing. On the path the step in progress reads by its weight, and a step another replaced by its title struck through.


### The recent-learning region

The first card of the sidebar's learning region names the goal the learner is on; its title opens the Goal page. Under the title the card says where the goal stands. Once the goal's dialogue has begun and proposed nothing yet, it says the goal is being understood. While the goal is still being settled, it says so. Beside a conversation — the step's own or that of another step — the card is the one place on screen that says the step in hand: its number and kind, one line for how far that step is along its standards, and the count beside it; a step on a branch ends that line by saying so. On a page the main column says the step, and the card keeps to the goal: with a step waiting to start, it says the next step is ready; with neither, it counts the steps that are done. A paused goal says so beside that line, and a completed goal says it is completed. With no goal, the card says how to start one and offers the way to the Today page.

The list under the card holds the learning conversations the snapshot carries, newest first, each by its step's title on one line with how that step stands and a time under it; a row opens its conversation. The list appears only when there is a conversation to return to, and the conversation of the step in progress is not in it. A row is marked as the one on screen only while a conversation fills the main column: the Today page and the Goal page cover a conversation without closing it. `Manage` (`recent.manage`) turns the rows into boxes; `Delete selected` (`recent.deleteSelected`) deletes the picked conversations together through `remote.learning.deleteConversations`, after one confirmation that says what goes and what stays — the conversations and their cards go, and the steps, their evidence, and the path stay. A conversation that was on screen is not left once it is deleted: the learner is taken to the Today page. A refusal keeps the confirmation open and says why in words of the page's own: a step in hand, a step that is gone, how many conversations could not be archived, or, for any other, the backend's message; while the request is in flight the confirmation cannot be closed. When managing ends the focus goes back to `Manage`, or to the list itself when nothing is left to manage, and a deletion that was done is said once to a screen reader (`recent.deleted`). Beside a conversation the card above the list carries one line, `sidebar.waitingToday`, while a reported gap or a suggested pause waits on the Today page: it opens that page, and leaves once the decision is taken; on the Today page itself it is not shown. The collapsed rail keeps the first four conversations as icons.

### What a learning conversation keeps

A learning conversation keeps the editor and Send, and takes text only: the composition sets `ui-conversation` to `contextMeter: false` for the context-usage reading under the composer and to `attachments: false` for the add button and every file intake, and the typed-trigger menu, which would offer files, compaction, and other commands, gives way — `Nothing` takes the `slash-menu` overlay at priority −10. Settings keep language, appearance, Enter behavior, shortcuts, the models, the learning data, and the open source licenses; the row for tool-call display gives way the same way. The placeholder chain entry names what to write in the kind of conversation on screen.

The row the coding product draws above each finished turn — its duration and the way to open the turn's process — gives way too: `LearningTurnProcess`, registered below it at priority −10, draws nothing above a turn that ended well and only announces it to a screen reader. A turn that was stopped or failed still says so in one line. Under the last turn, `StepTailNote`, an entry of `conversation.chat.turnTail`, carries the flow of the step, as its row in the table above describes: the way to finish the step, the next step waiting to be chosen, and a line for what else became of a step. The entry is told by the slot whether its turn is the conversation's last, and speaks only under that one.

### The cards of a conversation

Each turn of a learning conversation ends with a card the agent shows through `show_card`. The plugin keeps that tool's card in the turn with `ctx.chatTurnTools`, so it stands beside the reply rows and outside the folded process. The card reads its content from the call's arguments. `explain` shows a title on one line and a body as Markdown; `replies` asks with replies to click; `choice` lists one control per option; `fill` takes what the learner writes in a field that grows with the answer; Enter submits it and Shift+Enter breaks the line. A question, and what a card says about an answer, are Markdown, as the body is: a model puts code into them. A title, an option, and a reply are shown as one line of plain words, whatever marks the model wrote around them. A reply is sent through the conversation's own `send`, as the learner's message, as the line that is shown. An answer goes to `remote.learning.answerCard`, which judges it and returns what it kept; the card then shows the verdict, the option picked, the one that was right, and the card's explanation. A fill is judged by its words alone: one unlike the reference answers is said not to match them, not to be wrong, and the agent says whether the meaning is right.

Only the newest card shown in a conversation takes input, and only while the conversation is idle. A card whose reply was sent is closed. The requests the product itself sends into a conversation, to start, resume, or complete a step, are not bubbles in the learner's words: the chat shows each as a row titled `message.trigger.learning` that opens on the request. A reply that only asks to complete the step is not shown: completing a step is the page's own button, and such a reply would send the agent words alone. On a question or a code card, neither is a reply that gives no answer (`写好了`, `画完了，说结果`, `写了两句你看看`, `写好了，帮我看看`, `我记得，先答`, `我数出来了，但不确定对不对`): the answer is written and the code handed in on the card, and such a reply would close it with nothing in its place. A question shown while a verification of the step waits has no replies at all: each would be an answer the agent wrote. A card shown while a change of the goal waits for the learner's decision has no replies either, whatever its kind: the decision is taken in the conversation that proposed the change or on the Today page, and a reply would only send the agent words that settle nothing. Once the step a conversation belongs to is over, no card in it takes input, whatever its position: a reply or an answer would go into a step that no longer takes them. A reply or an answer that does not go through is said on the card, which then takes input again. A call the tool refused shows one quiet line, and only when no later call of the conversation left a card: when the agent corrects the card in the same turn, the refusal leaves nothing on screen. A reply that runs past one line grows to a second one. Under an explanation the page adds two replies of its own, to go a layer deeper and to hear the mechanism itself, shown once however often the card lists them. The replies of a card sit in one grid: two in a row, three in a row, four as two rows of two, and more as rows of three, each as wide as the others in its row, each row as wide as the card, and the text centered. `code` is a code editor that grows with its code, up to 440px, above a Run button: `code-editor.tsx` mounts CodeMirror for Python, with the syntax highlighted in the token palette of the Markdown code blocks, the words written in the card and Python's own names offered as completion while the learner writes, Tab and Shift+Tab moving a line's indentation by four spaces, undo and redo, and Escape leaving the editor; the learner writes, runs as often as they like, and reads what the run printed under the card; `remote.learning.runCode` runs it and no model hears of it. Hand in to the agent can be clicked once the code on screen is the code of the last run, and calls `remote.learning.submitCode`. The conversation's `CardBoard` keeps what the learner wrote, so a card that leaves the screen shows it again, and the browser's local storage keeps it across page loads (`code-drafts.ts`, one entry per card under `nstep.learning.code-draft.v1`). A draft goes when its code is handed in, when the backend's answer for the card arrives, and when the learning records are cleared or replaced. Where the page has no storage, or the browser refuses to write to it, the code lives as long as the page and nothing is said.

### The text the model wrote

Every text a learning surface shows of a goal, a step, or a card was written by a model, which puts Markdown marks, list markers, and line breaks into fields the page gives one line to. `present.ts` reads such a text for the page; it changes what is shown and never what is stored. `line` returns a text as one line: invisible characters and line breaks go, the marks of emphasis, code, links, and footnotes come off while every word and every letter of the code stays, and a list marker, an ordinal, or a heading mark in front is dropped. `item` is `line` without the punctuation a sentence ends with, for a title or one item of a list; a question keeps its mark. `points` reads a text the model wrote as a list into its items, each without its marker — also when the list stands on one line, split by semicolons or sentence ends. `isRich` says whether a text carries more than plain words — several lines, emphasis, code, a list, a link, or a footnote — and `Prose` lays such a text out as Markdown while a plain sentence stays one paragraph. `summaryOf` is the one sentence a step is shown by: the step's own summary or, when the step carries none, the first sentence of what its tutor reads. `when` gives a stored timestamp for a list row: the time today, else the date, in the reader's locale.

So a field the page gives one line to — a goal's or a step's title, a task, a standard, an option, a reply, a knowledge item's name, a branch's gap and exit condition — is cleaned. A field that carries prose — a goal's understanding, the profile, a change's reason, a step's rationale and full brief, a knowledge item's description — goes through `Prose`. The scope and the limits of a goal proposal are listed as points; a proposal that lists neither shows the points of its description. The Goal page shows the understanding the learner confirmed alone: a goal's description is written for the stages that follow, and no page shows it. A reply or an option the learner clicks goes into the conversation as that cleaned line, as the learner's own turn; the service judges an option by its words with the marks left out.

### A step and its sizes

Every surface shows a step through the same pieces. `StepFacts` gives the step's kind, its number, the branch it lies in, and, for a step that was started, how it stands; its title; the one sentence it comes down to; its standards, each marked as having evidence or not, with the count and one progress line; and, on one line, its difficulty and its time, set off by dots. The Today page sets it in the page's type and lists the few things the step has the learner do; the Goal page sets it as a section of the page, under a heading of its own. A step that waits to be chosen in its sizes shows no standards (`standards`).

A waiting step comes in sizes. `choicesOf` lists them smallest first: the size the agent recommends and the two it was decided with; a step that carries no size of its own ranks as the standard one, and a step decided without others is one choice. `StepChoices` lays them out as cards on the Today page, one card a size with its title, its one sentence, how long and how hard it is, and the way to start it; the recommended size carries the one primary action. `StepCompare` sets the sizes under the cards, a row a size with its name and the one sentence on whom it is for: another size by its own reason, without the word that says it suits and speaking to the learner (`suitsOf`), the recommended one by the first sentence of its reason, with one accent edge. `StepRows` lays them out as rows at the end of the conversation of the step before, under the card that says that step is over: a row names its size and how long and how hard it is, and clicking it starts that size; the recommended row is marked. Where the sizes share their title, the title is said once above the rows and each row says its size's one sentence. The recommended size starts through `start`; another starts through `chooseStep`, which calls `remote.learning.chooseStep` and reveals the conversation it returns. The cards sit side by side and stack below 520px.

### The label colors

The plugin marks `<body>` with `data-nstep`, and `product.css` resolves the theme's third label color to the second one there. That color reaches 3.7:1 on the page background where the second reaches 5.8:1, so every transcript timestamp and settings hint in the product reads at 4.5:1 or more; the plugin's own styles name the second or first label color directly.

### Titles and inline code

A title asks the browser for two things: to spread its characters over its lines (`text-wrap: balance`, where the title wraps at all), and to break between phrases rather than inside one (`word-break: auto-phrase`). Inline code beside a full-width mark keeps less room on that side: a comma or a closing bracket before the code, and an opening bracket after it, carry a blank half of their own. CSS cannot read the text node next to an element, so `LearningMarkdown`, which every learning surface lays the model's Markdown out through, reads the character on each side of each run of inline code and marks the code with `data-cjk-before` or `data-cjk-after`; `product.css` then gives that side of the code's box 2px of padding instead of 5px. A code block is not marked, and neither is a run with a space, a letter, or a mark of the other kind beside it.

### The model in use

The last row of the Models page chooses the model every next-step decision and every learning conversation uses. `remote.session.modelCatalog()` lists the providers that offer at least one model, and a choice goes through `remote.learning.selectModel`. A provider that names a credential offers no model until its key is stored, and one that names none, such as the local gateway, offers its models at once, so the row reads the catalog again on every adapter, model, settings, and credential event, and it names the model in use together with its provider while no provider lists it. A conversation that is already open moves to the chosen model from its next step; a step that has begun preparing finishes on the model it fixed.

### Failures

A failed request publishes a notice in the learning view; the page that made the request shows it with the backend's message and a control that clears it. While the stream is offline the pages show the reason and a retry instead of stale state. A retry restarts the stream; after the stream failed for good, the model follows the learning state again. The model follows the state for as long as the plugin runs. Deleting conversations is the one request whose refusal is not said there: the confirmation of the deletion says it in words of its own.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

`LearningModel` is the plugin's object layer: React-free, it implements `HostObservable<LearningView>`, follows the stream through `RemoteSnapshotStream` under `remoteAccess.whenAccess('learning/follow', …)`, and counts requests in flight in the same published view. The view keeps one reference until something in it changes. `learningFace` names every callback once; components receive the model only through the renderer-bound `useLearning` selector hook and never see `ctx`. The model also keeps one `CardBoard` per conversation that showed a card: which card on screen takes input, the reply each card sent, and the answer each took. The board reads the answers the backend kept once (`remote.learning.cardAnswers`); an answer given since the board opened is the one shown. `cardFace` binds a conversation's board to each of its cards as the `useCards` selector hook. The board also keeps the code written on its code cards and not handed in through a `CodeDraftStore`: the page's memory, and the browser's local storage, which `code-drafts.ts` sweeps when the records are cleared or replaced and when a conversation is deleted. For the Goal page the model also reads the goals finished before the current one (`remote.learning.pastGoals`): the page asks once it follows the backend and again whenever the current goal changes, since a finished goal becomes history the moment the next one starts. A Host without the method, a refusal, or a failed read lists none and says nothing.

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


- **Consumer-visible gap** — a goal the learner finished is listed on the Goal page by its name, when it was completed, and how far it got, and nothing more: its path, its knowledge, and its conversations open nowhere, and it is not switched back to.
- **Consumer-visible gap** — the recent-learning region lists the last eight learning conversations the snapshot carries and shows a title, a status, and a time only; conversations are not searched.
- **Consumer-visible gap** — the conversation of the step in hand, in progress or being verified, cannot be deleted: the recent-learning list does not carry that step, and the backend refuses it (`learning/conversation-in-hand`).
- **Consumer-visible gap** — a learning conversation takes text only. Attachments, which the product brief leaves for later, have no way in: no add button, and no picked, dropped, or pasted file.
- **Consumer-visible gap** — code written on a code card and not handed in is kept by the browser in clear text, for the origin the product is served from: it goes when it is handed in, when its conversation is deleted, or when the learning records are cleared or replaced, and otherwise stays, with nothing capping how many drafts are kept.
- **Consumer-visible gap** — a card reads its content from the call's arguments on the page, and its earlier answers from the backend. A backup restores the cards of started steps with the answers they took, so a restored conversation shows those as answered; a card of a goal dialogue, or one whose step never started, has no record to hang on and comes back unanswered, and an answer to it is refused.
- **Consumer-visible gap** — a turn that ended well leaves no row above its content, so the page offers no way to open that turn's process.
- **Consumer-visible gap** — a one-line text loses only the marks `present.ts` knows; a construct it does not, such as a table, stays as written in a one-line field.
- **Consumer-visible gap** — a Chinese title can still break inside a word. Titles ask for phrase breaks (`word-break: auto-phrase`), which Chromium honors for Japanese alone; for Chinese it changes nothing, and neither CSS nor `Intl.Segmenter` gives word boundaries that hold (`读取` and `汇总` come back as single characters).
- **Consumer-visible gap** — inline code beside a full-width mark is tightened on the learning surfaces alone. A reply in the conversation is laid out by the chat, which marks none of its code.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This package exists only in nstepAgent, the learning product this fork of the Web GUI builds; its composition is `packages/bundle/nstep-app/cordis.patch.yml`. A control of the coding product is removed by registering `Nothing` below it — by id for a list entry, by priority for a single seat — never by editing the package that owns the control. Where the learning product keeps something of a control, its own component takes the seat the same way: `LearningTurnProcess` under the row above a finished turn.

A change is walked through in a real browser before it is called done: start the product in a throwaway home against a scripted local model, follow one learner from the first goal to a finished branch, and keep the console clean at 1440, 768, and 375.

`src/client/locales/license-documents.ts` is generated: `scripts/gen-license-documents.ts` renders it from the root `LICENSE` and `THIRD_PARTY_NOTICES.md`, and its spec fails when the module is not what the generator writes. After changing either document, run the generator (`--check` only compares); neither document is edited by hand for the page's sake, and the page shows both verbatim.

</details>
