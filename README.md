# nstepAgent

提供 next step 服务的个人学习智能体。用户只表达目标，智能体每次只给一个最重要的下一步，并陪用户完成它。

## 状态

V1 做完了（2026-12-05）。模型默认走本机的喜鹊网关，不用密钥，打开就能用。对着真实模型跑通了「定目标 → 确认 → 第一步 → 带学」；其余环节只在脚本化模型上走过。已知缺口见 `docs/实施记录.md` 第 3 节。

## 两个仓库

| 仓库 | 管什么 | 备注 |
|---|---|---|
| `dsh/` | DeepSeek Harness 源码的 fork，学习产品建在它上面 | 独立的 git 仓库。学习产品是一个 profile：`nstep`（`dsh-base` + `dsh-web-app` + `dsh-nstep-app`）；上游的 `web` profile 没有动 |
| 本目录 | 文档、走查工具、设计标准 | 独立的 git 仓库，`dsh/` 在它的 `.gitignore` 里 |

两个仓库都没有远端，没有推送。

## 文件在哪

| 文件 | 是什么 | 怎么维护 |
|---|---|---|
| `docs/实施记录.md` | 实施细节、进度、已知缺口、怎么跑怎么测 | 改了东西就更新 |
| `docs/立项章程.md` | 定位和范围，立项时定下的选择 | 留档，不回头改 |
| `docs/落地计划.md` | 动手前的计划 | 已实施，留档，不回头改 |
| `docs/reference/` | 参考资料：原 Nextstep 的 PRD、技术规格、页面规格，两版原型页面 | 只读 |
| `docs/assets/` | 走查截图 | 界面变了就换图 |
| `tools/walkthrough/` | 浏览器走查：不花模型钱的 23 步，和对着真实模型的冒烟 | 见那里的 README |
| `DESIGN.md` | 界面的审美标准（令牌、对比度实测、间距） | 结构性的界面改动之后回写 |
| `AGENTS.md`、`CLAUDE.md` | 给智能体看的项目约定（`CLAUDE.md` 只有一行，引用 `AGENTS.md`） | 定了新规矩写进去 |
| `.ai-memory.toml` | 本项目在 ai-memory 里的作用域 | 不用动 |

源码里和学习产品有关的三个包：`dsh/packages/learning/learning`（学习智能体的 Host 服务：目标、行动、知识点、证据、支线、定下一步）、`dsh/packages/client/ui-learning`（今天页、目标页、学习状态栏、最近学习、设置）、`dsh/packages/bundle/nstep-app`（学习产品的组合：挂什么、关什么、三条模型路线、四个预设）。

## 怎么跑

```sh
cd dsh
fnm use && pnpm install && pnpm run build   # 第一次
pnpm run nstep                              # http://127.0.0.1:3090，数据在 ~/.nstep-agent
```

先开着喜鹊（本机的模型网关）：默认模型来自它。要换模型或加提供商，在设置的「模型」页。改完怎么测、怎么走查，见 `docs/实施记录.md` 第 4 节。

不要用 `pnpm dsh web` 启动：那是上游的编码产品，用的是 dsh 默认的数据目录。

## 记忆

本项目在 ai-memory 里是独立作用域。动代码、排查、出方案前先查一次记忆。
