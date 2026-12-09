---
description: "The test-support group map: keyless test harnesses, a scriptable model fault server, and Loader smoke helpers for developers writing and running repository tests."
kind: "package-group"
---

# packages/test-support

English | [中文](README.zh.md)

## Summary

The test-support group gives repository tests deterministic, keyless ways to exercise the real product. It includes testkits for the agent loop and for tools, a jsdom bench and a Remote mock for Client specs, Loader application harnesses, and a scriptable OpenAI-compatible fault server. Each package is support-tier infrastructure; a package moves out of this group when it gains a product contract and product consumers.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role |
|---|---|
| [`agent-loop-testkit`](agent-loop-testkit/README.md) | Provides the shared prerequisite services for tests that exercise the concrete AgentLoop |
| [`tool-testkit`](tool-testkit/README.md) | Defines tool fixtures and exercises invocation or root registry behavior in tests |
| [`client-runtime`](client-runtime/README.md) | Provides the jsdom slot test bench for browser feature specs |
| [`remote-mock`](remote-mock/README.md) | Provides the endpoint-named Typert Remote mock and the Connection carrier face whole-client specs install |
| [`loader-smoke`](loader-smoke/README.md) | Boots Loader-composed applications and drives fixture turns for smoke tests |
| [`llm-mock-server`](llm-mock-server/README.md) | Provides a scriptable OpenAI-compatible fault server for recovery tests |

-----

<a id="related-documentation"></a>
## Related documentation

- [Testing policy](../../docs/testing.md) — the test tiers, how specs execute, and the owner-local expected-output run these harnesses serve.
- [Package groups](../README.md) — how support groups relate to the product groups.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
