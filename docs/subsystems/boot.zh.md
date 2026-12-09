# Boot 服务

[English](boot.md) | 中文

[boot 包组](../../packages/boot/README.zh.md) 放着 app 可执行文件启动时用的粘合代码：[`dsh-app-boot`](../../packages/boot/app-boot/README.zh.md) 解析 profile 并启动 Loader，[`dsh-cmdline`](../../packages/boot/cmdline/README.zh.md) 让 app 拥有自己的命令行，[`dsh-config-editor`](../../packages/boot/config-editor/README.zh.md) 把配置修改持久写进当前 profile 的补丁文件，[`dsh-hmr`](../../packages/boot/hmr/README.zh.md) 串行化模块和配置的重载。本页是这些包暴露的三个 `ctx` 服务及其返回记录的参考；启动流程和日常行为归各包 README。

Source: [`packages/boot/app-boot/src/profile-context.ts`](../../packages/boot/app-boot/src/profile-context.ts), [`packages/boot/config-editor/src/index.ts`](../../packages/boot/config-editor/src/index.ts), [`packages/boot/hmr/src/index.ts`](../../packages/boot/hmr/src/index.ts)

## Profile 上下文

只有 `dsh` 启动器启动的 profile 里才有 `ctx.profileContext`。它写明 profile 本身（`name`、所在目录 `dir`、工作目录 `cwd`、harness home `home`）、配置编辑器写入的 profile 补丁文件（`patchPath`）、其包解析所依据的安装（`installAnchor`）、进程启动时所用的 bundle 包（`startedBundles`，不含之后持久化的修改），以及按 argv 顺序排列的命令行覆盖文件绝对路径（`overlayPaths`）。

`readProfilePatches(binName, context, initialProfile?)` 按应用顺序返回组合后的补丁列表：所选 bundle 的补丁、profile 补丁文件、home 补丁文件，然后是各个命令行覆盖文件。该函数只读取文件，不向 Loader 应用任何内容。

## 配置修改

`ctx.configEditor` 把对当前 profile 插件配置的修改持久化，并通过 Loader 调和加以应用。`entries()` 返回可寻址的行：带有唯一 profile 补丁 id 的活动 Loader 条目，不含嵌套 `include` 树下的条目。`configuration()` 为每一行返回它的 `inherited` 配置（由 bundle 层和 profile 补丁组合而成、不含该行自身 `config` 键的值）、它的 `override`（profile 补丁中写入的配置），以及 `inserted`（当 profile 补丁的某个 `insert` 项直接列出该行时为 true）。只有这样的行才能被移除。

`edit(entry, change)` 由该条目当前的配置和它继承到的层推导出下一份原始配置，经活动插件校验后写入 profile 补丁，并在 Loader 调和完成后完成。`editRow(entry, change)` 原样保存已关闭或启动失败的行的配置；该行的插件在下次启动时校验它。已打开的行在调和之后必须是活动的，因此再次失败或等待某个服务的行会使这次写入被拒绝。`insert({ id, name, config })` 在 profile 补丁末尾追加一行并启动它。`remove(entry)` 删除 profile 补丁的 `insert` 项直接列出的行，连同补丁中针对该行的覆盖项。

每次写入都独自进行，不与热重载交错：它持有 profile 目录下 `package.json` 的文件锁，并在挂载了 HMR 服务时处于 `ctx.hmr.runExclusive()` 之内。编辑器先按补丁文件当前的内容调和 Loader，并要求该条目在这次调和前后都存在。下一份配置与继承值相同时，profile 补丁中该行的 `config` 键被移除。随后组合后的 profile 为该行持有的配置必须正是写入的配置：home 补丁或命令行覆盖了它，写入即被拒绝。补丁文件以 `0o600` 模式原子重写，保留其中的注释和 `!!js` 表达式。调和被拒绝时，文件恢复为此前的内容，Loader 按此前的补丁重新调和，调用方收到它自己这次写入的拒绝；若此前的补丁也无法调和，这次拒绝记为警告，它点名的各行保持未激活。

## Profile 调和

<a id="profile-reconciliation"></a>

`ctx.hmr.reconcileProfile(requiredIds?)` 在 `runExclusive()` 之内，根据 profile 的 manifest 和补丁文件重新组合 profile：替换那些在 profile 目录或其链接的包目标之下、已加载文件在磁盘上发生变化的运行中插件，应用新的一代，用当前文件和配置启动被停下的条目，并判定激活状态。补丁读取、发布、准备、应用或激活失败都会使调用被拒绝，包括替换后的插件加载或启动失败——此时它的旧代码已不再运行。`requiredIds` 点名这样一些条目 id：即使它们的未激活状态早于这次调用，也报告为失败。结果报告仍未激活的 Loader 条目、旧代码要到重启后才被替换的变化模块，以及每处修改都要等待重启的原因：

```ts type-equiv
/** Outcome of {@link Hmr.reconcileProfile}. */
interface ProfileReconciliation {
  /** Diagnostics for Loader entries left inactive. */
  warnings: string[]
  /** Loaded modules whose files changed on disk and whose previous code keeps running until a restart. */
  pending: PendingModule[]
  /**
   * Why every change waits for a restart: `module-comparison` when module caches cannot be inspected or their files
   * compared, even when no URLs are known; `package-moved` when the runtime resolution cannot publish a moved package.
   */
  restartReason?: 'module-comparison' | 'package-moved'
}
```

```ts type-equiv
/** A changed module that loads only after a restart. */
interface PendingModule {
  url: string
  /**
   * `host-module`: the process entry point's static graph imports it. `unmanaged-plugin`: it is imported by a plugin
   * that runs outside a traversable Loader entry. `module-comparison`: loaded modules could not be compared with disk.
   */
  reason: 'host-module' | 'unmanaged-plugin' | 'module-comparison'
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxconfigeditor--configeditor"></a>

### `ctx.configEditor` — `ConfigEditor`

Persist complete raw configs and profile rows, and apply them through the normal Loader path.

```ts cordis-catalog
/** Addressable profile rows; nested Includes have independent configuration ownership.
 * @returns Active entries with unique profile patch ids.
 */
entries(): Entry[]

/** Read inherited and explicit profile values for the active entries.
 * @returns Detached layer values alongside their Loader entries. `inserted` marks a row that an `insert` item of
 * the profile patch lists directly; `remove()` accepts only such a row.
 */
configuration(): Array<{ entry: Entry; inherited: Record<string, unknown>; override: Record<string, unknown>; inserted: boolean }>

/** Validate, persist, and reconcile a plugin's next config; ordinary fields keep normal lifecycle rules.
 * @param entry Current Loader entry, also used to detect replacement during the write.
 * @param change Derive a raw config from the current entry and its inherited layer.
 * @returns Fulfillment after Loader reconciliation completes.
 */
async edit( entry: Entry, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>, ): Promise<void>

/** Persist and reconcile a row's next config whether or not its plugin runs. An active plugin validates the config
 * as {@link edit} requires. A row that is switched off or failed stores the config as given, and its plugin
 * validates it when the row next starts. A row that is switched on must be active after the reconciliation, so a
 * row that fails again, or that waits for a service, rejects the write.
 * @param entry Current Loader entry, also used to detect replacement during the write.
 * @param change Derive a raw config from the current entry and its inherited layer.
 * @returns Fulfillment after Loader reconciliation completes.
 * @throws When the entry is gone, an active plugin rejects the config, a higher layer overrides the stored config, or
 * a row that is switched on does not start. In the last case the file gets its prior content back, and the Loader is
 * reconciled with the prior patches.
 */
async editRow( entry: Entry, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>, ): Promise<void>

/** Add a row at the end of the profile patch, where no existing profile patch item applies to it, and start it.
 * @param row Row id, module name of the row's plugin, and the row's complete raw config.
 * @returns Fulfillment after Loader reconciliation completes with the row active, or switched off by a higher layer.
 * @throws When a row of the composed profile uses the id, a higher layer overrides the stored config, or the row does
 * not start. In the last case the file gets its prior content back, and the Loader is reconciled with the prior
 * patches.
 */
async insert(row: { id: string; name: string; config: Record<string, unknown> }): Promise<void>

/** Remove a row that an `insert` item of the profile patch lists directly, together with the profile patch's
 * override items for that row.
 * @param entry Current Loader entry of the row.
 * @returns Fulfillment after Loader reconciliation completes.
 * @throws When the entry is gone, or no `insert` item of the profile patch lists the row: a bundle or a higher
 * layer adds it. After a rejected reconciliation the file gets its prior content back, and the Loader is reconciled
 * with the prior patches.
 */
async remove(entry: Entry): Promise<void>
```

Source: [`packages/boot/config-editor/src/index.ts`](../../packages/boot/config-editor/src/index.ts)

<a id="ctxhmr--hmr"></a>

### `ctx.hmr` — `Hmr`

Hot reload service with Cordis-compatible module configuration and events.

```ts cordis-catalog
/** Serialize a caller-owned mutation with all automatic reload paths.
 * @param operation Work that must not overlap module or configuration replacement.
 * @returns The operation result after its asynchronous work completes.
 */
runExclusive<T>(operation: () => Promise<T>): Promise<T>

/** Watch a configuration path through the same queue as module replacement.
 * @param filename Absolute path, which may not exist yet.
 * @param refresh Rebuilds configuration from its current files and awaits Loader completion.
 * @returns Disposer closing this registration and waiting for its pending refresh.
 */
async watchConfig(filename: string, refresh: () => Promise<void>): Promise<() => Promise<void>>

/** Read direct module dependency URLs from the active Node loader.
 * @param url Module URL.
 * @returns Linked module URLs, or an empty list for an uncached module.
 */
async getLinked(url: string): Promise<string[]>

/**
 * Recompose the profile from its manifest and patch files, replacing running plugins whose loaded files below the
 * profile directory or its linked package targets changed on disk, and publishing its runtime resolution. Changed
 * modules are evicted and the Loader entries running them stop; app-boot's {@link recomposeProfile} then publishes the
 * resolution, applies the generation, starts the stopped entries with the current files and configuration,
 * imports entries whose import failed again, and judges activation. Afterwards the modules below the mappings the
 * recomposition dropped are evicted, so a removed or deselected package is imported afresh when it returns. Callers run
 * inside {@link runExclusive}.
 * @param requiredIds Entry ids whose inactive state is reported as a failure even when it predates this call.
 * @returns Inactive-entry diagnostics, the changed modules that load after a restart, and a profile-wide restart reason.
 * @throws The patch read, publication, preparation, apply, or activation failure of the recomposition, including a
 * replacement plugin that fails to load or start, whose previous code no longer runs.
 */
async reconcileProfile(requiredIds: readonly string[] = []): Promise<ProfileReconciliation>
```

Source: [`packages/boot/hmr/src/index.ts`](../../packages/boot/hmr/src/index.ts)

<a id="ctxprofilecontext--profilecontext"></a>

### `ctx.profileContext` — `ProfileContext`

Current profile facts; scheduling and mutation belong to their callers.

Source: [`packages/boot/app-boot/src/profile-context.ts`](../../packages/boot/app-boot/src/profile-context.ts)

<a id="app-boot-events"></a>

### `app-boot/*` events

<a id="app-bootconfig-reload--emit"></a>

#### `app-boot/config-reload` — emit

Profile patches were reconciled into the running Loader tree: every entry update settled and no new inactive entry was introduced. Carries no diff; listeners re-read Loader entries.

```ts cordis-catalog
/**
 * Profile patches were reconciled into the running Loader tree: every entry update settled and no new
 * inactive entry was introduced. Carries no diff; listeners re-read Loader entries.
 * @mode emit
 */
'app-boot/config-reload'(): void
```

Source: [`packages/boot/app-boot/src/index.ts`](../../packages/boot/app-boot/src/index.ts)

<a id="hmr-events"></a>

### `hmr/*` events

<a id="hmrchange--emit"></a>

#### `hmr/change` — emit

A watched file has no module or configuration handler.

```ts cordis-catalog
/** A watched file has no module or configuration handler.
 * @mode emit
 * @param url Canonical file URL.
 */
'hmr/change'(url: string): void
```

Source: [`packages/boot/hmr/src/index.ts`](../../packages/boot/hmr/src/index.ts)

<a id="hmrreload--emit"></a>

#### `hmr/reload` — emit

Module replacements have finished loading.

```ts cordis-catalog
/** Module replacements have finished loading.
 * @mode emit
 * @param reloads Replaced plugins and their module locations.
 */
'hmr/reload'(reloads: Map<Plugin, Reload>): void
```

Source: [`packages/boot/hmr/src/index.ts`](../../packages/boot/hmr/src/index.ts)
<!-- END GENERATED cordis-surface -->
