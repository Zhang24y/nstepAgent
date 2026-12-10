/** Source, installation, and composition regressions for default-product isolation. */

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { verifyDefaultProductIsolation } from './verify-default-product-isolation.ts'
import { writeFixtureFile as write } from './fixture-file.ts'

const roots: string[] = []
/** A `@deepseek-ai/dsh-*` name that owns no workspace package: every reference to it is a violation. */
const absent = '@deepseek-ai/dsh-absent-feature'
const unknownPackage = `unknown workspace package ${absent}`
const core = '@deepseek-ai/dsh-core'
const base = '@deepseek-ai/dsh-base'
const profile = 'packages/util/official-bundles/src/bundles.ts'
const preset = 'packages/bundle/nstep-app/presets/nstep.patch.yml'
const patch = 'packages/bundle/base/cordis.patch.yml'

function manifest(root: string, path: string, fields: Record<string, unknown>): void {
  const existing = JSON.parse(readFileSync(join(root, path), 'utf8')) as Record<string, unknown>
  write(root, path, { ...existing, ...fields })
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh.default-isolation-'))
  roots.push(root)
  write(root, 'apps/cli/package.json', { name: '@deepseek-ai/dsh', dependencies: { [core]: 'workspace:^' } })
  write(root, 'apps/cli/src/bin.ts', 'export {}\n')
  write(root, 'apps/web/package.json', { name: '@deepseek-ai/dsh-web-frontend' })
  write(root, 'apps/web/index.html', '<script type="module" src="/src/main.ts"></script>')
  write(root, 'apps/web/src/main.ts', 'export {}\n')
  write(root, 'packages/core/core/package.json', { name: core })
  write(root, 'packages/core/core/src/index.ts', 'export {}\n')
  write(root, 'packages/bundle/base/package.json', { name: base, dsh: { bundle: { patch: './cordis.patch.yml' } } })
  write(root, patch, [{ insert: [{ name: core }] }])
  write(root, preset, [{ insert: [{ name: '@deepseek-ai/dsh-agent-preset', config: { id: 'standard', plugins: [{ name: core }] } }] }])
  write(root, 'packages/preset/agent-preset/package.json', { name: '@deepseek-ai/dsh-agent-preset' })
  write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}'] } }\n`
    + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`)
  return root
}

function failuresOf(root: string): string {
  return verifyDefaultProductIsolation(root).failures.join('\n')
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('default product isolation', () => {
  it.each(['@deepseek-ai/libreoffice-kit'])(
    'accepts independently published %s but rejects unknown workspace packages', (name) => {
      const root = fixture()
      const file = 'packages/core/core/package.json'
      write(root, 'packages/core/core/src/index.ts', `import '${name}'\n`)
      manifest(root, file, { dependencies: { [name]: '0.0.1' } })
      expect(verifyDefaultProductIsolation(root).failures).toEqual([])
      manifest(root, file, { dependencies: { [`${name}-unknown`]: '0.0.1' } })
      expect(failuresOf(root)).toContain('unknown workspace package')
    },
  )

  it.each(['wasm', 'darwin-arm64', 'darwin-x64', 'win32-arm64', 'win32-x64'])(
    'rejects a direct dependency on the %s engine', (engine) => {
      const root = fixture()
      const name = `@deepseek-ai/libreoffice-kit-${engine}`
      manifest(root, 'packages/core/core/package.json', { dependencies: { [name]: '0.0.1' } })
      expect(failuresOf(root)).toContain(`unknown workspace package ${name}`)
    },
  )

  it('ignores development dependencies, type imports, and Web files the default entry does not reach', () => {
    const root = fixture()
    manifest(root, 'apps/cli/package.json', { devDependencies: { [absent]: 'workspace:^' } })
    write(root, 'apps/cli/src/bin.ts', `import type { Options } from '${absent}'\nexport type { Options }\n`)
    write(root, 'apps/web/src/preview.ts', `import '${absent}'\n`)

    expect(verifyDefaultProductIsolation(root)).toMatchObject({ failures: [], packageCount: 5, configCount: 2 })
  })

  it('ignores dependency trees and directories whose names end in a source extension', () => {
    const root = fixture()
    mkdirSync(join(root, 'apps/web/src/vendor.js'), { recursive: true })
    write(root, 'apps/web/src/node_modules/vendor/index.js', `import '${absent}'\n`)

    expect(verifyDefaultProductIsolation(root).failures).toEqual([])
  })

  it.each([true, false])('ships an optional bundle switched off with legacy icon=%s', (legacy) => {
    const root = fixture()
    const layer = '@deepseek-ai/dsh-feature-layer'
    write(root, 'packages/bundle/feature/package.json', {
      name: layer, ...legacy ? { icon: './icon.svg' } : {},
      exports: { ...legacy ? {} : { './icon': './icon.svg' }, './locale/*.json': './locale/*.json' },
      dependencies: { [core]: 'workspace:^' }, dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    write(root, 'packages/bundle/feature/cordis.patch.yml', [{ insert: [{ name: core }] }])
    manifest(root, 'apps/cli/package.json', { dependencies: { [core]: 'workspace:^', [layer]: 'workspace:^' } })
    write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}'] } }\n`
      + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`
      + `export const OPTIONAL_BUNDLES = ['${layer}']\n`)
    expect(verifyDefaultProductIsolation(root)).toMatchObject({ failures: [], packageCount: 6 })

    write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}', '${layer}'] } }\n`
      + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`
      + `export const OPTIONAL_BUNDLES = ['${layer}']\n`)
    expect(failuresOf(root)).toContain(`optional bundle ${layer} must not be a default bundle`)
  })

  it.each(['dependencies', 'source', 'patch'])(
    'checks an optional bundle for an unknown workspace package in its %s',
    (kind) => {
      const root = fixture()
      const layer = '@deepseek-ai/dsh-optional-layer'
      write(root, 'packages/bundle/optional-layer/package.json', {
        name: layer, icon: './icon.svg', exports: { './locale/*.json': './locale/*.json' },
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      })
      write(root, 'packages/bundle/optional-layer/src/index.ts', 'export {}')
      write(root, 'packages/bundle/optional-layer/cordis.patch.yml', [])
      manifest(root, 'apps/cli/package.json', { dependencies: { [core]: 'workspace:*', [layer]: 'workspace:*' } })
      write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}'] } }\n`
        + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\nexport const OPTIONAL_BUNDLES = ['${layer}']\n`)
      expect(verifyDefaultProductIsolation(root).failures).toEqual([])
      if (kind === 'dependencies') {
        manifest(root, 'packages/bundle/optional-layer/package.json', { dependencies: { [absent]: 'workspace:*' } })
      } else if (kind === 'source') {
        write(root, 'packages/bundle/optional-layer/src/index.ts', `import '${absent}'`)
      } else {
        write(root, 'packages/bundle/optional-layer/cordis.patch.yml',
          [{ preset: 'preset-standard', insert: [{ name: absent }] }])
      }
      expect(failuresOf(root)).toContain(unknownPackage)
    },
  )

  it('requires each optional bundle to be a runtime dependency that declares a bundle patch, an icon, and locale metadata', () => {
    const root = fixture()
    write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}'] } }\n`
      + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`
      + `export const OPTIONAL_BUNDLES = ['${absent}']\n`)
    const failures = failuresOf(root)
    expect(failures).toContain(`optional bundle ${absent} must be a runtime dependency of apps/cli`)
    expect(failures).toContain(`optional bundle ${absent} must declare dsh.bundle.patch`)
    expect(failures).toContain(`optional bundle ${absent} must declare icon or export ./icon`)
    expect(failures).toContain(`optional bundle ${absent} must export ./locale/*.json display metadata`)

    // A runtime dependency of the installation is checked whether or not a list names it.
    write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}'] } }\n`
      + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`)
    manifest(root, 'apps/cli/package.json', { dependencies: { [core]: 'workspace:^', [absent]: 'workspace:^' } })
    expect(failuresOf(root)).toContain(`@deepseek-ai/dsh dependencies: ${unknownPackage}`)
  })

  it.each(['dependencies', 'optionalDependencies', 'peerDependencies'])(
    'rejects a transitive unknown workspace package in %s',
    (section) => {
      const root = fixture()
      manifest(root, 'packages/core/core/package.json', { [section]: { [absent]: 'workspace:^' } })

      expect(failuresOf(root)).toContain(`${core} ${section}: ${unknownPackage}`)
    },
  )

  it.each([`npm:${absent}@1.0.0`, `workspace:${absent}@*`])('rejects a dependency alias targeting %s', (range) => {
    const root = fixture()
    manifest(root, 'packages/core/core/package.json', { dependencies: { safe: range } })

    expect(failuresOf(root)).toContain(`dependencies: ${unknownPackage}`)
  })

  it('rejects an unknown workspace name and ignores a dependency outside the dsh scope', () => {
    const root = fixture()
    manifest(root, 'apps/cli/package.json', { dependencies: { [absent]: '*', '@fixture/innocent': '*' } })

    const failures = failuresOf(root)
    expect(failures).toContain(`@deepseek-ai/dsh dependencies: ${unknownPackage}`)
    expect(failures).not.toContain('@fixture/innocent')
  })

  it('follows private application intermediaries and terminates cycles', () => {
    const root = fixture()
    write(root, 'apps/desktop/package.json', { name: '@fixture/desktop', private: true,
      dependencies: { [core]: '*', [absent]: '*' } })
    manifest(root, 'packages/core/core/package.json', { peerDependencies: { '@fixture/desktop': '*' } })

    expect(failuresOf(root)).toContain(`@fixture/desktop dependencies: ${unknownPackage}`)
  })

  it.each([
    `import '${absent}'`,
    `export * from '${absent}'`,
    `await import('${absent}/client')`,
    `const x = require('${absent}')`,
  ])('rejects runtime source reference %s', (source) => {
    const root = fixture()
    write(root, 'apps/cli/src/bin.ts', source)

    expect(failuresOf(root)).toContain('apps/cli/src/bin.ts: unknown workspace package')
  })

  it.each([
    "import './preview.ts'", "import './preview.ts?worker'", "new Worker(new URL('./preview.ts', import.meta.url))",
  ])('rejects default Web entry reaching preview via %s', (source) => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', source)
    write(root, 'apps/web/src/preview.ts', `import '${absent}'\n`)

    expect(failuresOf(root)).toContain(`apps/web/src/preview.ts: ${unknownPackage}`)
  })

  it.each([
    "import '/src/preview.ts'",
    "export * from '/src/preview.ts'",
    "await import('/src/preview.ts')",
    "new Worker(new URL('/src/preview.ts', import.meta.url))",
  ])('follows Web-root runtime reference %s', (source) => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', source)
    write(root, 'apps/web/src/preview.ts', `import '${absent}'\n`)

    expect(failuresOf(root)).toContain(`apps/web/src/preview.ts: ${unknownPackage}`)
  })

  it('does not follow type-only Web-root references', () => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', "import type { Value } from '/src/preview.ts'\nexport type { Value } from '/src/preview.ts'\n")
    write(root, 'apps/web/src/preview.ts', `import '${absent}'\n`)

    expect(verifyDefaultProductIsolation(root).failures).toEqual([])
  })

  it.each(['.js', '.jsx', '.mjs', '.ts', '.tsx', '.mts'])('follows extensionless Web imports to %s in a dotted checkout', (extension) => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', "import './preview'\n")
    write(root, `apps/web/src/preview${extension}`, `import '${absent}'\n`)

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it.each(['.js', '.jsx', '.mjs'])('follows Web directory imports to index%s', (extension) => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', "import './preview'\n")
    write(root, `apps/web/src/preview/index${extension}`, `import '${absent}'\n`)

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it.each([['.mjs', '.mts'], ['.cjs', '.cts']])('follows %s runtime requests to their %s source', (request, source) => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', `import './preview${request}'\n`)
    write(root, `apps/web/src/preview${source}`, `import '${absent}'\n`)

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it('follows a Web directory import whose directory name contains a dot', () => {
    const root = fixture()
    write(root, 'apps/web/src/main.ts', "import './preview.v1'\n")
    write(root, 'apps/web/src/preview.v1/index.js', `import '${absent}'\n`)

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it.each([
    [{ name: absent, disabled: true }],
    [{ group: true, config: [{ name: absent }] }],
    [{ insert: [{ name: absent }] }],
    [{ name: '@deepseek-ai/cordis-plugin-group', config: [{ name: absent }] }],
    [{ name: '@deepseek-ai/cordis-plugin-include', config: { patches: [{ insert: [{ name: absent }] }] } }],
  ].map(entries => ({ entries })))('rejects a plugin row naming an unknown workspace package in $entries',
    ({ entries }) => {
      const root = fixture()
      write(root, patch, entries)

      expect(failuresOf(root)).toContain(unknownPackage)
    })

  it('follows Include files while ignoring ordinary plugin config data', () => {
    const root = fixture()
    write(root, patch, [{ insert: [{ name: core, config: { name: absent, insert: [{ name: absent }] } }] }])
    expect(verifyDefaultProductIsolation(root).failures).toEqual([])
    write(root, patch, [{ name: '@deepseek-ai/cordis-plugin-include', config: { path: './nested.yml' } }])
    write(root, 'packages/bundle/base/nested.yml', [{ name: absent }])
    expect(failuresOf(root)).toContain(`packages/bundle/base/nested.yml: ${unknownPackage}`)
  })

  it.each([false, true])('checks Include.initial when its file exists: %s', (existing) => {
    const root = fixture()
    const included = join(root, 'included.yml')
    if (existing) write(root, 'included.yml', [{ name: core }])
    write(root, patch, [{ insert: [{ name: 'cordis:include', config: {
      path: pathToFileURL(included).href,
      initial: [{ name: absent }],
    } }] }])

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it('accepts a missing Include file initialized with stable entries and applies its patches', () => {
    const root = fixture()
    write(root, patch, [{ insert: [{ name: 'cordis:include', config: {
      path: pathToFileURL(join(root, 'included.yml')).href,
      initial: [{ id: 'feature', group: true, config: [{ name: core }] }],
    } }] }])
    expect(verifyDefaultProductIsolation(root).failures).toEqual([])
    write(root, patch, [{ insert: [{ name: 'cordis:include', config: {
      path: pathToFileURL(join(root, 'included.yml')).href,
      initial: [{ id: 'feature', group: true, config: [{ name: core }] }],
      patches: [{ id: 'feature', config: [{ name: absent }] }],
    } }] }])
    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it('rejects an Include.initial tree that includes its own generated file', () => {
    const root = fixture()
    const path = pathToFileURL(join(root, 'included.yml')).href
    write(root, patch, [{ insert: [{ name: 'cordis:include', config: {
      path, initial: [{ name: 'cordis:include', config: { path } }],
    } }] }])

    expect(failuresOf(root)).toContain('cyclic Include path included.yml')
  })

  it('checks default profile bundle names and declared config trees', () => {
    const root = fixture()
    write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${absent}'] } }\n`
      + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`)
    manifest(root, 'apps/cli/package.json', { dsh: { configTrees: [{ path: './config' }] } })
    write(root, 'apps/cli/config/extra.cordis.yml', [{ name: absent }])
    const failures = failuresOf(root)
    expect(failures).toContain(`${profile}: ${unknownPackage}`)
    expect(failures).toContain('apps/cli/config/extra.cordis.yml')
  })

  it.each([false, true])('rejects a declared config tree without composition files when its directory exists: %s', (existing) => {
    const root = fixture()
    manifest(root, 'apps/cli/package.json', { dsh: { configTrees: [{ path: './config' }] } })
    if (existing) write(root, 'apps/cli/config/README.i18n.yaml', 'en: test\n')

    expect(failuresOf(root)).toContain('apps/cli/config')
  })

  it('does not classify ordinary YAML as a Cordis config because of an ancestor directory name', () => {
    const root = fixture()
    write(root, 'packages/core/core/src/cordis/index.ts', "new URL('./ordinary.yml', import.meta.url)\n")
    write(root, 'packages/core/core/src/cordis/ordinary.yml', 'ordinary: data\n')

    expect(verifyDefaultProductIsolation(root).failures).toEqual([])
  })

  it('checks desktop configuration reached through a source URL', () => {
    const root = fixture()
    write(root, 'apps/desktop-host/package.json', { name: '@fixture/desktop-host', private: true })
    write(root, 'apps/desktop-host/src/index.ts', "new URL('../config/desktop.cordis.patch.yml', import.meta.url)")
    write(root, 'apps/desktop-host/config/desktop.cordis.patch.yml', [{ insert: [{ name: absent }] }])

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it('checks group contents after an id-only patch changes the composed Web tree', () => {
    const root = fixture()
    const web = '@deepseek-ai/dsh-web-app'
    write(root, 'packages/bundle/web-app/package.json', { name: web, dsh: { bundle: { patch: './cordis.patch.yml' } } })
    write(root, patch, [{ insert: [{ id: 'feature-group', group: true, config: [{ name: core }] }] }])
    write(root, 'packages/bundle/web-app/cordis.patch.yml', [
      { id: 'feature-group', config: [{ name: absent }] },
    ])
    write(root, profile, `export const PROFILE_TEMPLATES = { nstep: { bundles: ['${base}', '${web}'] } }\n`
      + `export const DEFAULT_PROFILE_BUNDLES = ['${base}']\n`)

    expect(failuresOf(root)).toContain(`${profile}: ${unknownPackage}`)
  })

  it('composes Include patches before checking their effective plugin rows', () => {
    const root = fixture()
    const included = join(root, 'included tree', 'cordis.yml')
    write(root, 'included tree/cordis.yml', [{ id: 'feature-group', group: true, config: [{ name: core }] }])
    write(root, patch, [{ insert: [{ name: 'cordis:include', config: {
      path: pathToFileURL(included).href,
      patches: [{ id: 'feature-group', config: [{ name: absent }] }],
    } }] }])

    expect(failuresOf(root)).toContain(`included tree/cordis.yml: ${unknownPackage}`)
  })

  it('checks the replacement Include path after an id-only Web patch', () => {
    const root = fixture()
    write(root, 'original.yml', [{ name: core }])
    write(root, 'replacement.yml', [{ name: absent }])
    write(root, patch, [
      { insert: [{ id: 'feature-include', name: 'cordis:include', config: { path: pathToFileURL(join(root, 'original.yml')).href } }] },
      { id: 'feature-include', config: { path: pathToFileURL(join(root, 'replacement.yml')).href } },
    ])

    expect(failuresOf(root)).toContain(`replacement.yml: ${unknownPackage}`)
  })

  it('reports an empty effective Web tree even when the raw patch names a package', () => {
    const root = fixture()
    write(root, patch, [{ id: 'missing-target', name: core }])

    expect(verifyDefaultProductIsolation(root).failures).toContain(`${profile}: composed Web profile contains no plugins`)
  })

  it('checks installation-owned profile tuples as well as new-profile defaults', () => {
    const root = fixture()
    const source = readFileSync(join(root, profile), 'utf8')
    write(root, profile, `${source}\nconst INSTALLATION_OWNED_PROFILE_TUPLES = { headless: ['${absent}'] }\n`)

    expect(failuresOf(root)).toContain(`${profile}: ${unknownPackage}`)
  })

  it('checks inline modules alongside the default Web script', () => {
    const root = fixture()
    write(root, 'apps/web/index.html', '<script type="module" src="/src/main.ts"></script>'
      + `<script type="module">import '${absent}'</script>`)

    expect(failuresOf(root)).toContain(unknownPackage)
  })

  it.each(['apps/cli/package.json', 'apps/web/index.html', preset])(
    'fails closed when required input %s is missing',
    (path) => {
      const root = fixture()
      rmSync(join(root, path))
      expect(verifyDefaultProductIsolation(root).failures.length).toBeGreaterThan(0)
    },
  )

  it.each([
    '',
    'export const PROFILE_TEMPLATES = {}; export const DEFAULT_PROFILE_BUNDLES = []',
    'export const PROFILE_TEMPLATES = computedProfiles(); export const DEFAULT_PROFILE_BUNDLES = []',
  ])('rejects absent, empty, or uninspectable default profile definitions', (source) => {
    const root = fixture()
    write(root, profile, source)
    expect(() => verifyDefaultProductIsolation(root)).toThrow(`${profile}: `)
  })
})
