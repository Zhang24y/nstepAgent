---
description: "Installation-owned lists of dsh bundles (the shipped profile template, the default list, and the empty optional and on-demand lists), for maintainers of the launcher and repository checks."
kind: "package-library"
---

# @deepseek-ai/dsh-official-bundles

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-official-bundles` holds the bundle package names the installation decides on: which bundles the shipped `nstep` profile starts with, its default list, and the empty optional and on-demand lists. [`dsh-app-boot`](../../boot/app-boot/README.md) applies the template when it loads a missing shipped profile; the CLI and repository checks read the lists. The package holds data only, so changing a list leaves app-boot untouched. Use it as a direct library dependency, not through `cordis.yml`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Edit this package when the installation's bundle selection changes; read it wherever code must agree with the launcher about that selection.

### Profile templates

`PROFILE_TEMPLATES` maps the shipped profile name, `nstep`, to its ordered bundle layer list: `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app`, then `@deepseek-ai/dsh-nstep-app`. App-boot initializes a missing shipped profile from its template, and `dsh --profile <name> --from-default-profile nstep` copies one into a custom profile. `DEFAULT_PROFILE_BUNDLES` is the default bundle list for a profile name with no shipped template.

<a id="offer-lists"></a>
### Offer lists

`OPTIONAL_BUNDLES` and `ON_DEMAND_BUNDLES` are empty: the installation ships no bundle to switch on or install on request. Repository checks read both lists together with the profile template.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Repository checks read the lists in `src/bundles.ts` as TypeScript literals without executing them, so each list stays a static array or object literal of package names. `INLINE_SAFE` in [`tsdown.client.ts`](../../client/tsdown.client.ts) lets Client bundles inline this whole package, so every export stays data with no runtime identity to share.

### Source map

| File | Role |
|---|---|
| [`src/bundles.ts`](src/bundles.ts) | The profile template and the default, optional, and on-demand bundle lists |
| [`src/index.ts`](src/index.ts) | Public exports |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [dsh-app-boot](../../boot/app-boot/README.md) — profile loading that applies the template.
- [dsh app](../../../apps/cli/README.md) — the launcher that initializes profiles from the template.
- [Profile bundles](../../bundle/README.md) — the bundles the `nstep` template names.

-----

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Lists are compiled into the installation** — changing a list requires a new dsh release; a profile cannot extend them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
