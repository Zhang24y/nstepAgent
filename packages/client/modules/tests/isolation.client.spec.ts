// @vitest-environment jsdom
/** Isolation modes: boot-wire validation, rejected script isolation, and style flags on module records. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { apply, createClientModuleSystem, parseBootManifest } from '../src/client/index.ts'
import type {
  ClientBundleRegistration, ClientModuleLoaderTarget, WebBootEntry, WebBootGraph,
} from '../src/client/index.ts'

const MODULES_ID = '@deepseek-ai/dsh-client-modules'
const BATCH_URL = 'plugins/batch'

type Bundle = ClientBundleRegistration['factory'] & Pick<ClientBundleRegistration, 'meta'>

const url = (id: string, rev = '0'): string => `plugins/??${id}/client.js&rev=${rev}`
const entry = (id: string, extra: Partial<WebBootEntry> = {}): WebBootEntry => ({ id, url: url(id, extra.rev), rev: '0', ...extra })

/** Graph whose single application batch holds every entry. */
function graph(entries: readonly WebBootEntry[], rev = 'graph'): WebBootGraph {
  return {
    rev, entries: [...entries],
    batches: entries.length === 0 ? []
      : [{ phase: 'application', url: BATCH_URL, rev: 'batch', entries: entries.map(row => row.id) }],
  }
}

/** Ids a fixture script registers: a batch registers its members, a one-resource URL its package. */
function scriptIds(scriptUrl: string, entries: readonly WebBootEntry[]): { ids: string[]; chunk?: string } {
  if (scriptUrl === BATCH_URL) return { ids: graph(entries).batches[0]?.entries ?? [] }
  const chunk = /^plugins\/(.+)\/(client\.[^/?]+\.js)\?rev=/.exec(scriptUrl)
  if (chunk !== null) return { ids: [chunk[1]!], chunk: chunk[2]! }
  return { ids: [scriptUrl.split('??')[1]!.split('/client.js')[0]!] }
}

function deliver(
  facade: ClientModuleLoaderTarget,
  scriptUrl: string,
  entries: readonly WebBootEntry[],
  bundles: Record<string, Bundle>,
): void {
  const { ids, chunk } = scriptIds(scriptUrl, entries)
  for (const id of ids) {
    const bundle = bundles[chunk === undefined ? id : `${id}/${chunk}`]
    if (bundle) {
      facade.load({
        id, ...(chunk === undefined ? {} : { chunk }), factory: bundle, ...bundle.meta && { meta: bundle.meta },
      })
    }
  }
}

/** Module system over scripted bundles; its transport records each URL, may hold it, then registers the fixtures. */
function system(
  entries: WebBootEntry[], bundles: Record<string, Bundle>, staticModules: ClientBundleRegistration[] = [],
  transport?: (scriptUrl: string) => Promise<void>,
) {
  const main: string[] = []
  const target: ClientModuleLoaderTarget = {
    mode: 'queue', pendingQueue: [], load: () => {},
    create: options => createClientModuleSystem(target, { id: MODULES_ID, exports: { inject: ['loader'], apply } }, options),
  }
  const modules = target.create({
    boot: graph(entries), staticModules,
    loadBundle: async (scriptUrl) => {
      main.push(scriptUrl)
      await Promise.resolve()
      await transport?.(scriptUrl)
      deliver(target, scriptUrl, entries, bundles)
    },
  })
  return { modules, main, target }
}

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.restoreAllMocks()
})

describe('boot wire isolation', () => {
  it('decodes a wire style mode into the style flag and batches every entry', () => {
    const wire = graph([entry('plain'), entry('styled', { isolation: 'style' })])
    const manifest = parseBootManifest(wire)
    expect(manifest.modules.map(row => [row.id, row.isolation, row.initialUrl])).toEqual([
      ['plain', { style: false }, BATCH_URL],
      ['styled', { style: true }, BATCH_URL],
    ])
  })

  it('treats an explicit null on the wire like an omitted isolation mode', () => {
    const wire = graph([entry('plain')])
    const decoded = parseBootManifest({ ...wire, entries: [{ ...entry('plain'), isolation: null }] })
    expect(decoded).toEqual(parseBootManifest(wire))
  })

  it.each(['script', 'scriptandstyle'])('rejects wire mode %s because script isolation is not available', (mode) => {
    const subject = 'client-modules: boot manifest entry "bad" isolation is '
    expect(() => parseBootManifest({ rev: 'g', entries: [{ ...entry('bad'), isolation: mode }], batches: [] }))
      .toThrow(`${subject}${JSON.stringify(mode)}: script isolation is not available; use "style" to scope stylesheets`)
  })

  it.each([
    { mode: 'shadow' }, { mode: 'toString' }, { mode: { script: true, style: false } }, { mode: ['script'] },
  ])('rejects invalid wire isolation $mode', ({ mode }) => {
    expect(() => parseBootManifest({ rev: 'g', entries: [{ ...entry('bad'), isolation: mode }], batches: [] }))
      .toThrow(`client-modules: boot manifest entry "bad" isolation must be "style", received ${JSON.stringify(mode)}`)
  })

  it('carries the package style flag on entry and chunk records, but never on the bootstrap or shell seeds', async () => {
    const pkg = '@example/client'
    const styled = { isolation: 'style' } as const
    const { modules, target } = system([entry(pkg, styled), entry(MODULES_ID, styled), entry('shell-library', styled)],
      {}, [{ id: 'shell-library', factory: () => ({}) }])
    onTestFinished(() => modules.dispose())
    target.load({ id: pkg, factory: require => ({ open: () => require.async('./client.lazy.js') }) })
    target.load({ id: pkg, chunk: 'client.lazy.js', factory: () => ({}) })
    const plugin = await modules.import(`${pkg}/client`) as { open(): Promise<unknown> }
    await plugin.open()
    await modules.import('shell-library')
    for (const id of [pkg, `${pkg}/client.lazy.js`]) {
      expect(modules.loadCache.get(id)).toMatchObject({ ownerId: pkg, isolation: { style: true } })
    }
    for (const id of [MODULES_ID, 'shell-library']) {
      expect(modules.loadCache.get(id)?.isolation).toEqual({ style: false })
    }
  })
})

async function start(modules: ReturnType<typeof system>['modules'], ctx = new Context()) {
  contexts.push(ctx)
  await ctx.plugin(Loader)
  ctx.loader.internal = modules as never
  const settling = vi.spyOn(ctx.loader, 'await')
  await modules.entries.start(ctx.loader, modules.manifest)
  return settling
}

/** Page Loader over scripted bundles. */
async function page(
  initial: WebBootEntry[],
  bundles: Record<string, Bundle>,
  transport?: (scriptUrl: string) => Promise<void>,
) {
  const { modules, main, target } = system(initial, bundles, [], transport)
  onTestFinished(() => modules.dispose())
  const settling = await start(modules)
  return {
    modules, main, target, settling,
    sync: (entries: WebBootEntry[], rev: string) => modules.entries.sync(graph(entries, rev)),
  }
}

/** Plugin bundle recording each activation and teardown. */
const mounting = (mounted: string[], name: string): Bundle => () => ({
  apply(ctx: Context) {
    ctx.effect(() => {
      mounted.push(`+${name}`)
      return () => { mounted.push(`-${name}`) }
    })
  },
})

describe('entry startup', () => {
  it('creates every entry together and settles the Loader once', async () => {
    const mounted: string[] = []
    const b = await page([entry('a'), entry('b')], { a: mounting(mounted, 'a'), b: mounting(mounted, 'b') })
    expect(mounted.sort()).toEqual(['+a', '+b'])
    expect(b.settling).toHaveBeenCalledTimes(1)
  })
})

describe('style flags across graph updates', () => {
  it('keeps loaded records unchanged until replacement and gives late chunks the replacement’s flags', async () => {
    const bundles: Record<string, Bundle> = {
      a: require => ({ apply() {}, details: () => require.async('./client.details.js') }),
      b: () => ({ apply() {} }),
      'a/client.details.js': () => ({}),
    }
    const bench = await page([entry('a'), entry('b', { isolation: 'style' })], bundles)
    const first = bench.modules.loadCache.get('a')
    const styled = bench.modules.loadCache.get('b')
    await bench.sync([entry('a', { isolation: 'style' }), entry('b')], 'flipped')
    expect(bench.modules.loadCache.get('a')).toBe(first)
    expect(bench.modules.loadCache.get('b')).toBe(styled)
    expect(first?.isolation).toEqual({ style: false })
    expect(styled?.isolation).toEqual({ style: true })
    await bench.modules.entries.reload('a', '1')
    expect(bench.modules.loadCache.get('a')).not.toBe(first)
    const reloaded = await bench.modules.import('a') as { details(): Promise<unknown> }
    await reloaded.details()
    const chunk = bench.modules.loadCache.get('a/client.details.js')!
    expect(chunk.ownerId).toBe('a')
    expect(chunk.isolation).toEqual({ style: true })
    expect(bench.modules.loadCache.get('a')?.isolation).toEqual(chunk.isolation)
  })

  it.each([false, true])('loads a package with the latest queued graph’s style flag (styled: %s)', async (styled) => {
    const mounted: string[] = []
    const bench = await page([], { a: mounting(mounted, 'a') })
    const rows = (style: boolean) => [entry('a', style ? { isolation: 'style' } : {})]
    const adding = bench.sync(rows(styled), 'added')
    const flipping = bench.sync(rows(!styled), 'changed')
    await Promise.all([adding, flipping])
    expect(mounted).toEqual(['+a'])
    expect(bench.modules.loadCache.get('a')?.isolation).toEqual({ style: !styled })
  })

  it('rejects a dependency import whose package is removed while its script is in flight, and records no error', async () => {
    const mounted: string[] = []
    const offline = new Error('download failed')
    const held = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const transports: Array<'deliver' | 'fail' | 'hold'> = ['deliver', 'fail', 'fail', 'hold']
    let importA!: () => Promise<unknown>
    const bench = await page([entry('a'), entry('consumer', { external: ['a'] })], {
      a: mounting(mounted, 'a'),
      consumer: (require) => {
        importA = () => require.async('a')
        return mounting(mounted, 'consumer')(require)
      },
    }, async () => {
      // The entry arrives, the rebuilt bundle fails on both attempts, and the next transport waits for its release.
      const transport = transports.shift()
      if (transport === 'deliver') return
      if (transport === 'fail') throw offline
      if (transport !== 'hold') throw new Error('unexpected script transport')
      held.resolve(undefined)
      await release.promise
      throw offline
    })

    await expect(bench.modules.entries.reload('a', '1')).rejects.toThrow('download failed')
    const pending = importA().catch((error: unknown) => error)
    await held.promise
    await bench.sync([], 'removed')
    release.resolve(undefined)

    expect(await pending).toMatchObject({ message: 'client-modules: package "a" was removed before its script could load' })
    expect(mounted.sort()).toEqual(['+a', '+consumer', '-a', '-consumer'])
    expect(bench.modules.importError('a')).toBeUndefined()
    expect([...bench.modules.activeRecords()].filter(record => ['a', 'consumer'].includes(record.ownerId))).toEqual([])
  })
})
