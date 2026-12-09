---
description: "Package map for the DeepSeek account family: the request authentication that chooses between the account sign-in and the API key for every DeepSeek API request."
kind: "package-group"
---

# account/ — DeepSeek account

English | [中文](README.zh.md)

## Summary

The `account/` group serves DeepSeek request authentication. `ctx.deepseekAuth` orders the API key and the account sign-in by billing, binds each kind to the deployment its credential belongs to, and releases the request headers of the first kind that has a credential; Host consumers never read a token themselves. A mounted account sign-in service supplies the account credential, an invalidation for an HTTP 401, and a signal that aborts at sign-out; without one the API key serves every request.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

One package provides DeepSeek request authentication; its README covers day-to-day use, and the subsystem reference owns the exhaustive contracts. It is a test fixture: the DeepSeek model adapter `llm-deepseek`, the provider the tests of the core packages run on, declares it through its API-key route `llm-deepseek-api-key`, and no shipped profile mounts either.

| Package | Role | ctx key |
|---|---|---|
| [`deepseek-auth/`](deepseek-auth/README.md) | Request authentication for every DeepSeek API consumer: orders the API key and the account sign-in by billing, binds each to its deployment, and releases request headers | `ctx.deepseekAuth` |

-----

<a id="related-documentation"></a>
## Related documentation

Read the subsystem reference for the credential store, then the capability-seam model this family follows.

- [Credentials subsystem reference](../../docs/subsystems/credentials.md) — where a key reference is stored and how it is read.
- [Capability seams](../../docs/capability-seams.md) — the Service Definition / Service Provider / Consumer split this family follows.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
