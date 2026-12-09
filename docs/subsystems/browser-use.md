# Browser use

English | [中文](browser-use.zh.md)

Browser use lets a learning agent open, read, and operate a web page. The browser is [ego lite](https://github.com/citrolabs/ego-lite): a Chromium-based agent browser that runs beside the application, so the learner watches every action in a window of their own.

The [browser tools](../../packages/browser-use/browser-use-ego-lite/README.md) are five: `browser_open`, `browser_read`, `browser_click`, `browser_fill`, and `browser_screenshot`. The learning product mounts them in the `nstep-learn` and `nstep-full` presets, so each tutoring agent has them. Each call is one script run in ego lite, through the [ego lite gateway](../../packages/browser-use/ego-lite/README.md); DSH keeps nothing of a page.

## The task space

An agent's first browser call opens a task space in ego lite named after the conversation, and the calls that follow return to it. The space is closed when the agent is disposed. When the learner takes the space over, the tools leave it with them and each call fails with `BROWSER_TAKEN_OVER`.

## Links the learner opens

The learning product has no browser of its own. On Desktop, a web link the learner opens goes to ego lite too: the page opens in a task space handed over to the learner, beside the pages opened for them before. When ego lite is not installed or cannot open the page, the link goes to the system's default browser. The [desktop shell](../../apps/desktop/README.md) owns that choice through `Product.links`.
