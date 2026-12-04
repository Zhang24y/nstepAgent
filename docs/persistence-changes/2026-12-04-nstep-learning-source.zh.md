---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-04-nstep-learning-source

[English](2026-12-04-nstep-learning-source.md) | 中文

## 概述

新增 `nstep-learning` 消息来源：学习服务注入学习对话的指令。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

已有的 Session 记录不变：没有任何已存的变体移动，旧日志的读取方式和之前完全一样。新变体只由 nstepAgent 的学习对话写入，这类对话保存在该产品自己的数据目录里，并且只被本仓库的构建读取，其中已声明该变体。没有学习包的构建不会打开这样的日志。

<a id="verification"></a>
## 验证

vitest run packages/learning/learning packages/client/ui-learning：6 个文件、45 个测试通过。在真实浏览器里的脚本化端到端走查（目标对话、第一步、验证、换一步、缺口、支线、回主线、备份导出）通过，console 干净。

<a id="dev-note"></a>
## 开发备注

无。
