# nstepAgent

[English](README.md) | 中文

nstepAgent 是一个个人学习智能体。学习者只需要说出想学会什么；智能体每次判断现在最重要的下一步是什么，并陪学习者把它做完。

它基于 DeepSeek Harness 的源码构建。DeepSeek Harness 是一个由 [Cordis](https://github.com/cordiverse/cordis) 驱动、一切皆插件的智能体架构；本产品以它的 `nstep` profile 交付。同一个产品既可以作为桌面客户端运行，也可以在浏览器里运行。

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
