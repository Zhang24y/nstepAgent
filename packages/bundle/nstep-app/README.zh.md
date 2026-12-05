---
description: "nstepAgent 的 profile 包：在浏览器应用之上挂上学习智能体、它的页面、作为默认路线的本机模型网关和它旁边的两条 GLM 直连路线、对话预设，并关掉学习者用不到的编码产品的行；给学习产品的维护者看。"
kind: "package-bundle"
---

# `@deepseek-ai/dsh-nstep-app`

[English](README.md) | 中文

## 概述

`dsh nstep` 启动的是本仓库做的个人学习智能体 nstepAgent。这个包在三处改动浏览器应用：挂上学习服务和它的页面；加模型路线，默认走本机的模型网关；关掉编码产品里学习者用不到的行。`web` profile 仍是原来的编码产品。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在仓库根目录运行 `node scripts/nstep.mjs`（或 `pnpm run nstep`）。它把 `DSH_HOME` 指到 `~/.nstep-agent`、`DSH_AGENTS_HOME` 指到 `~/.nstep-agent/agents`、端口定为 3090 来启动这个 profile，所以不会读写日常在用的 dsh 的数据目录，也不占它的 3080 端口。`dsh nstep` 用 dsh 默认的数据目录启动同一个 profile。第一次启动按随包的模板建立 profile：先 `dsh-base`，再 `dsh-web-app`，最后是这个包。

第一次打开就能用。默认模型「团队」来自本机的模型网关（喜鹊网关，Magpie）：喜鹊开着它就在，不需要密钥，所以设置的「模型」页不用填任何东西。那一页列出网关的另外两个模型和两条 GLM 直连路线；直连要 GLM 的密钥：中国大陆用 bigmodel.cn，别处用 Z.ai。别的提供商或 OpenAI 兼容的网关在同一页添加；这一页最下面一行选的模型，就是之后每次定下一步和每段新对话用的模型。

对话调用之前，没有东西去连网关。喜鹊没开的时候，对话里的第一条消息会以 `Connection error` 失败：打开喜鹊再发一次，或者选一个 GLM 直连模型。

补丁会整体替换目标行的 `config`，所以 `cordis.patch.yml` 的每个条目都把自己那一行拥有的每个键重写一遍。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`cordis.patch.yml` 有三类条目。`insert` 挂上学习服务、它的客户端插件和提供商行：不要密钥的网关路线，和各自写明一个凭据的两条 GLM 直连路线。配置条目写学习产品需要的东西：默认模型、不带 harness 身份的人设、学习用的工作目录、预设登记处的默认项，以及输入框、侧栏、工作区的几个开关。最后是用 `disabled: true` 关掉的行，每一行都是编码产品的一个控件或服务。

`presets/nstep.patch.yml` 插入四个预设：`nstep-plain`、`nstep-goal`、`nstep-learn`、`nstep-full`。学习服务给自己创建的每个智能体挂其中一个；不是学习对话的会话用登记处的默认项 `nstep-plain`。包的源码入口不带运行时接口。

### 源码结构

| 文件 | 内容 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | 学习用的行、配置，以及关掉的行 |
| [`presets/nstep.patch.yml`](presets/nstep.patch.yml) | 学习智能体的四个对话预设 |
| [`src/index.ts`](src/index.ts) | 包入口 |
| [`tests/nstep-app.spec.ts`](tests/nstep-app.spec.ts) | 随包的文件、插入的行及其依赖、预设、默认模型、profile 的顺序 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [学习服务](../../learning/learning/README.zh.md) — 目标、行动、知识点、证据，以及产生它们的那几段对话。
- [学习界面](../../client/ui-learning/README.zh.md) — 今天页、目标页、学习状态栏，以及它们顶替掉的控件。
- [浏览器应用包](../web-app/README.zh.md) — 这个包叠加在其上的浏览器应用。

-----

<a id="model-experience"></a>
## 模型体验

### 学习产品的模型路线

#### 模型看到什么

这个包自己不加任何提示词。每个学习智能体带的是学习服务给它的完整人设：目标对话的提示词、带这一步学习上下文的带学提示词，或定下一步的提示词。对话里有哪些工具由预设决定。目标对话提交它对目标的理解。带学时记证据、报告前置缺口、提议调整目标；要运行代码的一步还能运行代码片段。对学习者隐藏的定下一步对话只有一个工具：提交下一步。

#### Token 影响

`nstep-plain` 只有一句把用户引回今天页的话；其余预设加的是工具的 schema，不加提示词。

#### KV Cache 影响

人设在一段对话的生命期内不变，所以它的前缀可以复用；新的一步开一段新对话。profile 的改动在下一次启动时生效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **网关路线带一个固定的 `Authorization` 值** — pi-ai 的 OpenAI 兼容实现拒绝既没有密钥、也没有 `Authorization` 头的路线，而本机的网关不检查密钥。这个值顶替了密钥：换成一个检查密钥的网关，要把路线里的 `headers` 这一项删掉，改为写明一个凭据，再在「模型」页填上密钥。
- **默认路线不做探测** — 产品因为路线列出了这个模型就报告它就绪，所以网关没运行、或者密钥被提供商拒绝时，是对话在调用时才失败。仓库里的测试没有调用过线上模型；这条路线经过一次对着网关的脚本化浏览器实跑验证。
- **「远程连接」设置页留着** — 浏览器应用里从别的设备访问这一份安装的那一页还在设置里。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

`node scripts/nstep.mjs --patch <overlay>` 在这个包之后再叠加一层补丁。用一层把模型路线换成本地脚本化模型的补丁，就能在没有提供商密钥的情况下在浏览器里把学习者的整条路径走一遍；走查用的脚本放在本仓库旁边的 `tools/walkthrough`。

</details>
