---
description: "nstepAgent 背后的学习智能体：把学习者的目标、步骤、支线、知识点和证据存在一个 SQLite 数据库里，给每段学习对话配上人设，并在一次对学习者隐藏的模型会话里定下一步；给学习产品的使用者和维护者看。"
kind: "package-reference"
---

# @deepseek-ai/dsh-learning

[English](README.md) | 中文

## 概述

挂上这个服务，就得到一次只给一位学习者一个下一步的学习智能体。它把目标、每一步、每条前置支线、知识点和证据保存在产品数据目录下的一个 SQLite 数据库里；把目标对话、一步的带学和验证当作普通对话来跑；每到一个该定下一步的时刻，就问一次对学习者隐藏的模型会话。代价是每轮对话一次模型调用，外加一次有上限的定下一步调用；代码片段只受工作目录和时限约束。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Web profile 里和 `agents`、`sessions`、`agentDefaultModel`、`agentPresets`、`llm` 一起挂载这个服务；随包发行的组合是 `nstep` profile 的那一层，写在 `packages/bundle/nstep-app/cordis.patch.yml`。

### 最小配置

```yaml
- id: learning
  name: '@deepseek-ai/dsh-learning'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `databasePath` | 产品数据目录下的 `data/learning/learning.sqlite` | 学习记录存放的位置。 |
| `workspaceDirectory` | 产品数据目录下的 `data/learning/workspace` | 每段学习对话的工作目录；代码片段在它下面的一个文件夹里运行。 |
| `reviewIntervalDays` | `7` | 一个已掌握的知识点多少天没有再评估，就该复习。 |
| `maxDecisionRetries` | `2` | 定下一步的模型最多可以有几次提交被拒，超过就算这次决定失败。 |
| `decisionTimeoutMs` | `180000` | 一次定下一步最长等多久。 |
| `codeTimeoutSeconds` | `30` | 模型没有指定时，一段代码片段的运行时限。 |
| `codeMaxTimeoutSeconds` | `120` | 模型最多能要求的运行时限。 |
| `codeMaxOutputChars` | `8000` | 一次运行返回的 stdout 和 stderr 各自最多多少个字符。 |

Loader 在构造服务之前按插件的 schema 填好这些默认值；直接构造的服务（比如这个包自己的测试）自己填同样的默认值。

浏览器经 `learning` Remote 命名空间使用这个服务，客户端一侧由 `packages/api/remotes/src/client/index.ts` 挂载。`selectModel` 设置学习用的模型；它只接受所选提供商目录里列出的模型。

### 几种对话

有三类会话归这个服务管，标题都由它自己写——用目标对话或那一步的名字——因此没有模型调用被花在起标题上：

- **目标对话**每轮最多问一个问题，最后给出一份对目标的理解，由学习者确认或纠正。
- **一步的带学对话**带学习者完成一个行动：模型对照这一步的完成标准记证据，也可以报告前置缺口。
- **验证**在学习者要求完成一步、而某条标准还没有通过的证据时开始；学习者作答后，这一步完成，或者下一步被拆小。

第四类会话对学习者隐藏：**定下一步**，一次模型会话，唯一的工具是 `submit_next_step`。一步的工具档位决定它的对话能运行什么：`none` 只能对话，`code` 加上 `run_snippet`，`full` 挂载带 shell 和文件系统工具的 `nstep-full` 预设。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`LearningService` 是一个 Cordis 服务，持有一个建在 SQLite 数据库上的 `LearningStore` 和一组智能体。每次写入都经服务的一个 Remote 方法进入，在一个事务里改存储，最后调用 `publish()`：它构造一份完整的 `LearningSnapshot`，推给 `learning/follow` 流的每一个跟随者。页面只渲染这份快照，别的一概不渲染，所以状态只在一处变化。

决定的提交按下一步工具接受它时的样子落地，中间不会夹进学习者的写入：学习者暂停、完成、恢复或清空目标时还在进行的那次决定会被丢弃，不会落到一个它已经描述不了的目标上。重试保留失败那次决定的缘由；只有补课支线的报告可以插进行动进行中的时候。一次写入之后，进行中的目标如果没有进行中的行动、没有待开始的行动、也没有待处理的目标变更，服务会重新决定下一步，重启之后也是这样。

智能体在 `agent/created` 时拿到人设：目标对话的提示词、带这一步学习上下文的带学提示词，或定下一步的提示词。上下文给每条完成标准编号，编号就是证据工具用的下标；行动种类和掌握状态写成词，而不是存下来的枚举值。已经结束的一步，它的对话里带一条说明，要求不再记证据。

定下一步是一个智能体，工具被限定为 `submit_next_step`。一份提交被 JSON schema 拒绝，和被规则拒绝一样计入次数；每次拒绝都点名字段，模型一次重试就能改对。

| 文件 | 内容 |
|---|---|
| `src/index.ts` | 服务：对话、证据、验证、定下一步、导出与恢复。 |
| `src/config.ts` | 随部署变化的各项选择，以及各自的默认值。 |
| `src/domain.ts` | 纯规则：标准的证据覆盖、掌握程度、推导出的状态、对一份决定的校验。 |
| `src/store.ts`、`src/schema.ts` | SQLite 表和全部查询。 |
| `src/prompts.ts`、`src/tools-goal.ts`、`src/tools-teach.ts` | 每类模型会话读到的内容和可以调用的工具。 |
| `src/runtime-tools.ts` | 注册进一个智能体作用域的三个工具：定下一步的提交、验证的提交、代码片段的运行。 |

</details>

-----

<a id="model-experience"></a>
## 模型体验

### 请求上下文与条件

#### 模型看到什么

每个学习智能体收到一份完整的人设，取代 harness 的人设：目标对话的提示词、带这一步学习上下文的带学提示词，或定下一步的提示词。定下一步另外把渲染好的学习状态作为它的用户轮次收到；验证指令以 `instructions` 上下文消息的形式到达带学智能体。模型交来的一份不合格提交，会作为工具的拒绝回到它手里，并点名字段。

#### Token 影响

每类会话固定一部分，再加上这一步的上下文和有上限的定下一步输入：目标、学习者的出发点、知识点、最近 200 条证据、行动历史、未结束的支线和缺口报告，以及刚刚结束的那段对话的结尾。

#### KV Cache 影响

人设在一段会话的生命期内不变，所以它的前缀可以复用。新的一步开一段新会话；修订已有目标的对话，在用户设之后以注入消息的形式收到说明。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **使用者可见的缺口** — `run_snippet` 只用工作目录和时限约束一段代码，没有使用 harness 的沙箱。
- **使用者可见的缺口** — 支线按下标拿行动的证据去对照它的最低标准，所以支线里的行动被告知沿用支线的标准列表。
- **使用者可见的缺口** — `modelConfigured` 只查当前路线有没有列出当前的模型（`ctx.llm.isModelInCatalog`），不调用它。网关没有运行，或者存下的密钥被提供商拒绝，都按已配置报告，对话在那一次调用时报错。
- **使用者可见的缺口** — 已经打开的智能体沿用创建时的模型；之后选的模型用于下一次定下一步和新的对话。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

提示词打算靠真实使用来调：改 `src/prompts.ts` 里的一段提示词，保留 `tests/prompts.spec.ts` 里对应的规则测试，再按 `packages/client/ui-learning/README.md#dev-note` 说的办法在产品里走一遍。

</details>
