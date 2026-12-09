/** Installed profile dependencies and bundle-list updates. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readProfilePlugins, writeProfileBundles, type ProfilePluginLocation } from '../src/profile-plugins.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function writeManifest(dir: string, value: unknown): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(value))
}

function fixture(): ProfilePluginLocation {
  const root = mkdtempSync(join(tmpdir(), 'dsh-profile-plugins-'))
  roots.push(root)
  const profileDir = join(root, 'profile')
  const installAnchor = join(root, 'runtime', 'package.json')
  writeManifest(dirname(installAnchor), { name: 'fixture-runtime' })
  writeManifest(profileDir, {})
  return { binName: 'test', profileDir, installAnchor }
}

function installed(location: ProfilePluginLocation, name: string, bundle = true): void {
  writeManifest(join(location.profileDir, 'node_modules', name), {
    name, version: '1.0.0', ...(bundle ? { dsh: { bundle: { patch: 'unbuilt.yml' } } } : {}),
  })
}

describe('profile plugin inventory', () => {
  it('uses dependency alias keys, installed versions, and the loader installation precedence', () => {
    const location = fixture()
    writeManifest(location.profileDir, {
      dependencies: { alias: 'file:../local-package', shared: '^2', library: '^1', missing: 'git+example', unversioned: 'file:../unversioned' },
      dsh: { profile: { bundles: ['shared', 'alias'] } },
    })
    const source = join(location.profileDir, '..', 'local-package')
    writeManifest(source, { name: 'original-name', version: '3.0.0', dsh: { bundle: { patch: 'missing.yml' } } })
    mkdirSync(join(location.profileDir, 'node_modules'))
    symlinkSync(source, join(location.profileDir, 'node_modules', 'alias'), 'junction')
    installed(location, 'shared', false)
    installed(location, 'library', false)
    writeManifest(join(location.profileDir, 'node_modules', 'unversioned'), { name: 'unversioned' })
    writeManifest(join(dirname(location.installAnchor), 'node_modules', 'shared'), {
      name: 'shared', version: '9.0.0', dsh: { bundle: { patch: 'bundle.yml' } },
    })
    expect(readProfilePlugins(location).dependencies).toEqual([
      { name: 'alias', version: '3.0.0', bundle: true, enabled: true },
      { name: 'shared', version: '1.0.0', bundle: true, enabled: true },
      { name: 'library', version: '1.0.0', bundle: false, enabled: false },
      { name: 'missing', version: 'git+example', bundle: false, enabled: false },
      { name: 'unversioned', version: 'file:../unversioned', bundle: false, enabled: false },
    ])
  })

  it('keeps malformed installed metadata visible and accepts an empty profile', () => {
    const location = fixture()
    expect(readProfilePlugins(location)).toEqual({ manifest: {}, dependencies: [] })
    writeManifest(location.profileDir, { dependencies: { broken: '^1', invalid: '^2' } })
    installed(location, 'broken')
    writeFileSync(join(location.profileDir, 'node_modules', 'broken', 'package.json'), '{')
    writeManifest(join(location.profileDir, 'node_modules', 'invalid'), [])
    expect(readProfilePlugins(location).dependencies).toEqual([
      { name: 'broken', version: '^1', bundle: false, enabled: false },
      { name: 'invalid', version: '^2', bundle: false, enabled: false },
    ])
  })
})

describe('profile bundle list', () => {
  it('writes the bundle list while preserving the rest of the profile manifest', () => {
    const location = fixture()
    writeManifest(location.profileDir, {
      name: 'custom-profile', private: false, custom: { keep: true }, dependencies: { plugin: '^1' },
      dsh: { profile: { bundles: ['plugin'] }, bundle: { patch: 'patch.yml' } },
    })
    const { manifest } = readProfilePlugins(location)
    expect(writeProfileBundles(location.profileDir, manifest, ['template', 'plugin']).dsh?.profile?.bundles)
      .toEqual(['template', 'plugin'])
    expect(JSON.parse(readFileSync(join(location.profileDir, 'package.json'), 'utf8'))).toEqual({
      name: 'custom-profile', private: false, custom: { keep: true }, dependencies: { plugin: '^1' },
      dsh: { profile: { bundles: ['template', 'plugin'] }, bundle: { patch: 'patch.yml' } },
    })
  })
})
