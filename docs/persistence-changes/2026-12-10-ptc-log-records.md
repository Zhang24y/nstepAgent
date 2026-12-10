---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-10-ptc-log-records

English | [中文](2026-12-10-ptc-log-records.zh.md)

## Summary

Removes what Programmatic Tool Calling (PTC) wrote into Session logs. Two event roots are gone (`tool/ptc-dispatch`, `tool/ptc-dispatch-start`: the log-only pair written for each tool call made from inside a `run_code` program), and the `source` unions of `user/message`, `developer/message` and the items spliced into `agent/inbox/spliced` lose their `ptc-mode` variant. No profile of this repository mounted the PTC tool registry, so no log of the learning product contains any of them.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-10-ptc-log-records
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-10-structural-cleanup"
    after: "47fbdb6574a0aff7c6f11e232a579accac33e8218508f653f1e49d6f77649694"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-10-structural-cleanup"
    after: "4d966004b788412bfaca1cb4ba3b5dd6da9933cc134baa4d44eb19b4aff23c7a"
    decision: same-version
  - root: "event:tool/ptc-dispatch"
    previous: "2026-10-05-ptc-operation-metadata"
    after: null
    decision: same-version
  - root: "event:tool/ptc-dispatch-start"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-10-structural-cleanup"
    after: "071f27d80a9033811ed685aeea85520580fe2271fbd9b679baf6b67369c5eee7"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Both reader directions are safe under one header version. A log written by an earlier build of this repository that carries one of the two events still opens: each type stays in the known-vocabulary set that the persistence read path checks (`RETIRED_SESSION_EVENT_TYPES` in `scripts/gen-persistence-catalog.ts`), and the session is reconstructed without that state because nothing projects the events. A stored message whose `source` is `ptc-mode` is read as recorded: readers branch on the kinds they handle, such as `user` and `model`, and no reader validates the variant list at run time. An older reader of a log written by this build meets no type or variant it does not know.

<a id="verification"></a>
## Verification

vitest run packages/session packages/core/session: 118 files, 3136 tests passed; the frozen migration fixtures and the catalog and JSONL tests under packages/session carry `ptc-mode` sources and the two events, and are read, migrated and refused exactly as before.

<a id="dev-note"></a>
## Dev Note

None.
