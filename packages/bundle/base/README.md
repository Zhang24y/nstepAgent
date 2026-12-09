---
description: "The shared dsh core: model access, durable sessions and storage, the tool registry, and the workspace safety defaults that every profile built on dsh-base runs on, for users composing or customizing a profile."
kind: "package-bundle"
---

# @deepseek-ai/dsh-base

English | [中文](README.zh.md)

## Summary

Every profile this repository ships runs on `dsh-base`: the `nstep` profile names it first. The bundle mounts the core services an agent conversation depends on, with workspace safety defaults: file writes stay inside the workspace and sensitive actions ask first. It mounts no application: no agent is created at startup and no tool is registered. When you need different defaults, change your profile patch or add a later bundle; this package is not a library you import.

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

You get the core automatically: the `nstep` profile includes it. No further configuration is needed.

### A minimal custom profile

A profile is a directory whose `package.json` names this bundle first in `dsh.profile.bundles`:

```json
{
  "name": "my-profile",
  "private": true,
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base"]
    }
  }
}
```

A profile that names only this bundle mounts the core services alone: nothing answers a request, no tool is registered, and no agent is created at startup. Add the layers the profile needs to its bundle list; bundles resolve from the dsh installation first, then from the profile's own `node_modules`. The `nstep` profile is created for you on first use. The profile contract is documented in the [app-boot profile section](../../boot/app-boot/README.md#profiles).

### What you get

Model access and the agent runtime. `llm` is the model adapter registry and `llm-retry` the retry policy around it. `llm-pi-ai` mounts dormant: it offers no route until a settings section supplies provider profiles, and drops the routes again when that section empties. `agent-default-model` gives a new agent its default provider and model when its session names none; a saved selection replaces the composed value. `agent` and `agent-loop` run conversations, `system-prompt` assembles the prompt from an empty persona prefix, and `agent-preset-registry` holds the presets the bundle layered over this one declares.

Durable sessions and storage. `session-persistence-jsonl` writes each conversation's event log under `$DSH_HOME/sessions`, `attachment-local` keeps image bytes beside it, and `session-checkpoint-policy` makes work durable before each model request and before a tool can cause external effects. `storage` with `storage-json` and `storage-domain` gives plugins a validated key-value store under `$DSH_HOME/storages`. `session-projection` and `session-projection-cache` serve the read models a page lists; `session-query-sqlite` mounts with search closed, so exact reads and titles work and no SQLite file is opened.

Workspace safety. `working-directory` tracks the workspace root of each conversation. `sandbox-policy` applies one file-effect policy to every confined call: the mode `DSH_PERMISSION_MODE` names, `workspace-write` by default. `permission-presets` offers the named modes a person can switch a conversation to, each setting the sandbox and the approval policy together; `user-approval` then puts each sensitive action to the person as a one-shot decision. `fs-sandbox` is the one filesystem provider, so every file effect passes the fence. `subprocess` starts local child processes, and `bash-sandbox` or `pwsh-sandbox` executes shell commands for the host's platform.

The tool pipeline. `tools` and `tool-registry-native` are the registry and the executor every tool row registers into; no tool row lives here. Around a call mount `token-meter`, the tool-call `timeout-policy`, `spill-local` with `spill-policy` (a result above the inline token budget is written to a file and the model receives its head, tail, and path), `repeat-tool-reminder`, and `compaction-image-offload`, which replaces the oldest images with text when a route rejects a request as over its image budget.

Remote calls and configuration. `typert`, `typert-loader`, and `typert-gateway` carry Remote calls, and `api-remote-access` decides which non-owner peers may call which method. `credentials-local` resolves credential references from the managed `$DSH_HOME/.credentials.yaml`, then the inherited environment, the project `.env`, and the user `.env`; `authorization` runs the credential flows that need a person. `config-editor`, `settings`, and `hmr` are enabled only when a profile launcher supplies the profile context: the first two persist live configuration and `hmr` reloads it.

### Shell tools per platform

On macOS and Linux the `bash-sandbox` executor mounts; on Windows the `pwsh-sandbox` executor mounts instead, so exactly one shell executor is available per machine. The shell tools a preset mounts carry the same two platform expressions, so one shell stack serves a host. Confinement is the same on every platform: on Windows, `dsh-sandbox-local` runs confined commands through the Windows ACL restricted-token runner of `dsh-sandbox-windows-acl`.

### Changing the defaults

To change what a profile built on this core provides — another default model, a stricter permission mode, a different spill limit — edit your profile's `cordis.patch.yml` or add a later bundle. Each patch entry replaces the target's whole configuration, so restate every setting you want to keep.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The bundle is a static patch document: one `insert` list applied over the empty profile root. It mounts no service, emits no events, and holds no mutable state; each inserted row's package owns that row's behavior and invariants.

### Composition mechanics

A patch replaces the targeted row's whole `config` rather than merging into it. Later bundle layers and the user's profile `cordis.patch.yml` override rows by id, with the last write winning per row. Every row here is on: the rows gated at load time (`hmr`, `config-editor`, `settings`, and the two shell executors) carry a `!!js` expression that names their condition. The full row set and its rationale are documented inline in [`cordis.patch.yml`](cordis.patch.yml); the [generated composition graph](../../../apps/cli/composition.md) renders it.

### Platform gating

The patch gates the two shell executors on its own rows: `bash-sandbox` carries `disabled: !!js process.platform === 'win32'`, and its twin `pwsh-sandbox` mounts on win32 only with the inverted expression. `fs-sandbox` is the only filesystem provider here and fences `ctx.fs` writes; `dsh-fs-local` registers the same service, so a composition that mounts both fails the second registration.

### Source map

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | The bundle substance: the core rows, with per-row rationale as inline comments |
| [`src/index.ts`](src/index.ts) | Package entry; carries no runtime API |
| [`tests/base.spec.ts`](tests/base.spec.ts) | Manifest declaration, the rows a fresh installation mounts, and the platform gates |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when you want to go deeper into profiles or the layers built on this core.

- [app-boot profile section](../../boot/app-boot/README.md#profiles) — how profiles are resolved, layered, and customized.
- [Bundle package map](../README.md) — the layers built on this core.
- [Web application bundle](../web-app/README.md) — the browser application that composes over the core.
- [Generated composition graph](../../../apps/cli/composition.md) — the graph of the bundles' patch files, generated from source.
- [Profile plugin bundles note](../../../.agents/notes/implemented/architecture/2026-08-05-profile-plugin-bundles.md) — the profile and bundle composition design.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through each inserted row's package, which owns that row's model-facing behavior.

#### KV Cache effect

The bundle itself adds no request prefix; each inserted row's package owns any cache effect.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits tell you when the core needs extra care or where an override must go. They are current package constraints, not a general comparison or a task backlog.

- **Overrides replace whole settings blocks** — a patch entry replaces the target's entire configuration, so your override must restate every setting you want to keep; nothing merges automatically.
- **Per-surface settings belong to the surface's bundle** — a default that differs between application surfaces lives in that surface's bundle, not in the shared core.
- **Windows temp grants are private per-session subdirectories** — `workspace-write` confines writes to the workspace plus the session's own temp subdirectory (`<temp>\dsh-<hash>`, TMP/TEMP rewritten for confined children); `read-only` grants nothing. See `@deepseek-ai/dsh-sandbox-windows-acl`.
- **The sandboxed and the plain filesystem provider cannot be mounted together** — both register `ctx.fs` and Cordis rejects the second registration, so that plugin fails to activate; mount one of them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
