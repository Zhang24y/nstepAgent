# Use the Web UI

English | [中文](index.zh.md)

Start the product through the [root README](../../../README.md#run); the command prints its URL. This guide begins after the server is running and opens on **Today**.

## Configure a model

The default model route is this machine's own model gateway and needs no key. To change the model or add a provider, open **Settings → Models**; a change takes effect on the next request without restarting the server.

The [model configuration guide](./providers.md) covers other providers and custom OpenAI-compatible endpoints.

## State a goal

On **Today**, write what you want to learn in a sentence or two. The agent asks what it still needs to know, at most two rounds, and then restates the goal for you to confirm.

## Take the first step

After the confirmation the agent proposes one next step in three sizes — small, standard and large — and says which it recommends and why. Choose one to begin. The step's completion standards are listed in the right column.

## Work through a step

Each turn of a learning conversation ends with a card: an explanation, a choice question, a fill-in question, a question with quick replies, or a code cell where you write and run code before handing it to the agent. Answer by clicking the card or by typing. When you believe the step is done, click **Complete this step**; the agent checks the work against the standards before the step counts as complete.

## Continue

- [Configure models](./providers.md)
- [Publish the Web UI behind a reverse proxy](./public-deployments.md)
- [Command-line reference](../../../apps/cli/reference/README.md)
- [Develop a plugin](../develop/basic/index.md)
