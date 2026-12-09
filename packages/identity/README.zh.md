---
description: "identity 包组：由 DeepSeek 提供方请求携带的匿名关联 id，每个 harness home 一个。"
kind: "package-group"
---

# identity/ — 共享身份

[English](README.md) | 中文

## 概述

identity 组为每个 harness home 提供一个匿名 id，本仓库的 DeepSeek 模型路由把它附加到请求上，因此离开同一个 home 的每个请求都能被识别为来自同一套安装，而无需识别用户身份。无需配置任何东西：适配器首次发送请求时该 id 自动出现，并在文件被删除前保持稳定。本组只有一个包；本页列出本组的组成，包 README 负责细节。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

<a id="packages"></a>
## 包

| 包 | 职责 |
|---|---|
| [`anonymous-user-id`](anonymous-user-id/README.zh.md) | 让每个 harness home 拥有一个匿名 id，DeepSeek 模型路由把它附加到请求上，使来自同一安装的请求无需识别用户即可被辨认 |

该包是测试夹具：核心包的测试所用的 DeepSeek 模型适配器 `llm-deepseek` 发送该 id，出厂 profile 一个都不挂载它们。

<a id="related-documentation"></a>
## 相关文档

- [dsh-llm-deepseek](../llm/llm-deepseek/README.zh.md)——在请求中携带该 id 的 DeepSeek 提供方。
- [DeepSeek 请求认证子系统](../../docs/subsystems/account.zh.md)——携带该 id 的请求链路。

<a id="dev-note"></a>
## 开发备注

无。
