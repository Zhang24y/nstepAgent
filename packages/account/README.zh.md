---
description: "DeepSeek 账号能力族的包映射：为每个 DeepSeek API 请求在账号登录与 API 密钥之间选择的请求鉴权。"
kind: "package-group"
---

# account/：DeepSeek 账号

[English](README.md) | 中文

## 概述

`account/` 组提供 DeepSeek 请求认证。`ctx.deepseekAuth` 按计费方式排列 API 密钥与账号登录，把每种凭据绑定到其所属部署，并释放第一个持有凭据的种类的请求头；Host 消费方自身从不读取 token。挂载的账号登录服务提供账号凭据、用于 HTTP 401 的失效操作以及退出登录时中止的信号；没有该服务时，每个请求都由 API 密钥服务。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

一个包提供 DeepSeek 请求鉴权；它的 README 覆盖日常使用，全部约定以子系统参考为准。它是测试夹具：核心包的测试所用的模型适配器 `llm-deepseek` 经其 API 密钥路由 `llm-deepseek-api-key` 声明它，出厂 profile 一个都不挂载。

| 包 | 角色 | ctx 键 |
|---|---|---|
| [`deepseek-auth/`](deepseek-auth/README.zh.md) | 面向所有 DeepSeek API 消费方的请求鉴权：按计费方式排定 API 密钥与账号登录的顺序，把每一种绑定到其部署，并释放请求头 | `ctx.deepseekAuth` |

-----

<a id="related-documentation"></a>
## 相关文档

先从子系统参考了解凭据存储，再看本家族遵循的能力 seam 模型。

- [凭据子系统参考](../../docs/subsystems/credentials.zh.md)——密钥引用的存放位置与读取方式。
- [能力 seam](../../docs/capability-seams.zh.md)——本家族遵循的 Service Definition / Service Provider / Consumer 拆分。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
