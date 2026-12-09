---
description: "由安装方持有的 dsh 组合包列表（随附 profile 模板、默认列表，以及为空的可选和按需列表），给启动器和仓库检查的维护者看。"
kind: "package-library"
---

# @deepseek-ai/dsh-official-bundles

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-official-bundles` 保存由安装决定的组合包名称：随附的 `nstep` profile 以哪些组合包启动、它的默认列表，以及为空的可选和按需列表。[`dsh-app-boot`](../../boot/app-boot/README.zh.md) 在加载缺失的随附 profile 时应用模板；CLI 和仓库检查读取这些列表。本包只含数据，因此修改列表不会改动 app-boot。请把它作为直接的库依赖使用，而不是通过 `cordis.yml` 使用。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

安装方的组合包选择发生变化时编辑本包；凡是代码必须与启动器就该选择保持一致的地方，都读取本包。

### Profile 模板

`PROFILE_TEMPLATES` 把随附 profile 的名称 `nstep` 映射到其有序的组合包层列表：`@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`，最后是 `@deepseek-ai/dsh-nstep-app`。App-boot 用模板初始化缺失的随附 profile，`dsh --profile <name> --from-default-profile nstep` 把它复制为自定义 profile。`DEFAULT_PROFILE_BUNDLES` 是没有模板的 profile 名称使用的默认组合包列表。

<a id="offer-lists"></a>
### 提供列表

`OPTIONAL_BUNDLES` 和 `ON_DEMAND_BUNDLES` 为空：安装没有随附可供开启或按请求安装的组合包。仓库检查把这两个列表与 profile 模板一起读取。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

仓库检查把 `src/bundles.ts` 中的列表当作 TypeScript 字面量读取而不执行，因此每个列表都保持为由包名组成的静态数组或对象字面量。[`tsdown.client.ts`](../../client/tsdown.client.ts) 中的 `INLINE_SAFE` 允许 Client bundle 内联整个包，因此每个导出都保持为没有需要共享的运行时身份的数据。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/bundles.ts`](src/bundles.ts) | Profile 模板，以及默认、可选和按需组合包列表 |
| [`src/index.ts`](src/index.ts) | 公开导出 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [dsh-app-boot](../../boot/app-boot/README.zh.md)——应用模板的 profile 加载。
- [dsh 应用](../../../apps/cli/README.zh.md)——用模板初始化 profile 的启动器。
- [Profile 组合包](../../bundle/README.zh.md)——`nstep` 模板点名的各组合包。

-----

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **列表编译进安装**——修改列表需要发布新的 dsh 版本；profile 无法扩展这些列表。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
