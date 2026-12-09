# Desktop 本地验证

[English](README.md) | 中文

## 概述

本指南覆盖使用打包客户端的人工故障报告验证。单元测试通过仓库的测试命令运行。

## 目录

- [故障报告验证](#verification-diagnostics)

<a id="verification-diagnostics"></a>

## 故障报告验证

产品行为与限制见[故障恢复与诊断](../docs/diagnostics/README.zh.md)。

使用可丢弃的 profile、独立的 Electron `userData` 和实际打包客户端。构造最小本地组合包：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，需要执行代码时再加入插件模块，然后打成可本地安装的 `.tgz`。这些包会故意使应用出错，不得发布或安装到日常 profile。

分别构造模块导入异常、插件初始化异常、`appReady` 后的异步异常，以及 Host 非零退出。用 patch 禁用 `agent`、`session`、`llm`、`tools` 提供者，检查服务缺失诊断。验证恢复时，把该组合包加入 profile 的 `dsh.profile.bundles`，再重启同一 profile。运行期场景须实际观察客户端就绪；`appReady` 不代表窗口已经显示。

检查原始错误与 cause 或退出码、原生弹窗中的文件获取，以及禁用插件恢复后的启动。记录安装包版本和源码提交；生成测试包成功不能代替客户端功能验证。测试后恢复协议关联并退出测试进程。
