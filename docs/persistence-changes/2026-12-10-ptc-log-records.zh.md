---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-10-ptc-log-records

[English](2026-12-10-ptc-log-records.md) | 中文

## 概述

删掉 PTC（Programmatic Tool Calling）写进 Session 日志的东西。两个事件根没了（`tool/ptc-dispatch`、`tool/ptc-dispatch-start`：`run_code` 程序里每调一次工具写下的那一对仅日志事件）；`user/message`、`developer/message` 以及 `agent/inbox/spliced` 拼入的条目的 `source` 联合类型，去掉了 `ptc-mode` 这个变体。本仓库没有一个 profile 挂过 PTC 的工具登记处，所以学习产品的日志里没有这些。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

两个读取方向在同一个头部版本下都安全。本仓库较早的构建写下的日志里如果带着这两个事件之一，仍然能打开：每个退役的类型都留在持久化读取路径核对的已知词汇表里（`scripts/gen-persistence-catalog.ts` 的 `RETIRED_SESSION_EVENT_TYPES`），因为没有投影再去处理它，会话重建时只是不带那部分状态。消息里记录的 `source` 是 `ptc-mode` 时照记录读取：读取方只按自己处理的种类分支（比如 `user`、`model`），没有谁在运行时校验变体清单。较老的读取方读这个构建写下的日志，不会遇到它不认识的类型或变体。

<a id="verification"></a>
## 验证

vitest run packages/session packages/core/session：118 个文件、3136 个测试通过；packages/session 下冻结的迁移夹具和目录、JSONL 的测试带着 `ptc-mode` 来源和这两个事件，读取、迁移和拒绝的行为和以前完全一样。

<a id="dev-note"></a>
## 开发备注

无。
