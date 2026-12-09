# 浏览器操作

[English](browser-use.md) | 中文

浏览器操作让学习智能体打开、阅读和操作网页。浏览器是 [ego lite](https://github.com/citrolabs/ego-lite)：在应用旁边运行的、基于 Chromium 的智能体浏览器，学习者在自己的窗口里看得见每一个动作。

[浏览器工具](../../packages/browser-use/browser-use-ego-lite/README.zh.md)有五个：`browser_open`、`browser_read`、`browser_click`、`browser_fill` 和 `browser_screenshot`。学习产品在 `nstep-learn` 和 `nstep-full` 两个预设里挂上它们，所以每个带学智能体都有。每次调用都是经 [ego lite 网关](../../packages/browser-use/ego-lite/README.zh.md)在 ego lite 里跑的一段脚本；DSH 不保存页面的任何东西。

## 任务空间

智能体的第一次浏览器调用在 ego lite 里开一个任务空间，按这段对话命名，之后的调用都回到它这里。智能体销毁时这个空间关掉。学习者接管了空间时，工具把它留给他，每次调用以 `BROWSER_TAKEN_OVER` 失败。

## 学习者打开的链接

学习产品自己不带浏览器。桌面版里，学习者打开的网页链接同样去 ego lite：页面开在一个交给学习者的任务空间里，以前为他打开的页面留在旁边。没装 ego lite、或者它打不开这个页面时，链接交给系统默认浏览器。[桌面外壳](../../apps/desktop/README.zh.md)用 `Product.links` 管这件事。
