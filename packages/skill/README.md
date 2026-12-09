---
description: "The skill group map: reusable agent instructions collected from providers and resolved through one registry, for users and maintainers navigating the group."
kind: "package-group"
---

# skill/ — skill capability family

English | [中文](README.zh.md)

## Summary

The skill family lets agents and users discover and load reusable task instructions only when needed. Use `skill/` to combine catalogs and expose one instruction set per name: the registry merges what every mounted provider reports and resolves the winning skill for a name. It carries no skill content and no model-facing tool of its own; a composition mounts the providers and consumers it needs beside it.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`skill/`](skill/README.md) | Registry that merges skill catalogs from any provider and resolves the winning skill for a name | `ctx.skills` |

-----

<a id="related-documentation"></a>
## Related documentation

Start with the subsystem reference for the shared vocabulary, then read the package page for the registry contract.

- [Skill subsystem reference](../../docs/subsystems/skills.md) — the provider contract, skill identity, and the lookup API of `ctx.skills`.
- [Skill invocation policy reference](skill/README.md) — the model and user invocation controls.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
