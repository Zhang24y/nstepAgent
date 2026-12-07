---
description: "nstepAgent 学习界面：这个 fork 的 Web 界面做成学习产品后的今天页、目标页、学习状态栏、最近学习和学习数据设置页；给学习体验的使用者和维护者看。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-learning

[English](README.md) | 中文

## 概述

学习产品一次只有一个目标，任一时刻只给学习者一件事做。学习者在对话以外看到的都归这个包：**今天**页、**目标**页、**学习状态**栏、**最近学习**区、品牌行和**学习数据**设置页；对话里每一轮收尾的那张卡片也归它。一个 `LearningModel` 跟随后台的 `learning/follow` 流并承载全部写入；每处注册拿到的是 `useLearning` 钩子和一组普通回调，每张卡片拿到的是 `useCards` 钩子。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Web profile 里和 `learning`、`ui-layout`、`ui-sidebar`、`ui-workspace`、`ui-conversation`、`ui-settings` 一起挂载；组合是 `nstep` profile 自己的那一层，写在 `packages/bundle/nstep-app/cordis.patch.yml`。客户端必须挂上 `learning` Remote 命名空间，这件事由 `packages/api/remotes/src/client/index.ts` 完成。

| 注册 | 插槽 | 显示什么 |
|---|---|---|
| `TodayPage` | `main` 的 `today` 键 | 目标当前的状态，以及学习者做决定的卡片。 |
| `GoalPage` | `main` 的 `goal` 键 | 目标、出发点、走过的路、知识点和变更历史。 |
| `TodayIcon`、`GoalIcon` | `sidebar.panellist` | 两个页面的导航行。 |
| `RecentLearning` | `sidebar.workspaces`，优先级 −10 | 学习对话，最新的在前；它遮住会话浏览器。 |
| `LearningRightbar` | `rightbar` | 学习状态栏。 |
| `StatusColumnToggle` | `conversation.session.header.corner` | 窗口放不下状态栏时，把它开在对话上面。 |
| `LearningBrandMark`、`LearningBrandName` | `sidebar.brand.mark`、`sidebar.brand.name` | 产品的标记和名字。 |
| `DataSettings` | `settings.section` 的 `learning-data` | 导出、恢复、清除学习记录。 |
| `SettingsNoticeLink` | `settings.notice` | 不画任何东西；把设置外壳的打开动作交给模型。 |
| `ModelPicker` | `settings.models.footer` 的 `learning-model` | 学习用的模型，从实时模型目录里选。 |
| `InstructionCaption` | `conversation.chat.user.before` | 在气泡上方说明这一条是产品自己发的：开始、继续或验证一步的那条请求。 |
| `LearningPlaceholder` | `conversation.input.placeholder` | 在当前这段对话里该写什么：目标对话、进行中的一步、验证，或已经结束的一步。 |
| `LearningCardView` | `tool.call.toolview` 的 `show_card` | 学习对话每一轮收尾的那张卡片：带快捷回应的讲解、在页面上作答的题，或只有快捷回应的提问。 |
| `Nothing` | `conversation.input.permission`、`conversation.input.model`；`conversation.composer.dock` 的 `activity`、`usage`；`conversation.input.overlay` 的 `command-popup`、`slash-menu`；`settings.general.group.display.item` 的 `permission`、`transcript-view`、`performance-usage`；`settings.general.group.updates.item` 的 `current-version`；优先级都是 −10 | 不画任何东西。每一处都顶替编码产品的一个控件。 |

`main` 的两处注册一旦存在，这个包就选中今天面板，产品因此打开在今天页。组合替它关掉了界面自带的会话控制：`ui-workspace` 配 `sessionControls: false`，启动时不恢复对话，也不注册会话和工作区的快捷键；`ui-sidebar` 配 `newSession: false`，不提供新会话。

### 今天页

页面按 `LearningSnapshot.state` 渲染目标的状态：没有目标（一个提问框，用来开始目标对话）、正在弄清、正在定下一步、等待开始、进行中、暂停、已完成。状态卡片的上方是每一张等学习者决定的卡片——前置缺口和建议暂停。等待确认的目标理解或调整会取代状态卡。每段对话都从这一页开始：开始一步或开始目标对话时先调用后台，再原地切到返回的对话。

### 学习状态栏

窗口宽度不小于 1024px（`DOCK_MIN_VIEWPORT`）、能在 400px 的中栏旁放下 300px、并且有目标可显示时，状态栏停靠在右侧；它在渲染这次呈现的同一次提交里把呈现报告给 `ctx.layout`。界面本身从 768px 起就允许停靠，但那么窄的对话每写两个字就换行，所以不到 1024px 时改由对话表头的角落控件把状态栏开在对话上面。在对话旁边，它带这一步的控制（完成、回主线）和决定卡片；在目标页旁边，有决定在等时它提示回到今天。

### 学习对话留下什么

学习对话留下编辑器和发送按钮，只收文字。权限预设和按对话选模型的控件是编码产品的，因为模型只在「模型」页设一次，所以 `Nothing` 以优先级 −10 顶替这两个位置；输入框的指令菜单和按键触发的菜单里是文件、压缩、权限预设和按对话选模型，同样让位。输入框下方的速度和缓存读数也让位：第三项读数由组合把 `ui-conversation` 配成 `contextMeter: false` 关掉，添加按钮和一切收文件的入口由 `attachments: false` 关掉，`ui-attachment` 整行不挂载。设置里留下语言、外观、回车行为、快捷键、模型和学习数据；工具调用展示、默认权限、用量明细和已安装版本这几行同样让位。占位文案的 chain 注册按当前对话的种类说该写什么。

### 对话里的卡片

学习对话的每一轮以智能体通过 `show_card` 出的一张卡片收尾。插件用 `ctx.chatTurnTools` 把这个工具的卡片留在本轮，它就站在回复行旁边，不进折叠的过程区。卡片的内容读自这次调用的参数。`explain` 把标题和正文（Markdown）显示出来；`replies` 是可以点的回应；`choice` 每个选项一个控件；`fill` 接受学习者写下的话。题目和作答后那句讲解和正文一样按 Markdown 排：模型会把代码写进这两处。点快捷回应时，经这段对话自己的 `send` 发出去，和学习者打字发出来的一样。作答走 `remote.learning.answerCard`：后台判定并返回留下的答案，卡片随之显示判定结果、选中的那一项、正确的那一项，以及卡片自己的讲解。

一段对话里只有最新显示出来的那张卡片能操作，而且只在对话空闲时。发出过快捷回应的卡片就关上了。快捷回应或答案没有提交上去时，卡片自己说明，然后重新可以操作。工具拒绝的调用只留一行说明，而且只在这之后没有别的卡片显示出来时才留：智能体在同一轮里改正了卡片，被拒绝的那一次在页面上就不留痕迹。快捷回应长过一行时换成两行。`code` 是一个编辑框加「运行」：学习者写代码、想跑几次就跑几次，运行输出显示在卡片下面；`remote.learning.runCode` 运行它，不经过模型。屏幕上的代码和最后一次运行的一致时，「交给智能体」才可以点，点下去调 `remote.learning.submitCode`。学习者写的内容由这段对话的 `CardBoard` 留着，卡片离开屏幕再回来还在。

### 文字颜色

插件给 `<body>` 打上 `data-nstep`，`product.css` 在它上面把主题的第三档文字色解析成第二档。第三档在页面底色上只有 3.7:1，第二档有 5.8:1，所以对话记录的时间戳、折叠的过程行和设置里的提示在产品里都不低于 4.5:1；插件自己的样式直接写第二档或第一档。

### 学习用的模型

「模型」页的最后一行选学习用的模型：定下一步和每段新的学习对话都用它。`remote.session.modelCatalog()` 列出至少提供一个模型的提供商，选择经 `remote.learning.selectModel` 保存。写了凭据的提供商在密钥存好之前不提供任何模型，没写凭据的（比如本机的网关）一声明就提供它的模型，所以适配器、模型、设置或凭据每有更新，这一行就重读目录；没有提供商列出当前模型时，它连同提供商一起写出模型名。已经打开的对话沿用开始时的模型。

### 失败

请求失败时，学习视图里发布一条提示；发出请求的页面连同后台的返回和清除它的控件一起显示。流断开期间，页面显示原因和重试，不显示过期的状态。重试会重新启动流；流已经彻底失败时，模型重新跟随学习状态。插件运行期间，模型一直跟随学习状态。

-----

<a id="understand-the-implementation"></a>
## 理解实现

`LearningModel` 是这个包的对象层：不含 React，实现 `HostObservable<LearningView>`，在 `remoteAccess.whenAccess('learning/follow', …)` 之下用 `RemoteSnapshotStream` 跟随流，并在同一份发布的视图里记录进行中的请求数。视图在内容变化之前保持同一个引用。`learningFace` 只在一处列出全部回调；组件只通过渲染器绑定的 `useLearning` 选择钩子拿到模型，从不接触 `ctx`。模型还为每段出过卡片的对话保留一个 `CardBoard`：哪张卡片能操作、每张卡片发出的回应、接下的答案。它读一次后台保存的答案（`remote.learning.cardAnswers`）；板子打开之后给出的答案才是显示的那个。`cardFace` 把一段对话的板子作为 `useCards` 选择钩子绑到它的每张卡片上。

<a id="model-experience"></a>
## 模型体验

### 请求上下文与条件

#### 模型看到什么

这个包不提供任何内容。它不发起模型请求，也不注册提示词段落、工具或指令；它加的输入框占位文案只留在屏幕上，不会进入草稿。面向模型的规则都在 `@deepseek-ai/dsh-learning` 里。

#### Token 影响

无；这个包不往任何请求里加 token。

#### KV Cache 影响

无；这个包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


- **使用者可见的缺口** — 只有当前目标有页面。学习者完成的目标在下一个目标开始时转为历史，界面上不再找得到。
- **使用者可见的缺口** — 最近学习区列出快照带的最近八段学习对话，只有标题和状态；对话不能搜索。
- **使用者可见的缺口** — 已经打开的学习对话沿用开始时的模型，直到服务重启它；之后选的模型用于下一次定下一步和新的对话。
- **使用者可见的缺口** — 学习对话只收文字。产品需求把附件留到以后，所以现在没有入口：没有添加按钮，选入、拖入、粘贴的文件也都不收。
- **使用者可见的缺口** — 代码格的编辑框是普通的文本框，没有语法高亮。在里面写的内容不落盘：重新打开后，卡片显示的是交上去的代码，或者一开始的样子。
- **使用者可见的缺口** — 卡片在页面上读自己的内容，读的是这次调用的参数；早先的答案读的是后台。后台不再保存某段对话的卡片时（比如恢复备份或清除数据之后），这些卡片显示为未作答，从它们作答也会被拒绝。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

这个包只存在于 nstepAgent，也就是这个 fork 的 Web 界面做成的学习产品；它的组合写在 `packages/bundle/nstep-app/cordis.patch.yml`。去掉编码产品的一个控件，做法是在它下面注册 `Nothing`——list 条目按 id，single 位置按优先级——不去改拥有那个控件的包。

一处改动先在真实浏览器里走一遍再算完成：用一次性的数据目录对着脚本化的本地模型启动产品，跟着一位学习者从定目标走到支线结束，并在 1440、768、375 三个宽度下保持 console 干净。

</details>
