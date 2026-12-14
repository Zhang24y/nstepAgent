# nstepAgent

English | [中文](README.zh.md)

**Say what you want to learn; it works out which step matters most right now, then works through that step with you.** A personal learning agent that does one thing, learning: it sets the goal, chooses the next step, teaches and keeps track of progress, all in one desktop app.

![Setting a goal: a few turns of conversation establish the learner's base, available time and intended outcome, while the status column writes out its understanding of the goal](docs/nstep/assets/readme-goal.png)

<a id="why"></a>

## The tiring part of learning is usually not the learning

Deciding what to learn first and how much is enough takes more out of you than sitting down to study. A syllabus or a folder of saved articles gives you the whole road, not the step to take today. nstepAgent hands that judgment to an agent; you only act.

- **Set the goal.** A few turns of conversation establish your base, the time you can give each week and the outcome you want. The status column writes out its understanding of the goal as you go: keep talking if it is wrong, press "Yes, start learning" when it is right.
- **Only the next step, each time.** The same step comes in three sizes, Small, Standard and Large, each with an estimated time and difficulty and a note on why one of them is recommended. Pick one and begin.
- **Learn with it.** Every two or three sentences of explanation arrive as a card: choices you click, fill-in questions judged on the spot, and code you write on the page, run with one click and read the output of right there.
- **Progress counted by evidence.** Each step has completion standards, and it counts as done only when every one of them has evidence behind it. The path so far and the knowledge gained follow the evidence, not self-assessment.

<a id="screenshots"></a>

## Screenshots

The screens below come from one run with a real model, in Chinese; the learner wanted to learn to "summarize daily store sales tables with Python and produce a weekly report".

| Three sizes of the next step | Cards in the teaching conversation |
| --- | --- |
| ![Today page: the Small, Standard and Large versions of the same step, each with its estimated time and difficulty](docs/nstep/assets/readme-next-step.png) | ![Teaching conversation: quick replies and an explanation card; the status column lists this step's completion standards and the evidence so far](docs/nstep/assets/readme-teaching.png) |
| **Code runs on the page** | **A step completed** |
| ![Code card: complete the code on the page, press Run, read the output](docs/nstep/assets/readme-code-card.png) | !["Complete this step" appears at the end of the conversation; the status column lists the steps completed and the knowledge gained](docs/nstep/assets/readme-step-done.png) |
| **Goal page** | |
| ![Goal page: the goal, the starting point, the path so far and the knowledge gained](docs/nstep/assets/readme-goal-page.png) | |

<a id="download"></a>

## Download and install

1. Download `nstepagent-<version>-mac-arm64-unsigned.dmg` from [Releases](https://github.com/Zhang24y/nstepAgent/releases), open it and drag `nstepAgent.app` into Applications.
2. The first launch is blocked by the system, because the package is neither signed nor notarized. Go to System Settings → Privacy & Security and press "Open anyway".
3. Once it is open, go to Settings → Models first and enter the endpoint and key of the model you want to use. The default model route is a gateway on the developer's machine and does not exist on other machines.

Requires macOS 13 or later on Apple Silicon. Learning data stays on the machine, under `~/.nstep-agent`. There is no Windows build yet.

<a id="quick-start"></a>

## First three minutes

1. Go back to Today and write one sentence on what you want to learn; the more specific, the better, for example "In three months I have to give a 20-minute technical talk in English to an overseas team".
2. Answer its few questions and read its understanding of the goal in the status column; when it is right, press "Yes, start learning".
3. Pick one of the three sizes and press "Start with this one".
4. Follow the cards in the conversation. When every completion standard has evidence, "Complete this step" appears at the end of the conversation; press it and it decides the next step.

<a id="how-it-works"></a>

## How it does it

- Deciding the next step is a call of its own: the model submits Small, Standard and Large versions of the same step with the reason for its recommendation, and the page draws them as three cards.
- A teaching turn does one thing and ends with one of five cards: explanation, choice, fill-in, quick replies or code. Judging answers and running code happen on the page, without the model.
- "Complete this step" is a button that belongs to the page, and the agent cannot press it. It cannot report "mastered" either; what counts as learned follows the evidence only.

<a id="who-its-for"></a>

## Who it is for

- You have something you want to learn and have not started, and you would rather not spend days studying syllabuses first.
- You have about half an hour a day and need something you can start now and finish in one sitting.
- What you learn can move forward through conversation, such as programming, languages or concepts. Where someone has to watch your movement and correct it, it cannot give that feedback; it can only help plan the practice and explain the key points.

<a id="status"></a>

## Current status

Pre-release (`0.1.0-alpha.1`) and changing quickly.

- Mac only; there is no auto-update, so a new version means downloading the package again.
- With a real model, the complete flow has been verified for only some learning goals, such as Python reports, reading sheet music, IELTS speaking and drawing from scratch. Screen readers have not been tested.

<a id="run"></a>

## Run

<a id="run-from-source"></a>

### Run from source

Install Node.js 24 and pnpm, then run from a repository checkout:

```sh
pnpm install
pnpm run build
pnpm run nstep
```

`pnpm run build` prepares the repository artifacts. `pnpm run nstep` starts the learning product at `http://127.0.0.1:3090` and keeps its data under `~/.nstep-agent`, apart from the directories of any other harness installation. The default model route is the local model gateway (Magpie): it asks for no key and has to be running for a conversation to succeed. Other models are added on the Models settings page.

The desktop client starts from the same checkout with `pnpm run dev:desktop`. Review the [safety notice](SAFETY.md) before running the project.

## Where things live

[docs/nstep/README.md](docs/nstep/README.md) lists what the learning product owns, how to run it, and where its implementation log, design standard and walkthrough tooling are. To work on the harness itself, start with the [development guide](docs/development.md) and the [architecture documentation](docs/architecture.md); for agents, follow [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

nstepAgent is built on a snapshot of the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) source (its `master` archive of 2026-12-04, version `0.2.3-alpha.3`), which is MIT licensed. The upstream `LICENSE`, `THIRD_PARTY_NOTICES.md` and copyright notices are kept as they are, and nstepAgent's own code is released under MIT as well. nstepAgent is an independent project and is not affiliated with DeepSeek. To list the changes made since the snapshot, compare against the first commit: `git diff --stat $(git rev-list --max-parents=0 HEAD)`.
