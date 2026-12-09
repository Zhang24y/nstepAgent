---
description: "The profile plugin bundles this repository ships: the shared core, the browser application, and the nstepAgent layer that the nstep profile stacks, for readers navigating the group."
kind: "package-group"
---

# bundle/ — profile plugin bundles

English | [中文](README.zh.md)

## Summary

This group holds the three patch layers the `nstep` profile is made of. Each package declares `dsh.bundle.patch`; the launcher stacks those patch documents in the order the profile lists them and applies the profile's own patch over the result. `base` mounts the shared core, `web-app` the browser application, and `nstep-app` the learning product on top of both.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

Each package is one layer of the `nstep` profile:

| Package | Role |
|---|---|
| [`base`](base/README.md) | The shared core: model access, durable sessions and storage, the tool registry, and the sandbox and permission policy |
| [`web-app`](web-app/README.md) | The browser application over the core: the web server, the browser transport, and the page's plugin roster |
| [`nstep-app`](nstep-app/README.md) | nstepAgent, the learning product: its agent, pages, model routes, and conversation presets |

Bundles named in a profile's bundle list resolve from the dsh installation first, then from the profile's own `node_modules`.

<a id="related-documentation"></a>
## Related documentation

- [dsh app](../../apps/cli/README.md) — the `dsh` command that starts a profile.
- [app-boot](../boot/app-boot/README.md) — how profiles are resolved, layered, and customized.
- [Profile plugin bundles note](../../.agents/notes/implemented/architecture/2026-08-05-profile-plugin-bundles.md) — the profile and bundle composition design.
- [Generated composition graph](../../apps/cli/composition.md) — the graph of the bundles' patch files, generated from source.

<a id="dev-note"></a>
## Dev Note

None.
