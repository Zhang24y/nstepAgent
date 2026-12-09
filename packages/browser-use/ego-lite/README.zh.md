---
description: "找到 ego-browser 命令，在 ego lite 浏览器里跑一段脚本并读回它报告的结果；给智能体配浏览器工具、给学习者打开链接的包都用它。"
kind: "package-library"
---

# @deepseek-ai/dsh-ego-lite

[English](README.md) | 中文

## 概述

ego lite 是在应用旁边运行的、基于 Chromium 的智能体浏览器。DSH 和它打交道只经这个库：找到 `ego-browser` 命令，把一段脚本交给 `ego-browser nodejs`，再读回脚本打印的报告。库自己不保存状态：每次调用是一个进程，调用里写明它在哪个任务空间里干活。

## 目录

- [用这个包](#use-this-package)
- [脚本](#the-script)
- [失败](#failures)
- [已知的局限和留待以后做的事](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 用这个包

`runEgoLite(request, options, signal)` 执行一个请求，回答浏览器报告的结果。请求写明一个任务空间：上次运行记下的标识，加上它的名字；`show` 请求写明的是为学习者保留页面的那个空间。选项写明命令和一次运行的毫秒上限（不说就是 60000）；页面等它跳转也等这么久。

| 请求 | 浏览器做什么 | 报告 |
|---|---|---|
| `open` | 在这个空间的页面上打开这个地址 | `page`，带页面的结构 |
| `read` | 读页面上的文字；设了 `structure` 时读页面的结构 | `text`，或者 `page` |
| `act` | 点一个元素，或者往里填字 | `page`，点完带页面结构，填完不带 |
| `screenshot` | 把页面截成 PNG，写到 `path` | `image` |
| `close` | 结束这个空间的标签，把它关掉 | `closed` |
| `show` | 为学习者打开一个页面，把空间交给他 | `shown` |

`showInEgoLite(url, options, signal)` 是在名为 `nstepAgent` 的任务空间里发的 `show` 请求。以前为学习者打开的页面留着，和新页面并排。

命令先在 `PATH` 上找，再找 `~/.local/bin`、`/opt/homebrew/bin` 和 `/usr/local/bin`；Windows 上只找 `.exe`。`command` 里带路径分隔符的，按原样用。

### 任务空间

脚本先用记下的标识找它的空间，找不到再按名字找；都没有就新建一个。学习者接管了的空间留给他：这次运行回答 `taken-over`，不碰任何页面。

-----

<a id="the-script"></a>
## 脚本

`egoLiteScript(request)` 是交给浏览器的那段源码：把 `egoLiteMain` 序列化出来，请求绑在它后面。这个函数因此必须自给自足：只用得到它的参数，别的什么都不引用。脚本把结果报告在一行上，以 `EGO_LITE_REPORT_PREFIX` 开头；`readEgoReport` 从一次运行打印的所有内容里把这一行读出来，种类或字段不认识的报告不要。

-----

<a id="failures"></a>
## 失败

每一种失败都是带一个代码的 `EgoLiteError`。`EGO_LITE_NOT_INSTALLED`：没找到命令，什么都没运行。`EGO_LITE_FAILED`：这次运行出了错，浏览器自己报的，或者它没启动起来。`EGO_LITE_TIMEOUT`：这次运行过了上限还没结束，被杀掉了。信号触发时这次运行结束，原因交给调用方。

## 已知的局限和留待以后做的事

<a id="known-limitations-and-deferred-work"></a>

- **调用方能看到的缺口** — 结束一次运行撤不回浏览器已经收到的动作：发出去的点击或跳转，页面上可能照样发生。
- **调用方能看到的缺口** — 脚本的每一路输出最多留 2 MiB，更长的输出把报告截掉时，这次运行被当成什么都没报告。
- **给维护者的约束** — `egoLiteMain` 必须自给自足。它不能 import，也不能引用模块级的常量：要用的东西都从参数传进去。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作背景</summary>

脚本的测试是把生成的源码放在单独的 Node 里跑，浏览器那几个全局函数用桩代替（`tests/script.spec.ts`）；进程处理的测试对着一个替身命令跑（`tests/gateway.spec.ts`）。两种测试都不启动 ego lite。

</details>
