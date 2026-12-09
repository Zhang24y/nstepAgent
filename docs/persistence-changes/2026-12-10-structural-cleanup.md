---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-10-structural-cleanup

English | [中文](2026-12-10-structural-cleanup.zh.md)

## Summary

Removes the Session events that the upstream features this repository no longer ships used to write, and the message sources those features wrote. Twenty-seven event roots are gone (`action-cards/decision`, `deliverables/presented`, `feedback/message-delete`, `feedback/message-put`, `feedback/record`, `goal/change`, `hook/invoked`, `hook/result`, `plan/mode`, `schedule/change`, `session-log-deepseek/delivery-accepted`, `session/title-llm-request`, `subagent/catalog`, `subagent/descriptor`, `subagent/model-selection-policy`, `team/member`, `team/message/delivered`, `team/message/queued`, `team/mode`, `team/task`, `todo/write`, `tool-workflow/agent-end`, `tool-workflow/agent-start`, `tool-workflow/run-end`, `tool-workflow/run-start`, `web/deepseek-search-llm-request`, `workspace/changes`), and the `source` unions of `user/message`, `developer/message` and the items spliced by `agent/inbox/spliced` lost the variants those features produced.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-10-structural-cleanup
baseline: false
changes:
  - root: "event:action-cards/decision"
    previous: "2026-11-17-action-card-decision-event"
    after: null
    decision: same-version
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-04-nstep-learning-source"
    after: "7be4aaf2efd8072702d5d69fddbc5cd39e30bc3f24de3d58d6784dc78767ad08"
    decision: same-version
  - root: "event:deliverables/presented"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-04-nstep-learning-source"
    after: "816065c2cd0f8a8c201a1efda2909473f48ca1e355877321bf41b5e8b42a8984"
    decision: same-version
  - root: "event:feedback/message-delete"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:feedback/message-put"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:feedback/record"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:goal/change"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:hook/invoked"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:hook/result"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:plan/mode"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:schedule/change"
    previous: "2026-09-18-schedule-optional-title"
    after: null
    decision: same-version
  - root: "event:session-log-deepseek/delivery-accepted"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-04-nstep-learning-source"
    after: null
    decision: same-version
  - root: "event:subagent/catalog"
    previous: "2026-11-02-subagent-catalog-names"
    after: null
    decision: same-version
  - root: "event:subagent/descriptor"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:subagent/model-selection-policy"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:team/member"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:team/message/delivered"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:team/message/queued"
    previous: "2026-09-16-session-format-v4"
    after: null
    decision: same-version
  - root: "event:team/mode"
    previous: "2026-10-19-session-team-mode"
    after: null
    decision: same-version
  - root: "event:team/task"
    previous: "2026-11-02-team-task-owner-names"
    after: null
    decision: same-version
  - root: "event:todo/write"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:tool-workflow/agent-end"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:tool-workflow/agent-start"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:tool-workflow/run-end"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:tool-workflow/run-start"
    previous: "2026-09-11-initial"
    after: null
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-04-nstep-learning-source"
    after: "eba03a791cad0029c348fd80af411f4ee78722b5e93d53682377931dc48f13ed"
    decision: same-version
  - root: "event:web/deepseek-search-llm-request"
    previous: "2026-10-13-deepseek-search-thinking"
    after: null
    decision: same-version
  - root: "event:workspace/changes"
    previous: "2026-09-14-workspace-changes-event"
    after: null
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

No writer produces the removed events or sources any more: every package that wrote them is deleted, and the learning product never wrote them. Both reader directions are safe under one header version. A log written by an earlier build of this repository that carries one of the retired events still opens: each retired type stays in the known-vocabulary set that the persistence read path checks (`RETIRED_SESSION_EVENT_TYPES` in `scripts/gen-persistence-catalog.ts`), and the session is reconstructed without that feature's state because nothing projects the event. A message whose recorded `source` names a removed variant is read as recorded; the source is data about origin, not a discriminator a reader branches on for behavior. An older reader of a log written by this build meets no type it does not know.

<a id="verification"></a>
## Verification

vitest run packages/session packages/core/session: 119 files, 3158 tests passed; the frozen migration fixtures under packages/session/** carry the retired events and are read, migrated and refused exactly as before.

<a id="dev-note"></a>
## Dev Note

None.
