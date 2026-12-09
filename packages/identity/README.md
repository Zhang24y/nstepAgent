---
description: "The identity package group: an anonymous, per-harness-home correlation id that DeepSeek provider requests carry."
kind: "package-group"
---

# identity/ — shared identity

English | [中文](README.zh.md)

## Summary

The identity group provides one anonymous id per harness home that the DeepSeek model route of this repository attaches to its requests, so every request leaving one home can be recognized as coming from the same installation without identifying the user. There is nothing to configure: the id appears the first time the adapter sends a request and stays stable until its file is deleted. The group has one package; this page maps it, and the package README owns the details.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

| Package | Role |
|---|---|
| [`anonymous-user-id`](anonymous-user-id/README.md) | Gives every harness home one anonymous id that the DeepSeek model route attaches to its requests, so requests from one installation can be recognized without identifying the user |

The package is a test fixture: the DeepSeek model adapter `llm-deepseek`, which the core packages' tests run on, sends the id, and no shipped profile mounts either.

<a id="related-documentation"></a>
## Related documentation

- [dsh-llm-deepseek](../llm/llm-deepseek/README.md) — the DeepSeek provider that carries the id on requests.
- [DeepSeek request authentication subsystem](../../docs/subsystems/account.md) — the request chain that carries the id.

<a id="dev-note"></a>
## Dev Note

None.
