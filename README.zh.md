# nstepAgent

[English](README.md) | 中文

**说出想学会什么，它替你判断现在最该学的下一步，再陪你做完。** 一个只做学习的个人学习智能体：定目标、给下一步、陪学、记进度，都在一个桌面应用里。

![定目标：几轮对话弄清基础、时间和想达到的结果，右栏同步写出它对这个目标的理解](docs/nstep/assets/readme-goal.png)

<a id="why"></a>

## 学东西最耗人的，常常不是学

决定先学什么、学到什么程度算够，比坐下来学更费神。课程表和收藏夹给的是整条路，不是今天该走的那一步。nstepAgent 把这部分判断交给智能体，你只负责行动。

- **定目标。** 几轮对话弄清你的基础、每周能投入的时间和想达到的结果。右栏同步写出它对你目标的理解，不对就继续聊，对了点「开始学」。
- **每次只给下一步。** 同一步写成小步、标准、整段三种，各标上预计用时和难度，并说明为什么推荐其中一种。挑一个就开始。
- **陪学。** 讲解两三句就出一张卡：选择题点选、填空题当场判对错，代码在页面里写、点运行、当场看输出。
- **进度按证据算。** 每一步有几条「做到了就算完成」的标准，都有证据了才算完成；走过的路和掌握情况跟着证据变，不靠自评。

<a id="screenshots"></a>

## 截图

下面的画面来自一次真实模型的运行，学习者想学会「用 Python 自动汇总每日门店销售表并生成周报」。

| 下一步的三种步子 | 陪学对话里的卡片 |
| --- | --- |
| ![今天页：同一步的小步、标准、整段三种选择，标着预计用时和难度](docs/nstep/assets/readme-next-step.png) | ![带学对话：快捷回应和一张讲解卡，右栏是这一步的完成标准和已有的证据](docs/nstep/assets/readme-teaching.png) |
| **代码在页面里运行** | **做完一步** |
| ![代码卡：在页面里补全代码、点运行、看输出](docs/nstep/assets/readme-code-card.png) | ![对话末尾出现「完成这一步」，右栏列出已完成的步和已掌握的内容](docs/nstep/assets/readme-step-done.png) |
| **目标页** | |
| ![目标页：目标、出发点、走过的路和掌握情况](docs/nstep/assets/readme-goal-page.png) | |

<a id="download"></a>

## 下载安装

1. 到 [Releases](https://github.com/Zhang24y/nstepAgent/releases) 下载 `nstepagent-<版本>-mac-arm64-unsigned.dmg`，打开后把 `nstepAgent.app` 拖进「应用程序」。
2. 第一次打开会被系统拦下，因为这个安装包没有签名和公证。到「系统设置 → 隐私与安全性」里点「仍要打开」。
3. 打开后先到「设置 → 模型」，填上你要用的模型的接口地址和密钥。默认的模型路线是开发机上的本机网关，别的机器上没有。

只支持 macOS 13 以上和 Apple Silicon。学习数据都保存在本机的 `~/.nstep-agent`。Windows 版还没有。

<a id="quick-start"></a>

## 三分钟上手

1. 回到今天页，写一句想学会什么，越具体越好，比如「三个月后要用英文给海外团队做一次 20 分钟的技术分享」。
2. 回答它的几轮问题，看右栏写出的目标理解；觉得对了，点「对，开始学」。
3. 在三种步子里挑一个，点「从这一步开始」。
4. 对话里跟着卡片做。每条完成标准都有证据了，对话末尾会出现「完成这一步」；点下去，它去定下一步。

<a id="how-it-works"></a>

## 它怎么做到的

- 定下一步是单独的一次调用：模型为同一步提交小步、标准、整段三种写法和推荐理由，页面把它们画成三张卡。
- 带学时每一轮只做一件事，以一张卡片收尾，卡片有五种：讲解、选择题、填空、快捷回应、代码。判题和运行代码在页面上本地完成，不经过模型。
- 「完成这一步」是页面自己的按钮，智能体按不了；它也报不了「已掌握」，掌握状态只跟着证据变。

<a id="who-its-for"></a>

## 适合谁

- 有一件想学会、却一直没开始的事，不想先花几天研究课程表。
- 每天只有半小时左右，需要一个现在就能开始、一次能做完的东西。
- 学的是能靠对话推进的事，比如编程、语言、概念性的知识。需要有人看着动作纠正的，它给不了那种反馈，只能帮你定练习计划、讲清要点。

<a id="status"></a>

## 现在的状态

预发布（`0.1.0-alpha.1`），还在快速变化。

- 只做了 Mac；没有自动更新，新版本要重新下载安装包。
- 真实模型上的完整流程只验过一部分学习目标，比如用 Python 做报表、看五线谱、备考雅思口语、零基础铅笔画；读屏软件没有实测。

<a id="run"></a>

## 运行

<a id="run-from-source"></a>

### 从源码运行

安装 Node.js 24 和 pnpm，然后在仓库检出目录中运行：

```sh
pnpm install
pnpm run build
pnpm run nstep
```

`pnpm run build` 准备仓库产物。`pnpm run nstep` 在 `http://127.0.0.1:3090` 启动学习产品，数据保存在 `~/.nstep-agent` 下，和机器上其他 harness 安装的目录互不相干。默认模型路线是本机的模型网关（喜鹊）：它不要求密钥，并且要先开着，对话才能成功。其他模型在设置的「模型」页添加。

桌面客户端从同一个检出目录用 `pnpm run dev:desktop` 启动。运行本项目前，请阅读[安全说明](SAFETY.zh.md)。

## 文件在哪

[docs/nstep/README.md](docs/nstep/README.md) 列出学习产品自己的东西在哪、怎么跑，以及实施记录、界面标准和走查工具的位置。要在框架本身上开发，请先阅读[开发指南](docs/development.zh.md)与[架构文档](docs/architecture.zh.md)；面向 agent：请遵循 [AGENTS.md](AGENTS.md)。

## 许可证

[MIT](LICENSE)

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

nstepAgent 基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 源码的一个快照构建（2026-12-04 的 `master` 压缩包，版本 `0.2.3-alpha.3`），上游采用 MIT 许可证。上游的 `LICENSE`、`THIRD_PARTY_NOTICES.md` 和版权声明原样保留；nstepAgent 自己写的代码同样以 MIT 发布。nstepAgent 是独立项目，和 DeepSeek 没有隶属关系。要看快照之后改了什么，对着第一个提交比：`git diff --stat $(git rev-list --max-parents=0 HEAD)`。
