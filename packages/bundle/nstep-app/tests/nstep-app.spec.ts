/** The nstepAgent bundle: the learning product's declared layer over the Web profile. */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'

interface Row {
  readonly id?: string
  readonly name?: string
  readonly disabled?: unknown
  readonly config?: unknown
}

interface PatchEntry {
  readonly id?: string
  readonly insert?: readonly Row[]
  readonly disabled?: unknown
  readonly config?: Record<string, unknown>
}

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
  exports?: Record<string, string>
  files?: readonly string[]
  dsh?: { bundle?: { patch?: string | readonly string[] } }
}
const declared = manifest.dsh?.bundle?.patch
const patchFiles: readonly string[] = declared === undefined ? [] : typeof declared === 'string' ? [declared] : declared
const patches = patchFiles.flatMap(file => parseEntryYaml(readFileSync(resolve(root, file), 'utf8')) as PatchEntry[])

/** Name of the package a row mounts. */
function packageName(specifier: string): string {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!
}

const inserted = patches.flatMap(entry => entry.insert ?? [])
const targeted = new Map(patches.flatMap(entry => entry.id === undefined ? [] : [[entry.id, entry] as const]))

describe('dsh-nstep-app bundle', () => {
  it('ships both of its patch files and declares them in order', () => {
    expect(patchFiles).toEqual(['./cordis.patch.yml', './presets/nstep.patch.yml'])
    for (const file of patchFiles) {
      const relative = file.replace(/^\.\//u, '')
      expect(existsSync(resolve(root, file))).toBe(true)
      expect(manifest.files).toContain(relative)
      expect(manifest.exports).toHaveProperty(`./${relative}`, file)
    }
  })

  it('mounts the learning agent, its pages, and the three model routes, each from a package it depends on', () => {
    expect(inserted.filter(row => row.name !== '@deepseek-ai/dsh-agent-preset').map(row => [row.id, row.name])).toEqual([
      ['learning', '@deepseek-ai/dsh-learning'],
      ['ui-learning', '@deepseek-ai/dsh-client-ui-learning'],
      ['llm-pi-ai-magpie', '@deepseek-ai/dsh-llm-pi-ai/provider'],
      ['llm-pi-ai-zai', '@deepseek-ai/dsh-llm-pi-ai/provider'],
      ['llm-pi-ai-zai-cn', '@deepseek-ai/dsh-llm-pi-ai/provider'],
    ])
    for (const row of inserted) {
      expect(manifest.dependencies, row.id ?? '').toHaveProperty(packageName(row.name!))
    }
  })

  it('offers the four conversation worlds and makes the plain one the default', () => {
    const presets = inserted.filter(row => row.name === '@deepseek-ai/dsh-agent-preset')
      .map(row => (row.config as { id?: string }).id)
    expect(presets).toEqual(['nstep-plain', 'nstep-goal', 'nstep-learn', 'nstep-full'])
    expect(targeted.get('agent-preset-registry')?.config).toHaveProperty('default', 'nstep-plain')
  })

  it('starts every installation on the local model gateway, which asks for no key', () => {
    expect(targeted.get('agent-default-model')?.config).toEqual({ provider: 'magpie', model: 'group/group' })
    const configOf = (id: string): Record<string, unknown> => inserted.find(row => row.id === id)?.config as Record<string, unknown>
    const gateway = configOf('llm-pi-ai-magpie')
    expect(gateway.baseURL).toBe('http://127.0.0.1:3425/v1')
    // The credential field is whichever one the direct GLM routes name. The gateway asks for no key, so its
    // route names none and the product opens ready.
    const shared = new Set(['provider', 'displayName'])
    for (const field of Object.keys(configOf('llm-pi-ai-zai')).filter(field => !shared.has(field))) {
      expect(gateway, field).not.toHaveProperty(field)
    }
    // pi-ai's OpenAI-compatible implementation refuses a route that has neither a stored key nor an
    // Authorization header, so the keyless route carries this one fixed value; the gateway ignores it.
    expect(Object.keys(gateway.headers as Record<string, unknown>)).toEqual(['Authorization'])
  })

  it('restates the whole configuration of every row it changes', () => {
    // A patch replaces the targeted row's whole `config`, so an entry that carries none only disables its row.
    for (const [id, entry] of targeted) {
      expect(entry.config !== undefined || entry.disabled === true, id).toBe(true)
    }
  })

  it('gives the conversation the learner wording and keeps a card answer out of the queued strip', () => {
    // Both keys of each row, because the patch replaces the whole config.
    expect(targeted.get('ui-chat')?.config).toEqual({ transcriptView: 'compact', wording: 'learner' })
    expect(targeted.get('ui-conversation')?.config)
      .toEqual({ contextMeter: false, attachments: false, queuedRowDelayMs: 400 })
  })

  it('turns New Session off and lets a sidebar collapsed into nothing leave the page, both keys kept', () => {
    // A patch replaces the whole config: the row that turns `hiddenCollapsed` on keeps `newSession` off.
    expect(targeted.get('ui-sidebar')?.config).toEqual({ newSession: false, hiddenCollapsed: true })
  })

  it('is the last layer of the nstep profile', () => {
    expect(PROFILE_TEMPLATES.nstep).toEqual({
      bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nstep-app'],
    })
  })
})
