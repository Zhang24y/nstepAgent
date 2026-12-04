---
description: "The nstepAgent profile bundle: the learning agent, its pages, two GLM model routes, and the conversation presets, layered over the Web application, with the coding product's rows a learner never sees switched off; for maintainers of the learning product."
kind: "package-bundle"
---

# `@deepseek-ai/dsh-nstep-app`

English | [中文](README.zh.md)

## Summary

Launch `dsh nstep` to run nstepAgent, the personal learning agent this repository builds. The bundle changes the browser application in three places: it mounts the learning service and its pages, adds two GLM model routes with GLM-5.3 through bigmodel.cn as the default, and switches off the rows of the coding-agent product that a learner never sees. The `web` profile keeps the coding product unchanged.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Run `node scripts/nstep.mjs` (or `pnpm run nstep`) from the repository root. It boots this profile with `DSH_HOME` set to `~/.nstep-agent`, `DSH_AGENTS_HOME` to `~/.nstep-agent/agents`, and port 3090, so a dsh in daily use, with its own home and port 3080, is never read or written. `dsh nstep` boots the same profile against the default dsh home. The first start creates the profile from the shipped template: `dsh-base`, then `dsh-web-app`, then this bundle.

The first visit shows that no model is configured. Enter a GLM key on the Models page of Settings: bigmodel.cn from inside mainland China, Z.ai elsewhere. Another provider, or an OpenAI-compatible gateway, is added on the same page, and its last row chooses the model that every next-step decision and every new conversation uses.

A patch replaces the whole `config` of the row it targets, so every entry of `cordis.patch.yml` restates each key its row owns.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`cordis.patch.yml` holds three kinds of entries. An `insert` mounts the learning service, its client plugin, and the two provider rows. Configuration entries set what the learning product needs: the default model, a persona without the harness identity, the learning workspace, the preset registry's default, and the composer, sidebar, and workspace controls. Last come the rows switched off with `disabled: true`, each a control or a service of the coding-agent product.

`presets/nstep.patch.yml` inserts the four presets `nstep-plain`, `nstep-goal`, `nstep-learn`, and `nstep-full`. The learning service mounts one of them on every agent it creates; `nstep-plain` is the registry default for a session that is not a learning conversation. The package's source entry carries no runtime interface.

### Source map

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | The learning rows, the configuration, and the rows switched off |
| [`presets/nstep.patch.yml`](presets/nstep.patch.yml) | The four conversation presets of the learning agent |
| [`src/index.ts`](src/index.ts) | Bundle package entry |
| [`tests/nstep-app.spec.ts`](tests/nstep-app.spec.ts) | Shipped files, inserted rows with their dependencies, presets, default model, and profile order |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Learning service](../../learning/learning/README.md) — the goals, steps, knowledge, and evidence, and the conversations that produce them.
- [Learning surfaces](../../client/ui-learning/README.md) — the Today page, the Goal page, the status column, and the controls they replace.
- [Web application bundle](../web-app/README.md) — the browser application this bundle layers on.

-----

<a id="model-experience"></a>
## Model Experience

### The learning product's model routes

#### What the model sees

The bundle adds no prompt text of its own. Every learning agent carries the complete persona the learning service gives it: the goal dialogue's prompt, the tutoring prompt with the step's learning context, or the next-step decision prompt. The presets decide which tools a conversation offers. The goal dialogue submits its understanding of the goal. Tutoring records evidence, reports a prerequisite gap, and proposes a change to the goal; a step that runs code also runs code snippets. The hidden decision conversation offers one tool, the submission of the next step.

#### Token effect

`nstep-plain` carries one sentence that points back to the Today page; every other preset adds tool schemas and no prompt text.

#### KV Cache effect

A persona stays fixed for the life of its conversation, so its prefix is reused; a new step opens a new conversation. Profile changes take effect on the next process.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Only the two GLM routes ship** — the default model name comes from the provider's built-in catalog; no test in this repository calls the live API.
- **The remote-connection settings page stays** — the Web application's page for reaching this installation from another device remains in Settings.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`node scripts/nstep.mjs --patch <overlay>` adds one patch layer after this bundle. An overlay that replaces the model routes with a scripted local model lets the whole learner path run in a browser without a provider key; the project keeps the scripts for that walkthrough beside this repository, under `tools/walkthrough`.

</details>
