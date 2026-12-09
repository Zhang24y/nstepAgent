---
description: "本仓库随附的 profile 插件组合包：共享核心、浏览器应用，以及 nstep profile 叠在其上的 nstepAgent 层，供浏览本组的人看。"
kind: "package-group"
---

# bundle/：profile 插件组合包

[English](README.md) | 中文

## 概述

本组是 `nstep` profile 的三层 patch。每个包都声明 `dsh.bundle.patch`；启动器按 profile 列出的顺序叠放这些 patch 文档，再把 profile 自己的 patch 应用在结果之上。`base` 挂载共享核心，`web-app` 挂载浏览器应用，`nstep-app` 在两者之上挂载学习产品。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

<a id="packages"></a>
## 包

每个包都是 `nstep` profile 的一层：

| 包 | 职责 |
|---|---|
| [`base`](base/README.zh.md) | 共享核心：模型访问、持久会话与存储、工具注册表、沙箱与权限策略 |
| [`web-app`](web-app/README.zh.md) | 核心之上的浏览器应用：Web 服务器、浏览器传输层、页面的插件名单 |
| [`nstep-app`](nstep-app/README.zh.md) | 学习产品 nstepAgent：它的 agent（智能体）、页面、模型路线和对话预设 |

profile 的组合包列表中列出的组合包先从 dsh 安装目录解析，再从该 profile 自己的 `node_modules` 解析。

<a id="related-documentation"></a>
## 相关文档

- [dsh 应用](../../apps/cli/README.zh.md)——启动 profile 的 `dsh` 命令。
- [app-boot](../boot/app-boot/README.zh.md)——profile 如何解析、分层与定制。
- [Profile 插件组合包设计笔记](../../.agents/notes/implemented/architecture/2026-08-05-profile-plugin-bundles.zh.md)——profile 与组合包的组合设计。
- [生成组合图](../../apps/cli/composition.md)——由源码生成的各组合包 patch 文件的图。

<a id="dev-note"></a>
## 开发备注

无。
