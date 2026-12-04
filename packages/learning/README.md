---
description: "The learning package group: the learning agent of nstepAgent, the product this fork of DeepSeek Harness builds; for users and maintainers choosing, composing, or debugging the learning product."
kind: "package-group"
---

# learning/ — the learning agent

English | [中文](README.zh.md)

## Summary

Mount the packages in this group to get a learning agent that gives one learner one next step at a time. The learner states a goal in a short dialogue, confirms the agent's understanding of it, and then works through one step after another, each with completion standards that need the learner's own evidence. The group costs one model call per conversation turn plus one bounded decision call per next step, and its code snippets run without the harness sandbox. This page maps the group; the package READMEs own the per-package contracts.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

| Package | Role |
|---|---|
| [`learning`](learning/README.md) | The agent's records, its conversations, and the next-step decision, behind the `learning` service and Remote namespace |
| [`ui-learning`](../client/ui-learning/README.md) | The Today page, the Goal page, the learning status column, recent learning, and the learning data settings page |

<a id="related-documentation"></a>
## Related documentation

- [Learning subsystem](../../docs/subsystems/learning.md) — the `learning` service, the decision, and where records and conversations live.
- [Web application bundle](../bundle/web-app/README.md) — the composition the learning product mounts, in its `nstep.patch.yml`.

<a id="dev-note"></a>
## Dev Note

None.
