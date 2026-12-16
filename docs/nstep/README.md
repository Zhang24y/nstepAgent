# nstepAgent

提供 next step 服务的个人学习智能体。用户只表达目标，智能体每次只给最重要的下一步，并陪用户完成它。

## 状态

V1 做完了（2026-12-05）。模型默认走本机的喜鹊网关，不用密钥，打开就能用。对着真实模型跑通了「定目标 → 确认 → 第一步 → 带学」；其余环节只在脚本化模型上走过。已知缺口见 `docs/nstep/实施记录.md` 第 3 节。

## 一个仓库

项目根目录就是 DeepSeek Harness 的源码，学习产品在它的结构上二开，需要改哪就改哪。学习产品是一个 profile：`nstep`（`dsh-base` + `dsh-web-app` + `dsh-nstep-app`），也是仓库里唯一的一个（上游的其余 profile 和学习产品用不到的上游代码在 2026-12-09 清掉了，见 `docs/nstep/实施记录.md` 1.17）；浏览器走 ego lite（见 1.16）。

2026-12-07 之前这里是两层：外层一个仓库放文档和走查工具，`dsh/` 是另一个仓库。张岩定的原话：「我想要的是把所有代码放到项目目录下，dsh不要再单独存放，我就是要基于dsh的结构二开，需要改哪就改哪，我要的客户端是跟dsh一样的app形态」。现在只有一个仓库，2026-12-14 起公开在 GitHub 上（`Zhang24y/nstepAgent`，见 `实施记录.md` 1.22）。

## 文件在哪

产品自己的东西都在这几处，其余是 dsh 原有的：

| 位置 | 是什么 | 怎么维护 |
|---|---|---|
| `packages/learning/learning` | 学习智能体的 Host 服务：目标、行动、知识点、证据、支线、定下一步 | 改完更新 `docs/subsystems/learning.md` |
| `packages/client/ui-learning` | 今天页、目标页、学习状态栏、最近学习、设置、对话里的卡片 | 同上 |
| `packages/bundle/nstep-app` | 学习产品的组合：挂什么、关什么、三条模型路线、预设 | — |
| `scripts/nstep.mjs` | 启动脚本：`nstep` profile，数据目录指到 `~/.nstep-agent`，端口 3090 | — |
| `apps/desktop` | Mac / Windows 桌面外壳。`src/product.ts` 是产品的定义；说明在它自己的 `README.md` 第一节 | 改了要更新那边的 README（中英成对） |
| `apps/web/public/` | 网页的标签页图标和安装图标，由桌面图标的源文件生成 | 改了 `apps/desktop/resources/icon.svg` 后重新生成 |
| `docs/nstep/实施记录.md` | 实施细节、进度、已知缺口、怎么跑怎么测 | 改了东西就更新 |
| `docs/nstep/立项章程.md` | 定位和范围，立项时定下的选择 | 留档，不回头改 |
| `docs/nstep/落地计划.md` | 动手前的计划（里面的 `dsh/` 是当时的路径） | 留档，不回头改 |
| `docs/nstep/调研-学习方法论.md` | 学习方法论的调研，对照每个环节 | 有了新做法就更新 |
| `docs/nstep/DESIGN.md` | 界面的审美标准（令牌、对比度实测、间距） | 结构性的界面改动之后回写 |
| `docs/nstep/reference/` | 参考资料：原 Nextstep 的 PRD、技术规格、页面规格，两版原型页面 | 只读；和章程冲突时以章程为准 |
| `docs/nstep/assets/` | 走查截图；`readme-*.png` 是 README 用的六张，来自一次真实模型的场景（`python-reports`） | 界面变了就换图 |
| `tools/walkthrough/` | 浏览器走查：不花模型钱的 28 步和浅深两套的对比度检查，和对着真实模型、目标各异的场景跑测（`scenarios/`，学习者也由一个模型扮演） | 见那里的 README |
| `tools/desktop/` | 桌面版的辅助脚本：给外壳自带运行环境填下载缓存（`pnpm run clean` 之后要跑） | 见那里的 README |
| `dist/` | 打出来的安装镜像（不进仓库） | 重打安装包后换新 |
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

仓库里只带 `nstep` 这一个 profile（2026-12-09 起，上游的其余 profile 随结构清理删了，见 `实施记录.md` 1.17）。不带参数的 `pnpm dsh` 用的是 dsh 默认的数据目录，启动产品请用 `pnpm run nstep`。

**桌面版（Mac）**怎么从源码起、怎么打安装包，见 `docs/nstep/实施记录.md` 第 4 节的「桌面版」。

## 这台机器第一次准备桌面版时踩到的坑（2026-12-07）

这台 Mac 上 GitHub 的大文件和 Python 官方源下得很慢或下不动（GitHub 发布件 60 秒 0 字节，`files.pythonhosted.org` 只有 47KB/s），小文件和目录列表是通的，所以用 `curl -I` 探测发现不了。要绕的有四处，打安装包时都会碰到：

- **Electron 的二进制**（`apps/desktop/node_modules/electron` 里没有，第一次要装）：用国内镜像。
  `cd apps/desktop && ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`
  打安装包时它还会另下一份打包用的 Electron 压缩包（130MB，不在这份缓存里），所以要带上同一个镜像：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。不带的话它不报错，只是停在 `prepare:runtime` 一直等；带上之后约 260KB/s，要 8 分钟，下过一次就进缓存 `apps/desktop/.desktop-build/downloads/`。
- **打包工具自己的工具包**（做安装镜像用的 `dmgbuild`，22MB，在 GitHub 上）：加 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。不带的话应用本体已经打出来，停在 `building target=DMG`，十分钟后报 `Timeout awaiting 'request' for 600000ms`。它自己核对校验和，下过一次进 `~/Library/Caches/electron-builder/`。
- **外壳自带的运行环境**（`pnpm --dir apps/desktop run prepare:primary-runtime`）：它按锁文件里的校验和下载 Node、Python 和一批 Python 库。Node 从 nodejs.org 能下下来；Python 包在 GitHub，要自己从镜像下：`node tools/desktop/fill-primary-runtime-cache.mjs`（解释器从 `registry.npmmirror.com`，Python 库从清华镜像 `pypi.tuna.tsinghua.edu.cn`），它**逐个核对校验和**后放进下载缓存 `apps/desktop/.desktop-build/downloads/<sha256>`，文件名就是锁文件里的 sha256，校验不对不会用。`pnpm run clean` 会把这个缓存连同整个 `apps/desktop/.desktop-build` 删掉（2026-12-10 删过一次，从源码起外壳时停在下载上、最后报超时），删过以后要重跑一次。锁文件在 `scripts/primary-runtime/lock.json`。
- **打安装包时的生产依赖**：`registry.npmjs.org` 连不上，加 `DSH_DESKTOP_NPM_REGISTRY=https://registry.npmmirror.com`。

三个镜像一起带上，这台机器上的打包命令是（缓存都热了之后全程约 5 分钟；第一次要二十分钟上下）：

```sh
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
DSH_DESKTOP_NPM_REGISTRY=https://registry.npmmirror.com pnpm run package:desktop:mac:arm64:unsigned
```

**怎么分辨「卡住了」还是「在慢慢下」**：两种都不报错。`ps` 找到停住的那一步，用 `lsof -p <进程号>` 看它有没有网络连接、有没有在写一个越来越大的临时文件（打包用的 Electron 压缩包写在 `$TMPDIR/electron-download-*/` 下）。既没有连接、也没有在写，就是在等一个下不动的地址：停掉重来，别干等。

## 记忆

本项目在 ai-memory 里是独立作用域（`workspace` = `local`，`project` = `nstepAgent`）。动代码、排查、出方案前先查一次记忆。
