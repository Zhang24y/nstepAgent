---
description: "The filesystem package group: the ctx.fs provider contract, patch parsing, the local and sandbox-enforcing backends, and the model-facing file and search tools."
kind: "package-group"
---

# packages/fs

English | [中文](README.zh.md)

## Summary

The `fs/` group gives agents access to files: the `ctx.fs` service contract in `fs/`, patch parsing in `fs-patch/`, the host-filesystem and sandbox-enforcing backends in `fs-local/` and `fs-sandbox/`, and the model-facing tools in `tool-fs/` (`read`, `read_image`, `write`, `edit`, `apply_patch`) and `tool-fs-search/` (`glob`, `grep`). A deployment mounts one backend and the tool packages the model should see; a listener on the `fs/write-intent` waterfall can guard mutations. File I/O takes no timeout by design: a deadline would kill work the OS still finishes, so cancellation is a best-effort signal at syscall boundaries.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

The packages below provide filesystem access and patch parsing; the subsystem reference owns the exhaustive contracts and the error taxonomy.

| Package | Role | ctx key |
|---|---|---|
| [`fs/`](fs/README.md) | `ctx.fs` service contract: execution-world paths, bounded text I/O, and atomic mutations with an optional version guard | `ctx.fs` |
| [`fs-patch/`](fs-patch/README.md) | Pure Codex-style patch parsing and hunk application | none |
| [`fs-local/`](fs-local/README.md) | Host-filesystem backend: reads, writes, edits, patches, deletes, and moves real files on the local machine | registers on `ctx.fs` |
| [`fs-sandbox/`](fs-sandbox/README.md) | Sandbox-enforcing backend: fences every mutation by the per-call sandbox mode while reads pass through | registers on `ctx.fs` |
| [`tool-fs/`](tool-fs/README.md) | Model-facing `read`, `read_image`, `write`, `edit`, and `apply_patch` tools plus their executor | registers on `ctx.tools` |
| [`tool-fs-search/`](tool-fs-search/README.md) | Model-facing `glob` and `grep` discovery tools backed by the packaged ripgrep binary | registers on `ctx.tools` |

A read-before-edit guard is a listener on the `fs/*` intent waterfalls, not a service the tools inject: with no listener the tools mutate unconditionally. The mode fence in `fs-sandbox` composes with such a guard. `tool-fs-search` deliberately does not extend the provider contract — search is a process-backed ripgrep workflow, so filesystem backends stay free of a universal search API.

-----

<a id="related-documentation"></a>
## Related documentation

Start with the subsystem reference for the shared vocabulary and error taxonomy, then the decisions that shaped the family.

- [Filesystem subsystem](../../docs/subsystems/filesystem.md) — targets, outcomes, guards, policy events, and the error taxonomy.
- [Cross-family fs sandbox reference](../sandbox/sandbox-policy/README.md) — the shared sandbox mode fence over the filesystem seam.
- [Portable execution world consumers decision](../../.agents/notes/implemented/architecture/2026-07-28-portable-execution-world-consumers.md) — why filesystem and subprocess providers share one execution world.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
