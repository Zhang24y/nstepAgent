# nstepAgent

English | [中文](README.zh.md)

nstepAgent is a personal learning agent. The learner only says what they want to learn; the agent decides the most important next step each time and works through it with the learner.

It is built on the source of DeepSeek Harness, an everything-is-a-plugin agent architecture powered by [Cordis](https://github.com/cordiverse/cordis), and ships as the harness's `nstep` profile. The same product runs as a desktop client and in the browser.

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
