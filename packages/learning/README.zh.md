---
description: "learning 包组：nstepAgent（这个 fork 的 DeepSeek Harness 做成的学习产品）的学习智能体；供学习产品的使用者与维护者选择、组合或排查。"
kind: "package-group"
---

# learning/：学习智能体

[English](README.md) | 中文

## 概述

挂上这个组里的包，就得到一次只给一位学习者一个下一步的学习智能体。学习者在简短的对话里说出目标，确认智能体对目标的理解，然后一步接一步地学，每一步的完成标准都要有学习者自己的证据。代价是每轮对话一次模型调用，外加每次定下一步一次有上限的调用；代码片段的运行不经过 harness 的沙箱。本页是组的一览；每个包的契约由各自的包 README 负责。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

<a id="packages"></a>
## 包

| 包 | 职责 |
|---|---|
| [`learning`](learning/README.zh.md) | 智能体的记录、它的对话和定下一步，经 `learning` 服务和 Remote 命名空间提供 |
| [`ui-learning`](../client/ui-learning/README.zh.md) | 今天页、目标页、学习状态栏、最近学习和学习数据设置页 |

<a id="related-documentation"></a>
## 相关文档

- [Learning 子系统](../../docs/subsystems/learning.zh.md) — `learning` 服务、定下一步，以及记录和对话各在哪里。
- [Web 应用 bundle](../bundle/web-app/README.zh.md) — 学习产品挂载的组合，在它的 `nstep.patch.yml` 里。

<a id="dev-note"></a>
## 开发备注

无。
