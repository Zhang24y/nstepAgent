---
description: "给学习智能体的浏览器工具，在学习者的 ego lite 浏览器里执行：通向这个浏览器的网关，和用它的工具。"
kind: "package-group"
---

# packages/browser-use

[English](README.md) | 中文

## 概要

这一组给学习智能体配上浏览器工具：在学习者的 ego lite 浏览器（应用旁边那个基于 Chromium 的智能体浏览器）里打开、阅读、点击、填写、截图。每个动作都是在那个浏览器里跑的一段脚本；DSH 不保存页面的任何东西。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 角色 | ctx key |
|---|---|---|
| [`ego-lite`](ego-lite/README.zh.md) | 找到 `ego-browser` 命令，在 ego lite 里跑一段脚本，读回它的报告 | — |
| [`browser-use-ego-lite`](browser-use-ego-lite/README.zh.md) | 智能体的浏览器工具，每一个都是经网关跑的一段脚本 | `ctx.tools` |

<a id="related-documentation"></a>
## 相关文档

- [浏览器操作](../../docs/subsystems/browser-use.zh.md)——工具、它们所在的任务空间，学习者打开的链接去哪里。
- [学习智能体](../learning/README.zh.md)——挂上这些浏览器工具的预设。

<a id="dev-note"></a>
## 开发备注

无。
