---
description: "Browser tools for the learning agent, run in the learner's ego lite browser: the gateway to that browser and the tools that use it."
kind: "package-group"
---

# packages/browser-use

English | [中文](README.zh.md)

## Summary

This group gives a learning agent browser tools: it opens, reads, clicks, fills, and takes screenshots in the learner's ego lite browser, the Chromium-based agent browser beside the application. Each action is one script run in that browser; DSH keeps nothing of a page.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`ego-lite`](ego-lite/README.md) | Finds the `ego-browser` command, runs one script in ego lite, and reads back its report | — |
| [`browser-use-ego-lite`](browser-use-ego-lite/README.md) | The agent's browser tools, each one script run through the gateway | `ctx.tools` |

<a id="related-documentation"></a>
## Related documentation

- [Browser use](../../docs/subsystems/browser-use.md) — the tools, the task space they work in, and where a link the learner opens goes.
- [The learning agent](../learning/README.md) — the presets that mount the browser tools.

<a id="dev-note"></a>
## Dev Note

None.
