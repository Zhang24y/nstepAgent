---
description: "共享的 dsh 核心：模型访问、持久会话与存储、工具注册表，以及每个基于 dsh-base 的 profile 都运行在其上的 workspace 安全默认值，供用户组合或定制 profile。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-base

[English](README.md) | 中文

## 概述

本仓库随附的每个 profile 都运行在 `dsh-base` 上：`nstep` profile 把它列在第一位。这个组合包挂载 agent 对话所依赖的核心服务，并带上 workspace 安全默认值：文件写入限制在 workspace 内，敏感操作先征询。它不挂载任何应用：启动时不创建 agent，也不注册工具。需要其他默认值时，应修改自己的 profile patch 或添加后续组合包；本包不是供导入的库。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

你会自动获得核心：`nstep` profile 包含它。无需任何额外配置。

### 最小自定义 profile

profile 是一个目录，其 `package.json` 在 `dsh.profile.bundles` 里把本组合包列在首位：

```json
{
  "name": "my-profile",
  "private": true,
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base"]
    }
  }
}
```

只列出本组合包的 profile 只挂载核心服务：没有东西响应请求，不注册工具，启动时也不创建 agent。把 profile 需要的层加进它的组合包列表；组合包先从 dsh 安装目录解析，再从该 profile 自己的 `node_modules` 解析。`nstep` profile 会在首次使用时为你创建。profile 约定见 [app-boot 的 profile 章节](../../boot/app-boot/README.zh.md#profiles)。

### 你得到什么

模型访问与 agent 运行时。`llm` 是模型适配器注册表，`llm-retry` 是它周围的重试策略。`llm-pi-ai` 以休眠方式挂载：在某个设置分区提供提供商配置之前它不提供任何路线，该分区清空后路线也随之撤销。`agent-default-model` 在新 agent 的会话未指定模型时给它默认的提供商和模型；保存过的模型选择会替换组合里的值。`agent` 和 `agent-loop` 运行对话，`system-prompt` 以空的人设前缀拼装提示词，`agent-preset-registry` 保存叠在其上的组合包所声明的预设。

持久会话与存储。`session-persistence-jsonl` 把每段对话的事件日志写在 `$DSH_HOME/sessions` 下，`attachment-local` 在旁边保存图片字节，`session-checkpoint-policy` 在每次模型请求之前、在工具可能造成外部影响之前把工作持久化。`storage` 连同 `storage-json` 和 `storage-domain` 给插件一个经过校验的键值存储，位于 `$DSH_HOME/storages`。`session-projection` 和 `session-projection-cache` 提供页面列表使用的读模型；`session-query-sqlite` 在搜索关闭的状态下挂载，精确读取和标题可用，不打开任何 SQLite 文件。

workspace 安全。`working-directory` 记录每段对话的 workspace 根目录。`sandbox-policy` 对每次受限调用应用同一份文件效果策略：即 `DSH_PERMISSION_MODE` 指定的模式，默认是 `workspace-write`。`permission-presets` 提供可切换的具名模式，每种模式同时设定沙箱和审批策略；`user-approval` 再把每个敏感操作作为一次性决定交给用户。`fs-sandbox` 是唯一的文件系统提供方，所以每个文件效果都经过围栏。`subprocess` 启动本地子进程，`bash-sandbox` 或 `pwsh-sandbox` 按宿主平台执行 shell 命令。

工具流水线。`tools` 和 `tool-registry-native` 是每个工具行都要注册进去的注册表和执行器；这里没有工具行。一次调用周围挂着 `token-meter`、工具调用的 `timeout-policy`、`spill-local` 连同 `spill-policy`（超过内联 token 预算的结果写入文件，模型收到它的头、尾和路径）、`repeat-tool-reminder`，以及 `compaction-image-offload`（某条路线以超出图片预算为由拒绝请求时，它把最旧的图片替换成文字）。

Remote 调用与配置。`typert`、`typert-loader` 和 `typert-gateway` 承载 Remote 调用，`api-remote-access` 决定哪些非所有者 peer 可以调用哪些方法。`credentials-local` 解析凭据引用，依次查受管的 `$DSH_HOME/.credentials.yaml`、继承的环境、项目 `.env` 和用户 `.env`；`authorization` 负责需要人参与的凭据流程。`config-editor`、`settings` 和 `hmr` 只在 profile 启动器提供 profile 上下文时启用：前两者持久化实时配置，`hmr` 重载它。

### 各平台的 shell 工具

在 macOS 和 Linux 上挂载 `bash-sandbox` 执行器；在 Windows 上改为挂载 `pwsh-sandbox` 执行器，所以每台机器恰好有一个 shell 执行器可用。预设挂载的 shell 工具带着同样的两个平台表达式，所以一台宿主只有一套 shell 栈。各平台的约束相同：在 Windows 上，`dsh-sandbox-local` 通过 `dsh-sandbox-windows-acl` 的 Windows ACL 受限令牌运行器执行受限命令。

### 更改默认值

要改变基于本核心构建的 profile 提供的内容——另一个默认模型、更严格的权限模式、另一个 spill 上限——请编辑 profile 的 `cordis.patch.yml` 或添加后面的组合包。每个 patch 条目会替换目标的整个配置，因此请重述每个想保留的设置。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本组合包是一份静态 patch 文档：一个应用到空 profile 根之上的 `insert` 列表。它不挂载任何服务、不发出任何事件、也不持有任何可变状态；每条插入行所属的包负责该行的行为与不变式。

### 组合机制

patch 会替换目标行的整个 `config`，而不是合并进它。后续组合包层与用户的 profile `cordis.patch.yml` 按 id 覆盖行，每行最后一次写入生效。这里的每一行都是开的：加载时才判定的行（`hmr`、`config-editor`、`settings` 和两个 shell 执行器）带一个写明条件的 `!!js` 表达式。完整行集合及其设计依据以行内注释写在 [`cordis.patch.yml`](cordis.patch.yml) 里；[生成的组合图](../../../apps/cli/composition.md)负责渲染它。

### 平台门控

patch 在自身的行上按平台门控两个 shell 执行器：`bash-sandbox` 携带 `disabled: !!js process.platform === 'win32'`，孪生行 `pwsh-sandbox` 以取反的表达式仅在 win32 挂载。`fs-sandbox` 是这里唯一的文件系统提供方，围栏 `ctx.fs` 的写入；`dsh-fs-local` 注册同一个服务，所以同时挂载两者的组合会在第二次注册时失败。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | 组合包的实体：核心行，附以行内注释说明各行依据 |
| [`src/index.ts`](src/index.ts) | 包入口；不携带任何运行时 API |
| [`tests/base.spec.ts`](tests/base.spec.ts) | manifest（元数据清单）声明、全新安装会挂载的行、平台门控 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当你想深入了解 profile 或基于本核心构建的各层时，阅读以下页面。

- [app-boot 的 profile 章节](../../boot/app-boot/README.zh.md#profiles)——profile 如何解析、分层与定制。
- [组合包索引](../README.zh.md)——基于本核心构建的各层。
- [浏览器应用组合包](../web-app/README.zh.md)——在核心之上组合出的浏览器应用。
- [生成组合图](../../../apps/cli/composition.md)——由源码生成的各组合包 patch 文件的图。
- [Profile 组合包设计笔记](../../../.agents/notes/implemented/architecture/2026-08-05-profile-plugin-bundles.zh.md)——profile 与组合包的组合设计。

-----

<a id="model-experience"></a>
## 模型体验

通过每条插入行所属的包间接产生影响，由各包负责其行的模型可见行为。

#### KV Cache 影响

组合包本身不添加任何请求前缀；每条插入行所属的包负责各自的缓存影响。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制告诉你核心何时需要额外注意、覆盖应放在哪里。它们是当前包约束，不是通用对比或任务积压。

- **覆盖会替换整个设置块**——patch 条目会替换目标的整个配置，因此你的覆盖必须重述每个想保留的设置；不会自动合并。
- **按表层的设置属于该表层的组合包**——不同应用表层之间取值不同的默认值，放在对应表层的组合包里，而不是共享核心。
- **Windows 的临时目录授权是按会话的私有子目录**——`workspace-write` 把写入限制在工作区与会话自己的 temp 子目录（`<temp>\dsh-<hash>`，受限子进程的 TMP/TEMP 被改写）；`read-only` 不授予任何临时目录写入权限。见 `@deepseek-ai/dsh-sandbox-windows-acl`。
- **沙箱化文件系统提供方与普通提供方不能同时挂载**——两者注册同一个 `ctx.fs`，Cordis 会拒绝第二次注册，那个插件因此激活失败；只挂载其中一个。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
