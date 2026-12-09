---
description: "skill（技能）组地图：由提供方收集、经一个注册表解析的可复用 agent（智能体）指令，供浏览本组的用户与维护者阅读。"
kind: "package-group"
---

# skill/ — skill 能力家族

[English](README.md) | 中文

## 概述

skill 家族让 agent 和用户仅在需要时发现并加载可复用的任务指令。使用 `skill/` 合并目录并为每个名称提供一组指令：注册表合并每个已挂载提供方报告的内容，并按名称解析出胜出的 skill。它自身不含 skill 内容，也不带面向模型的工具；组合按需在旁边挂载提供方与消费方。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`skill/`](skill/README.zh.md) | 合并任意提供方的 skill 目录、并按名称解析出胜出 skill 的注册表 | `ctx.skills` |

-----

<a id="related-documentation"></a>
## 相关文档

先从子系统参考了解共享词汇，再阅读包页面了解注册表约定。

- [skill 子系统参考](../../docs/subsystems/skills.zh.md)——提供方约定、skill 标识，以及 `ctx.skills` 的查询 API。
- [skill 调用策略 参考](skill/README.zh.md)——模型与用户调用控制。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
