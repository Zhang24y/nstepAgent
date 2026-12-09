---
description: "web GUI 浏览器侧的包映射：外壳启动、浏览器与宿主通信、共享客户端服务、本地化、开发重载与 UI 功能插件。"
kind: "package-group"
---

# client/ — Web GUI 浏览器侧

[English](README.md) | 中文

## 概述

`client/` 组提供 dsh web GUI 的浏览器体验，包括对话、导航、设置、批准、文件访问及其他交互功能。添加浏览器中可见的行为时，请选择本系列中的包；服务端页面交付与宿主集成则使用 [`host/`](../host/README.zh.md)。本系列同时涵盖共享浏览器基础与专门的 UI 功能，各子包 README 拥有其配置与行为说明。编写规则见 [AGENTS.md](AGENTS.md)，下方相关文档解释跨包组合方式。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

内核包负责启动与服务于页面，UI 功能包负责呈现页面。各包的 README 拥有自己的约定与配置。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`web/`](web/README.zh.md) | 启动浏览器外壳 | — |
| [`modules/`](modules/README.zh.md) | 加载浏览器端的 client 模块 | `ctx.clientModules` / `ctx.modules` |
| [`config/`](config/README.zh.md) | 浏览器同步插件配置的类型 | — |
| [`connection/`](connection/README.zh.md) | 维护浏览器与宿主之间的 RPC 通信和事件投递 | `ctx.connection` |
| [`file-upload/`](file-upload/README.zh.md) | 在页面线程之外发送原始 Blob 与字节流请求体 | `ctx.fileUpload` |
| [`shortcuts/`](shortcuts/README.zh.md) | 注册应用级键盘命令 | `ctx.shortcuts` |
| [`ui-shortcuts/`](ui-shortcuts/README.zh.md) | 展示键盘快捷键参考 | — |
| [`store/`](store/README.zh.md) | 提供不依赖 React 的可观察对象与快照存储原语 | — |
| [`hmr/`](hmr/README.zh.md) | 在开发期间刷新 client 插件 | — |
| [`locale/`](locale/README.zh.md) | 提供本地化偏好与消息词典 | `ctx.locale` |
| [`test-runtime/`](../test-support/client-runtime/README.zh.md) | client 功能包共享的仓库测试支持 | — |
| [`ui-renderer/`](ui-renderer/README.zh.md) | 把 slot 数据绑定到 React 并挂载组装后的应用 | `ctx.uiRenderer` |
| [`ui-slots/`](ui-slots/README.zh.md) | 定义带类型的扩展 slot 与可复用组件工厂 | — |
| [`script-realm/`](script-realm/README.zh.md) | 注册具名的脚本环境提供方，并创建调用方自有的 Realm 实例 | `ctx.scriptRealms` |
| [`ui-session/`](ui-session/README.zh.md) | 把 Session Controller 的状态适配为标准的 slot 源与 hook | — |
| [`ui-session-status/`](ui-session-status/README.zh.md) | 在宿主内存中保留阅读提醒，并把运行状态、生效中的待处理交互与共享提醒合成到 `useSessionStatus` 背后的 Session 状态表 | `ctx.sessionStatus` / `ctx.uiSession.sessionStatus` |
| [`ui-theme/`](ui-theme/README.zh.md) | 应用选中的配色主题 | — |
| [`ui-primitives/`](ui-primitives/README.zh.md) | 提供共享的 React 控件、图标与内容渲染器 | — |
| [`ui-layout/`](ui-layout/README.zh.md) | 安排应用的主要区域 | — |
| [`ui-responsive/`](ui-responsive/README.zh.md) | 通过 `useMediaQuery` 与 `useMobile` 把页面的媒体查询结果与设备类别作为标准 props 提供给每个 slot 组件 | — |
| [`ui-dockkit/`](ui-dockkit/README.zh.md) | 提供停靠布局操作与 React 组件 | — |
| [`ui-sidebar/`](ui-sidebar/README.zh.md) | 展示工作区与会话导航 | — |
| [`ui-sidebar-right/`](ui-sidebar-right/README.zh.md) | 拥有右侧 Sidebar 及其 tab 类型 | `ctx.sidebarRight`、`ctx.sidebarRightTabs` |
| [`resources/`](resources/README.zh.md) | 统一资源模型：`useResource` 会话级标准 hook 背后的协议提供方 | `ctx.resources` |
| [`ui-workspace/`](ui-workspace/README.zh.md) | 提供工作区选择与创建界面 | — |
| [`ui-conversation/`](ui-conversation/README.zh.md) | 展示当前对话及其输入界面 | — |
| [`ui-chat/`](ui-chat/README.zh.md) | 投影并渲染 Chat 对话目标 | — |
| [`ui-approval/`](ui-approval/README.zh.md) | 展示审批请求并返回用户决定 | — |
| [`ui-tool/`](ui-tool/README.zh.md) | 组合工具调用树与按工具分键的视图 | — |
| [`ui-learning/`](ui-learning/README.zh.md) | 展示学习界面：Today、目标页、学习状态栏、最近学习与学习数据 | — |
| [`ui-context-menu/`](ui-context-menu/README.zh.md) | 无需引入 React 组件即可为右键菜单添加操作 | `ctx.contextMenus` |
| [`ui-file-actions/`](ui-file-actions/README.zh.md) | 下载并保存原始文件而不改变其编码 | — |
| [`ui-file-drag/`](ui-file-drag/README.zh.md) | 承载应用级文件传输，并提供本地化的拖放失败提示 | — |
| [`ui-input-trigger/`](ui-input-trigger/README.zh.md) | 协调行内的命令与引用建议 | — |
| [`ui-secret-mask/`](ui-secret-mask/README.zh.md) | 遮蔽已发送用户文本中识别出的凭据 | — |
| [`ui-settings/`](ui-settings/README.zh.md) | 承载设置界面及其扩展区域 | — |
| [`ui-settings-general/`](ui-settings-general/README.zh.md) | 提供通用设置区 | — |
| [`ui-settings-models/`](ui-settings-models/README.zh.md) | 提供模型提供方配置 | — |
| [`ui-directory-picker-browse/`](ui-directory-picker-browse/README.zh.md) | 工作区目录流程的应用内目录浏览界面 | — |
| [`ui-directory-picker-native/`](ui-directory-picker-native/README.zh.md) | 驱动本地桌面或宿主 OS 选择器的原生目录选择界面 | — |

-----

<a id="related-documentation"></a>
## 相关文档

先从子系统参考与两份拥有跨包组合决策的 Agent Note 读起，再看服务于本页的宿主半侧。

- [客户端模块子系统](../../docs/subsystems/client-modules.zh.md)——web 插件表：`dsh.client` 声明、启动图协议与 bundle 路由。
- [slot 系统标准](../../.agents/notes/implemented/architecture/2026-07-22-slot-type-chain-implementation.zh.md)——权威 slot 模型：注册、props 份额与存储。
- [web 客户端架构 reference](../../docs/subsystems/web-client.zh.md)——加载链、对象层与客户端服务。
- [宿主组地图](../host/README.zh.md)——服务于本浏览器半侧的宿主半侧。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
