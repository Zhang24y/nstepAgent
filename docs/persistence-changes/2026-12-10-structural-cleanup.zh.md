---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-10-structural-cleanup

[English](2026-12-10-structural-cleanup.md) | 中文

## 概述

删掉本仓库不再随附的上游功能过去会写的 Session 事件，以及这些功能写过的消息来源。二十七个事件根没了（`action-cards/decision`、`deliverables/presented`、`feedback/message-delete`、`feedback/message-put`、`feedback/record`、`goal/change`、`hook/invoked`、`hook/result`、`plan/mode`、`schedule/change`、`session-log-deepseek/delivery-accepted`、`session/title-llm-request`、`subagent/catalog`、`subagent/descriptor`、`subagent/model-selection-policy`、`team/member`、`team/message/delivered`、`team/message/queued`、`team/mode`、`team/task`、`todo/write`、`tool-workflow/agent-end`、`tool-workflow/agent-start`、`tool-workflow/run-end`、`tool-workflow/run-start`、`web/deepseek-search-llm-request`、`workspace/changes`）；`user/message`、`developer/message` 以及 `agent/inbox/spliced` 拼入的条目的 `source` 联合类型，去掉了这些功能产生过的变体。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

已经没有任何写入方产生这些事件和来源：写它们的包全部删除，学习产品从来没有写过。两个读取方向在同一个头部版本下都安全。本仓库较早的构建写下的日志里如果带着这些已退役的事件之一，仍然能打开：每个退役的类型都留在持久化读取路径核对的已知词汇表里（`scripts/gen-persistence-catalog.ts` 的 `RETIRED_SESSION_EVENT_TYPES`），因为没有投影再去处理它，会话重建时只是不带那个功能的状态。消息里记录的 `source` 如果是已去掉的变体，照记录读取；来源是关于来历的数据，不是读取方据以改变行为的判别字段。较老的读取方读这个构建写下的日志，不会遇到它不认识的类型。

<a id="verification"></a>
## 验证

vitest run packages/session packages/core/session：119 个文件、3158 个测试通过；packages/session/** 下冻结的迁移夹具带着这些已退役的事件，读取、迁移和拒绝的行为和以前完全一样。

<a id="dev-note"></a>
## 开发备注

无。
