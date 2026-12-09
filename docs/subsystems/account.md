# DeepSeek request authentication

English | [中文](account.zh.md)

`ctx.deepseekAuth` of [dsh-deepseek-auth](../../packages/account/deepseek-auth) authenticates the requests Host plugins send to DeepSeek APIs. DeepSeek APIs accept two kinds of credential, the API key and the account sign-in, and each API accepts one or both. A consumer names the kinds its API accepts, the billing its settings choose, and the destination of one request; the service orders the kinds, binds each to the deployment its credential belongs to, and releases the request headers of the first kind that has a credential. It stores nothing: an API key is read through the [credential seam](credentials.md) or the launch environment, and the account sign-in is asked from an account service when one is mounted. An authorization carries a secret, so the request and authorization types are Host-only: none of them crosses a Remote boundary or enters a log.

No plugin in this repository provides an account service. `ctx.get('deepseekAccount')` is absent in every composition, so the `account` kind never has a credential and every authorized request carries the API key. [dsh-llm-deepseek-api-key](../../packages/llm/llm-deepseek-api-key) is the consumer of the service: it connects the `api-key` kind to its `deepseek-official` route and asks for the key of its Messages, Files, and model-listing requests. That route, this service, [dsh-deepseek-llm-api-extensions](../../packages/llm/deepseek-llm-api-extensions), and [dsh-anonymous-user-id](../../packages/identity/anonymous-user-id) form the model-provider fixture of the core packages' tests. The bundle patch files mount none of them, and the `nstep` profile serves its models through [dsh-llm-pi-ai](../../packages/llm/llm-pi-ai).

Source: [`packages/account/deepseek-auth/src/index.ts`](../../packages/account/deepseek-auth/src/index.ts)

## Billing order

`billing` selects which credential pays. `api-key` and `account` try that kind alone. `auto`, the default, follows the provider route of the conversation's latest model request: a route connected for the account sign-in tries the account sign-in and then the API key, a route connected for the API key tries the API key alone, and every other route, or a request outside a conversation, tries the API key and then the account sign-in. `accepts` then removes the kinds the destination API does not accept.

## Destination binding

`destination` is a path appended to the origin of the chosen kind's deployment, or one absolute URL. A kind serves an absolute URL only when the URL is under the origin of that kind's deployment and embeds no credentials, so a key is never sent to another origin. The deployment of a connected kind comes from the connection its model route plugin registered through `connect(kind, route, connection)` from within `ctx.effect()`; the connection function is called for each request, so a settings change reaches the next request. The `api-key` connection names the `reference` the key is read under and the `owner` prefixed to the diagnostic of an unusable key. A request can carry its own `connections` of a kind in place of the connected or default one; [dsh-llm-deepseek-api-key](../../packages/llm/llm-deepseek-api-key) passes the configuration generation it captured for one model request this way.

## Candidates and authorization

`candidates(request)` returns the kinds in billing order, each bound to its `endpoint`, without reading a credential store. A candidate answers `configured()` for readiness checks and `resolve(signal)` for the credential, and names its `reference` for diagnostics. A kind whose connection does not resolve, because the connection function throws or `DEEPSEEK_BASE_URL` is no HTTP(S) URL, appears as an unresolved entry instead.

`authorize(request, signal)` resolves the candidates in order and returns the authorization of the first one that has a credential; a later candidate is not read once an earlier one has a credential, fails to read, or does not resolve. It returns `undefined` when no candidate has a credential, and the consumer words that failure. An authorization carries the `kind`, the `endpoint`, and the request `headers`. An API key is sent as `Authorization: Bearer <key>` unless `apiKeyHeaders` names `x-api-key` or both. `reject()`, present for the account sign-in, invalidates the credential after the destination answered HTTP 401, and `revoked` aborts when the owner withdraws the credential; a consumer ends each request it authenticated under it and reports that end as its own failure. Neither is present on an API-key authorization.

## Failures

`DeepSeekAuthError` extends `HarnessError`, and its message never contains a credential. `INVALID_CREDENTIAL` reports a configured API key that is blank or holds characters no HTTP header can carry; the message names the owner and the reference to fix. `UNRESOLVED_CONNECTION` reports the connection or deployment an operation reached that does not resolve. `DUPLICATE_CONNECTION` reports a second `connect()` of one kind: one model route plugin owns each kind's deployment. Credential store failures propagate unchanged.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxdeepseekauth--deepseekauth"></a>

### `ctx.deepseekAuth` — `DeepSeekAuth`

`ctx.deepseekAuth`: the two DeepSeek credential kinds behind one request-authorization operation.

```ts cordis-catalog
/**
 * Connect the deployment a model route plugin's settings name for one kind. Call it from within `ctx.effect()`.
 * @param kind - the kind the plugin's route bills.
 * @param route - provider route the plugin registers; {@link routeKind} answers `kind` for it while connected.
 * @param connection - reads the plugin's current settings; a throw marks the kind unresolved for that operation.
 * @returns the disposer removing the connection.
 * @throws {DeepSeekAuthError} code `DUPLICATE_CONNECTION` when the kind is already connected.
 */
connect(kind: DeepSeekAuthKind, route: string, connection: () => DeepSeekAuthConnection): () => void

/**
 * The kind that bills a conversation on one model route.
 * @param route - provider route of a model request; undefined names none.
 * @returns the kind connected under that route, or undefined for a route no plugin connected.
 */
routeKind(route: string | undefined): DeepSeekAuthKind | undefined

/**
 * The kinds one request can authenticate with, in the order its billing tries them, each bound to its destination.
 * Nothing is read from a credential store.
 * @param request - the request.
 * @returns candidates and unresolved kinds, first preferred; empty when the destination accepts no kind the
 *   billing allows or no allowed kind serves an absolute destination.
 */
candidates(request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[]

/**
 * Release the credential of the first candidate that has one. A later candidate is not read once an earlier one
 * has a credential, fails to read, or does not resolve.
 * @param request - the request.
 * @param signal - cancellation for the lookups.
 * @returns the authorization, or undefined when no candidate has a credential.
 * @throws {DeepSeekAuthError} code `UNRESOLVED_CONNECTION` at an unresolved kind, `INVALID_CREDENTIAL` for an
 *   unusable API key; store failures propagate.
 */
async authorize(request: DeepSeekAuthRequest, signal?: AbortSignal): Promise<DeepSeekAuthorization | undefined>
```

Source: [`packages/account/deepseek-auth/src/index.ts`](../../packages/account/deepseek-auth/src/index.ts)
<!-- END GENERATED cordis-surface -->
`dsh-llm-deepseek-api-key` maps `INVALID_CREDENTIAL` of this service to the `LlmError` its route reports and lets every other failure through unchanged; see [the package](../../packages/llm/llm-deepseek-api-key/README.md).
