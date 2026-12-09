/**
 * The bundle's substance is its patch file: the `dsh.bundle.patch` manifest
 * field must name a real, parseable patch list, and every row it inserts is
 * one a fresh installation mounts.
 */

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'

/** One inserted plugin row, as the patch parser represents it. */
interface Row {
  readonly id?: string
  readonly name?: string
  /** Absent for a row that is always on; a `!!js` expression for a row gated at load time. */
  readonly disabled?: boolean | { readonly __jsExpr?: string }
  readonly config?: Record<string, unknown>
}

/** One patch entry: an `insert` list, or an id-targeted override. */
interface PatchEntry {
  readonly id?: string
  readonly insert?: readonly Row[]
}

interface BundleManifest {
  readonly dependencies?: Record<string, string>
  readonly dsh?: { readonly bundle?: { readonly patch?: string } }
}

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as BundleManifest

/** Parse the patch file the manifest's `dsh.bundle.patch` field names. */
function declaredPatch(): PatchEntry[] {
  const file = manifest.dsh?.bundle?.patch
  if (file === undefined) throw new Error('dsh-base must declare dsh.bundle.patch')
  const parsed = parseEntryYaml(readFileSync(resolve(root, file), 'utf8'))
  if (!Array.isArray(parsed)) throw new TypeError('the dsh-base patch must parse to a patch list')
  return parsed as PatchEntry[]
}

/** The `!!js` source of a row's `disabled` gate. */
function gateOf(rows: readonly Row[], id: string): string {
  const gate = rows.find(row => row.id === id)?.disabled
  if (typeof gate !== 'object' || gate.__jsExpr === undefined) throw new Error(`base patch must gate ${id} with a !!js disabled expression`)
  return gate.__jsExpr
}

/** Whether a gate disables its row on one Host platform; the scope shadows the global `process`. */
function disabledOn(gate: string, platform: string): boolean {
  return Boolean(evaluate({ process: { platform } }, gate))
}

describe('dsh-base bundle', () => {
  it('declares a parseable patch list through the dsh.bundle.patch manifest field', () => {
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const patch = declaredPatch()
    // The base layer is one insert list over the empty profile root: it overrides no row.
    expect(patch).toHaveLength(1)
    expect(patch[0]?.id).toBeUndefined()
    const rows = patch[0]?.insert ?? []
    const ids = rows.map(row => row.id)
    expect(ids.every(id => typeof id === 'string' && id !== '')).toBe(true)
    expect(new Set(ids).size).toBe(rows.length)
    // Every row is on. The rows gated at load time say so with a `!!js` expression; no row carries a literal `disabled`.
    for (const row of rows) {
      const gate = row.disabled
      if (gate === undefined) continue
      if (typeof gate !== 'object') throw new Error(`row ${row.id} is disabled by a literal value`)
      expect(gate.__jsExpr, row.id).toBeTypeOf('string')
    }
    // A fresh installation gets every row: each names a package the bundle depends on.
    for (const row of rows) {
      expect(manifest.dependencies, row.id).toHaveProperty(row.name!)
    }
    // No agent is created at startup; the bundle layered over this one declares the agents' presets.
    expect(rows.find(row => row.id === 'agent-loop')?.config).toEqual({ agents: [] })
  })

  it('gates each shell stack by platform with a symmetric disabled expression', () => {
    const rows = declaredPatch().flatMap(entry => entry.insert ?? [])
    for (const [id, win32, linux] of [
      ['bash-sandbox', true, false],
      ['pwsh-sandbox', false, true],
    ] as const) {
      const gate = gateOf(rows, id)
      expect(disabledOn(gate, 'win32'), `${id} on win32`).toBe(win32)
      expect(disabledOn(gate, 'linux'), `${id} on linux`).toBe(linux)
    }
    // Symmetric gating: both stacks carry the same platform fact, inverted between
    // them, so exactly one shell stack mounts on every host.
    const bash = gateOf(rows, 'bash-sandbox')
    const pwsh = gateOf(rows, 'pwsh-sandbox')
    for (const platform of ['win32', 'linux', 'darwin']) {
      expect(disabledOn(bash, platform), platform).toBe(!disabledOn(pwsh, platform))
    }
    // The platform layer is folded into these rows: no separate patch file ships.
    expect(existsSync(resolve(root, 'windows.cordis.patch.yml'))).toBe(false)
  })
})
