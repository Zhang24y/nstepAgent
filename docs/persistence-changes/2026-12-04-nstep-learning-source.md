---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-04-nstep-learning-source

English | [中文](2026-12-04-nstep-learning-source.zh.md)

## Summary

Adds the `nstep-learning` message source: instructions the learning service injects into a learning conversation.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-04-nstep-learning-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-24-todo-reminder-source"
    after: "624f2913d14bdaa6c86cc5d44754248204889cc8f1d17192865fd88cee2d631e"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "d3b9889492795630026a738e100303ad48bdc03c9a1ebc7e24754f8d536dab45"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-todo-reminder-source"
    after: "cc1a8d1389e7143dcb201bec4d2acb6ab83b7b6b9be7e8604186e28b289ba272"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "2dd6967ee7899e7eadc0c222c99f223faf202bca8c8973e14ccd072a53da3bcf"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing Session records are unchanged: no stored variant moves, and a reader of an old log reads it exactly as before. The new variant is written only by a learning conversation of nstepAgent, which lives in that product's own data directory and is read only by this repository's build, where the variant is declared. A build without the learning package never opens such a log.

<a id="verification"></a>
## Verification

vitest run packages/learning/learning packages/client/ui-learning: 6 files, 45 tests passed. The scripted end-to-end walkthrough in a real browser (goal dialogue, first step, verification, adjust, gap, branch, return to the mainline, backup export) passed with a clean console.

<a id="dev-note"></a>
## Dev Note

None.
