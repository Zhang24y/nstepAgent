# DeepSeek 请求认证

[English](account.md) | 中文

[dsh-deepseek-auth](../../packages/account/deepseek-auth) 的 `ctx.deepseekAuth` 为 Host 插件发往 DeepSeek API 的请求做认证。DeepSeek API 接受两种凭据：API key 和账号登录，每个 API 接受其中一种或两种。调用方声明自己的 API 接受哪些种类、设置选的是哪种计费，以及这一个请求的目的地；本服务排列种类，把每种凭据绑定到它所属的部署，并交出第一个有凭据的那一种的请求头。它不存储任何东西：API key 通过[凭据 seam](credentials.zh.md) 或启动环境读取，账号登录在挂载了账号服务时向该服务索取。授权结果带有秘密，因此请求和授权类型只在 Host 侧使用：它们都不跨 Remote 边界，也不进入日志。

本仓库没有任何插件提供账号服务。所有组合里 `ctx.get('deepseekAccount')` 都不存在，所以 `account` 这一种永远没有凭据，每个通过认证的请求带的都是 API key。[dsh-llm-deepseek-api-key](../../packages/llm/llm-deepseek-api-key) 是本服务的调用方：它把 `api-key` 这一种连接到自己的 `deepseek-official` 路由，并为自己的 Messages、Files 和模型列表请求索取 key。这个路由、本服务、[dsh-deepseek-llm-api-extensions](../../packages/llm/deepseek-llm-api-extensions) 和 [dsh-anonymous-user-id](../../packages/identity/anonymous-user-id) 共同构成核心包测试使用的模型提供方夹具。bundle 补丁文件一个都不挂载它们，`nstep` profile 的模型由 [dsh-llm-pi-ai](../../packages/llm/llm-pi-ai) 提供。

Source: [`packages/account/deepseek-auth/src/index.ts`](../../packages/account/deepseek-auth/src/index.ts)

## 计费顺序

`billing` 选择由哪种凭据付费。`api-key` 和 `account` 只尝试这一种。默认值 `auto` 跟随对话最近一次模型请求的提供方路由：为账号登录连接的路由先试账号登录、再试 API key；为 API key 连接的路由只试 API key；其他所有路由，或对话之外的请求，先试 API key、再试账号登录。随后 `accepts` 去掉目的 API 不接受的种类。

## 目的地绑定

`destination` 是拼在所选种类的部署 origin 之后的路径，或者一个绝对 URL。只有当绝对 URL 位于该种类部署的 origin 之下且不内嵌凭据时，这一种类才为它服务，因此 key 永远不会被发往别的 origin。已连接种类的部署来自它的模型路由插件在 `ctx.effect()` 内通过 `connect(kind, route, connection)` 登记的连接；连接函数在每个请求时调用，所以设置的变更会作用于下一个请求。`api-key` 连接写明读取 key 所用的 `reference`，以及加在不可用 key 诊断信息前面的 `owner`。请求可以自带某一种的 `connections`，以取代已连接或默认的连接；[dsh-llm-deepseek-api-key](../../packages/llm/llm-deepseek-api-key) 就这样传入它为一次模型请求捕获的那一份配置。

## 候选与授权

`candidates(request)` 按计费顺序返回各种类，每个都已绑定到自己的 `endpoint`，并且不读取凭据存储。候选者用 `configured()` 回答是否就绪，用 `resolve(signal)` 交出凭据，并用 `reference` 供诊断使用。连接无法解析的种类（连接函数抛错，或 `DEEPSEEK_BASE_URL` 不是 HTTP(S) URL）则作为一个未解析条目出现。

`authorize(request, signal)` 依次解析候选者，返回第一个有凭据的候选者的授权；一旦前一个候选者已有凭据、读取失败或无法解析，后面的候选者不再读取。没有任何候选者有凭据时它返回 `undefined`，由调用方自己措辞这次失败。授权结果带有 `kind`、`endpoint` 和请求 `headers`。API key 以 `Authorization: Bearer <key>` 发送，除非 `apiKeyHeaders` 指定 `x-api-key` 或两者都要。`reject()`（账号登录才有）在目的地返回 HTTP 401 后使该凭据失效；`revoked` 在所有者撤回凭据时中止；调用方据此结束它用这份授权认证的每个请求，并把这次结束报告为它自己的失败，而不是调用方的取消。API key 的授权结果上两者都没有。

## 失败

`DeepSeekAuthError` 继承 `HarnessError`，它的 message 永远不含凭据。`INVALID_CREDENTIAL` 报告已配置的 API key 为空白或含有无法放进 HTTP 头的字符；message 写明要修改的 owner 和 reference。`UNRESOLVED_CONNECTION` 报告某个操作走到了一个无法解析的连接或部署。`DUPLICATE_CONNECTION` 报告对同一种类的第二次 `connect()`：每种凭据的部署由一个模型路由插件负责。凭据存储的失败原样向外传播。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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
`dsh-llm-deepseek-api-key` 把本服务的 `INVALID_CREDENTIAL` 映射为它的路由所报告的 `LlmError`，其余失败原样放过；见[该包](../../packages/llm/llm-deepseek-api-key/README.zh.md)。
