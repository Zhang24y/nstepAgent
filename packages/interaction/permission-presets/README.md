---
description: "User-facing permission presets for users and maintainers choosing, configuring, or debugging the Permissions selector that bundles sandbox mode with an approval policy."
kind: "package-reference"
---

# @deepseek-ai/dsh-permission-presets

English | [中文](README.zh.md)

## Summary

Offer named permission modes that set sandbox and approval together while each enforcement service keeps its own value. Configured presets supply the selectable entries and future-session defaults. Clients read selectable entries from a process catalog and the current choice from the Session projection. Unmatched knob combinations appear as `custom`, which users can leave but cannot select. This package owns selection and defaults; the sandbox and approval services own execution.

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

Choose this service when a deployment wants to offer users one Permissions selector instead of separate sandbox and approval controls. It bundles the knobs; execution and approval keep their own values, so removing the package later leaves the last selection in effect.

### Configuring presets

The plugin config defines the preset table and the default for fresh sessions. Each preset name bundles one sandbox mode with one approval policy; `name` and `description` are optional client presentation. The reserved name `custom` cannot appear in this table.

```yaml
- name: '@deepseek-ai/dsh-permission-presets'
  config:
    presets:
      workspace-write:
        sandbox: workspace-write
        approval: ask
      danger-full-access:
        sandbox: danger-full-access
        approval: never
    defaultPreset: workspace-write
```

| Field | Default | Meaning |
|---|---|---|
| `presets` | `workspace-write`, `danger-full-access` | Table of preset name → sandbox/approval bundle |
| `defaultPreset` | inferred | Preset pinned into fresh sessions; required when composition defaults match no preset |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-permission-presets) is the exhaustive source for every accepted field and its JSDoc. `custom` is reserved for the derived not-a-preset state. Mounting requires a confining bash executor (one that reports a `sandboxMode`), the approval service, and the Agent registry.

### Switching presets

Every preset switch changes only the knobs whose effective value differs, and selecting the preset already in effect changes nothing. The current value resolves as the still-matching last recorded selection, else the first matching configured entry, else `custom`. Users switch through the `/permission` command: a bare invocation reports the current preset and every available entry, and a preset argument switches to it.

### What users see

Clients render selectable entries from the process catalog: configured presets in table order. They join that snapshot with the Session's current value; an unmatched `custom` value may label the current control but never appears as a selectable catalog row. Configured presets keep Host-supplied presentation. Callers can switch away from `custom` but cannot select or persist a named custom preset through this service.

### Session defaults

The `permission` settings namespace holds `defaultPreset` for future sessions and accepts configured presets only. Agent creation reads it, applies it to the Session's sandbox mode and approval policy, and records the applied preset as a `permission/preset` selection. Later settings changes never alter an existing session. A resumed seed, including an explicitly empty one marked by `session/end-seed`, preserves its effective permission and receives only missing durable facts rather than the latest user default. A recorded preset name that matches no table entry stays as recorded and resolves by its knob values: to the first configured preset with the same sandbox mode and approval policy, else `custom`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The observable behavior is covered in [Use this package](#use-this-package); this section explains the write path, the process catalog, the projection-backed current value, and the optional command.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `PermissionPresetService`: configured table, write path, settings namespace, session pinning, children |
| [`src/types.ts`](src/types.ts) | Process catalog and `permissions` current-selection types |

### Write path

`set()` resolves the preset. Transitions append `permission/preset` only when the effective preset changes, then write each changed knob through its canonical setter — `setSandboxMode` from `dsh-sandbox-policy` and `setApprovalPolicy` from `dsh-user-approval`. The selection event therefore preserves user intent when two presets share a bundle. A net-zero selection appends nothing.

### Read side and `custom`

`current(session)` reads the required `permissions` projection, whose unit folds the three whole-value knob events over the composition defaults (`ctx.shell.sandboxMode` and the approval config). The host state also retains whether `session/end-seed` has occurred, so session pinning distinguishes an explicitly empty restored seed from a genuinely fresh session without rescanning the log. A still-matching last selection wins shared-bundle ties; otherwise the first configured match wins; otherwise the derived `CUSTOM_PRESET` is returned. A recorded selection naming no table entry keeps its recorded knob events and resolves the same way from its knob values. The service acquires its state reader during activation.

`optionOf(name)` returns a configured entry or the display-only `custom` entry. It throws only when the name matches neither.

### Session pinning and blank reuse

Mounting pins the Sessions of every live and future Agent: a genuinely fresh session gains the configured default preset and both knob facts, while seeded or partially initialized sessions keep their effective knob values and gain only missing durable facts. The projection-owned seed marker makes this decision from the same incremental state as the knob values. The service installs its `agent/created` listener before starting projection registration, so creation during activation fails instead of skipping pinning. `prepend: true` places pinning before ordinary creation observers, which may read the recorded permission facts. A later listener using `prepend` can run earlier and must not assume pinning has finished. While its reader is not ready, Agent creation rolls back; callers must await plugin activation before creating or restoring Agents. Creating a Session without an Agent does not initialize permissions. Pinning leaves a stored selection that names no table entry as recorded; its knob values decide the current preset.

### Catalog, projection, and optional command

The service requires `ctx.sessionProjections` and awaits registration of `permissions`; its client view contains only `currentValue`. Its process-level `catalog()` Remote returns one complete selectable snapshot: the configured presets in table order and the default for new sessions. The `/permission` command registers only when a `ctx.commands` registry is composed. Calls that derive the current preset or pin an initial selection use the retained projection handle.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the preset vocabulary to the enforcement knobs and the design rationale.

- [Permission presets subsystem reference](../../../docs/subsystems/permission-presets.md) — the preset table, process catalog, current selection, and `ctx.permissionPresets` Cordis API.
- [historical Sandbox switching design Agent Note](../../../.agents/notes/archived/feature/2026-07-06-sandbox.md) — how sandbox mode and approval policy compose and switch.
- [Approval subsystem reference](../../../docs/subsystems/approval.md) — the approval policy knob this service bundles.
- [Interaction group map](../README.md) — adjacent command, approval, and question packages.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-user-approval` and `dsh-tool-bash`, which render the approval-policy prompt, switch notice, and sandboxed tool outcomes selected by this service's knob events; `permission/preset` itself is log-only.

#### KV Cache effect

No direct invalidation; the named consumer owns any request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define what the preset service does not offer. They are current package constraints, not a permission-system comparison.

- **Only two mechanism knobs are bundled** — presets select sandbox mode and approval policy; an agent/profile choice is not part of `PresetSpec`.
- **`custom` is derived-only** — callers can switch away from an unmatched knob combination but cannot target or persist a named custom preset through this service.
- **The configured preset table is fixed for the plugin lifetime** — nothing changes the process catalog without reloading this service.
- **Configured defaults must name a configured preset** — removing a referenced preset requires changing `defaultPreset` in the same Config edit.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
