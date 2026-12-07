# nstepAgent

提供 next step 服务的个人学习智能体。用户只表达目标，智能体每次只给最重要的下一步，并陪用户完成它。

## 状态

V1 做完了（2026-12-05）。模型默认走本机的喜鹊网关，不用密钥，打开就能用。对着真实模型跑通了「定目标 → 确认 → 第一步 → 带学」；其余环节只在脚本化模型上走过。已知缺口见 `docs/nstep/实施记录.md` 第 3 节。

## 一个仓库

项目根目录就是 DeepSeek Harness 的源码，学习产品在它的结构上二开，需要改哪就改哪。学习产品是一个 profile：`nstep`（`dsh-base` + `dsh-web-app` + `dsh-nstep-app`）；上游的 `web` profile 没有动。

2026-12-07 之前这里是两层：外层一个仓库放文档和走查工具，`dsh/` 是另一个仓库。张岩定的原话：「我想要的是把所有代码放到项目目录下，dsh不要再单独存放，我就是要基于dsh的结构二开，需要改哪就改哪，我要的客户端是跟dsh一样的app形态」。现在只有一个仓库，没有远端，没有推送。

## 文件在哪

产品自己的东西都在这几处，其余是 dsh 原有的：

| 位置 | 是什么 | 怎么维护 |
|---|---|---|
| `packages/learning/learning` | 学习智能体的 Host 服务：目标、行动、知识点、证据、支线、定下一步 | 改完更新 `docs/subsystems/learning.md` |
| `packages/client/ui-learning` | 今天页、目标页、学习状态栏、最近学习、设置、对话里的卡片 | 同上 |
| `packages/bundle/nstep-app` | 学习产品的组合：挂什么、关什么、三条模型路线、预设 | — |
| `scripts/nstep.mjs` | 启动脚本：`nstep` profile，数据目录指到 `~/.nstep-agent`，端口 3090 | — |
| `docs/nstep/实施记录.md` | 实施细节、进度、已知缺口、怎么跑怎么测 | 改了东西就更新 |
| `docs/nstep/立项章程.md` | 定位和范围，立项时定下的选择 | 留档，不回头改 |
| `docs/nstep/落地计划.md` | 动手前的计划（里面的 `dsh/` 是当时的路径） | 留档，不回头改 |
| `docs/nstep/调研-学习方法论.md` | 学习方法论的调研，对照每个环节 | 有了新做法就更新 |
| `docs/nstep/DESIGN.md` | 界面的审美标准（令牌、对比度实测、间距） | 结构性的界面改动之后回写 |
| `docs/nstep/reference/` | 参考资料：原 Nextstep 的 PRD、技术规格、页面规格，两版原型页面 | 只读；和章程冲突时以章程为准 |
| `docs/nstep/assets/` | 走查截图 | 界面变了就换图 |
| `tools/walkthrough/` | 浏览器走查：不花模型钱的 26 步，和对着真实模型的冒烟 | 见那里的 README |
| `AGENTS.md` | 给智能体看的约定，最前面一节是本项目的 | 定了新规矩写进去 |
| `.ai-memory.toml` | 本项目在 ai-memory 里的作用域 | 不用动 |

这里的产品文档是中文单语，不走 dsh「中英成对」的文档规矩。dsh 有三个门禁会扫到它们，豁免登记在三处：`scripts/translation-pairing.manifest.json` 的 `excluded`（**新增一份文档要在这里加一行**，按文件逐个列）、`scripts/repo-files.ts` 的 `isProductDocPath`（管 `docs/nstep/` 整个目录和走查的 README）。

## 怎么跑

```sh
cd ~/myProjects/nstepAgent
fnm use && pnpm install && pnpm run build   # 第一次
pnpm run nstep                              # http://127.0.0.1:3090，数据在 ~/.nstep-agent
```

先开着喜鹊（本机的模型网关）：默认模型来自它。要换模型或加提供商，在设置的「模型」页。改完怎么测、怎么走查，见 `docs/nstep/实施记录.md` 第 4 节。

不要用 `pnpm dsh web` 启动：那是上游的编码产品，用的是 dsh 默认的数据目录。

## 记忆

本项目在 ai-memory 里是独立作用域（`workspace` = `local`，`project` = `nstepAgent`）。动代码、排查、出方案前先查一次记忆。
