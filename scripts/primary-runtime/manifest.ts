/**
 * The Desktop primary-runtime payload's `runtime.json` metadata and the entry-point paths inside the payload.
 * `prepare.ts` writes the payload; the Desktop build scripts read it when they copy, relocate, and smoke it.
 */

import { cp, lstat, readFile, readlink, symlink } from 'node:fs/promises'
import { join } from 'node:path'

/** Canonical build metadata, independent of user-installed packages; legacy files are normalized on read. */
export interface PrimaryRuntimeManifest {
  readonly desktopVersion: string
  readonly platform: string
  readonly arch: string
  /** Locked payload identity; absent only in installations made before payload hashing. */
  readonly payloadDigest?: string
  /** Bundled Python interpreter version. */
  readonly python: string
  /** Absent when the payload ships no Node.js. */
  readonly node?: string
  /** Bundled pnpm version; requires a bundled Node.js executable. */
  readonly pnpm?: string
  /** All recorded Python distribution versions; empty for legacy files without a distribution map. */
  readonly pythonPackages: Readonly<Record<string, string>>
}

/** Absolute entry points and bundled versions; pnpm runs through the returned Node executable. */
export interface WorkspaceDependencies {
  readonly python: string
  readonly node?: string
  readonly pnpm?: string
  readonly pythonPackages: string
  readonly nodePackages?: string
  /** Locked distribution versions; excludes packages users add to the installed environment. */
  readonly pythonDistributions: Readonly<Record<string, string>>
}

const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u
const PLATFORMS = ['win32', 'darwin', 'linux']

function invalidPayload(message: string, cause?: unknown): Error {
  return new Error(message, cause === undefined ? undefined : { cause })
}

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDistributionMap(value: unknown): value is Readonly<Record<string, string>> {
  return isRecord(value) && Object.entries(value).every(([name, version]) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name)
    && typeof version === 'string' && /^\d[\w.!+-]*$/u.test(version))
}

/**
 * Validate payload JSON and normalize legacy component fields to top-level versions.
 * @param value - Untrusted decoded runtime.json contents.
 * @returns Canonical metadata with one Python distribution map and no components field.
 * @throws When the metadata is malformed, in a mixed format, has duplicate distribution names, or is inconsistent.
 */
export function parsePrimaryRuntime(value: unknown): PrimaryRuntimeManifest {
  if (!isRecord(value)) throw invalidPayload('primary runtime: invalid metadata')
  const legacy = value.components !== undefined
  const versions = legacy ? value.components : value
  if (!isRecord(versions) || (legacy && ['python', 'node', 'pnpm'].some(key => value[key] !== undefined))) {
    throw invalidPayload('primary runtime: invalid metadata')
  }
  const { desktopVersion, platform, arch, payloadDigest } = value
  const { python, node, pnpm } = versions
  const pythonPackages = value.pythonPackages === undefined && legacy ? {} : value.pythonPackages
  if (typeof desktopVersion !== 'string' || desktopVersion.length === 0
    || typeof platform !== 'string' || !PLATFORMS.includes(platform)
    || typeof arch !== 'string' || !['x64', 'arm64'].includes(arch)
    || !isVersion(python)
    || (node !== undefined && !isVersion(node))
    || (pnpm !== undefined && (!isVersion(pnpm) || node === undefined))
    || (payloadDigest !== undefined && (typeof payloadDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(payloadDigest)))
    || !isDistributionMap(pythonPackages)) {
    throw invalidPayload('primary runtime: invalid metadata')
  }
  const entries = Object.entries(pythonPackages)
  const distributions = new Map(entries.map(([name, version]) => [name.toLowerCase().replace(/[-_.]+/gu, '-'), version]))
  if (distributions.size !== entries.length) throw invalidPayload('primary runtime: invalid metadata')
  // Only the old on-disk format duplicates these versions. New manifests use the distribution map alone.
  if (legacy) {
    for (const name of ['numpy', 'pandas'] as const) {
      if (!isVersion(versions[name])) throw invalidPayload('primary runtime: invalid metadata')
      const version = distributions.get(name)
      if (version !== undefined && version !== versions[name]) {
        throw invalidPayload(`primary runtime: conflicting ${name} distribution version`)
      }
    }
  }
  return {
    desktopVersion, platform, arch,
    ...(payloadDigest === undefined ? {} : { payloadDigest }),
    python,
    ...(node === undefined ? {} : { node }),
    ...(pnpm === undefined ? {} : { pnpm }),
    pythonPackages,
  }
}

/**
 * Read and normalize build metadata without rewriting the source file.
 * @param root - Installed or bundled primary runtime directory.
 * @returns Validated top-level versions and target identifiers, including for legacy components manifests.
 * @throws When `runtime.json` is missing or invalid; other read failures, such as `EACCES`, propagate unchanged.
 */
export async function readPrimaryRuntime(root: string): Promise<PrimaryRuntimeManifest> {
  let text: string
  try {
    text = await readFile(join(root, 'runtime.json'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    throw invalidPayload('primary runtime: runtime.json is missing', error)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    // JSON.parse rejects only with SyntaxError.
    throw invalidPayload(`primary runtime: runtime.json is not valid JSON: ${(error as SyntaxError).message}`, error)
  }
  return parsePrimaryRuntime(value)
}

/**
 * Identify POSIX interpreter aliases that can survive payload relocation.
 * @param root - Payload directory.
 * @param manifest - Validated payload metadata.
 * @returns Relative alias paths mapped to their sibling interpreter filename; regular command files are omitted.
 * @throws When an interpreter alias does not point directly to the versioned regular file.
 */
export async function primaryRuntimePythonAliases(root: string, manifest: PrimaryRuntimeManifest): Promise<ReadonlyMap<string, string>> {
  const aliases = new Map<string, string>()
  if (manifest.platform === 'win32') return aliases
  const interpreter = `python${manifest.python.split('.').slice(0, 2).join('.')}`
  for (const name of ['python', 'python3']) {
    const path = `dependencies/python/bin/${name}`
    let entry
    try { entry = await lstat(join(root, path)) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    if (!entry.isSymbolicLink()) continue
    if (await readlink(join(root, path)) !== interpreter
      || !(await lstat(join(root, 'dependencies/python/bin', interpreter))).isFile()) {
      throw invalidPayload(`primary runtime: invalid Python alias ${path}`)
    }
    aliases.set(path, interpreter)
  }
  return aliases
}

/**
 * Copy a payload, retaining only validated Python interpreter aliases as relative links.
 * @param source - Payload directory; all other links are materialized.
 * @param destination - Empty destination owned by the caller.
 * @param manifest - Validated source metadata.
 * @returns Resolves after every copied file and interpreter alias is available independently of the source.
 */
export async function copyPrimaryRuntime(source: string, destination: string, manifest: PrimaryRuntimeManifest): Promise<void> {
  const aliases = await primaryRuntimePythonAliases(source, manifest)
  const excluded = new Set([...aliases.keys()].map(path => join(source, path)))
  await cp(source, destination, { recursive: true, dereference: true, filter: path => !excluded.has(path) })
  for (const [path, target] of aliases) await symlink(target, join(destination, path))
}

/**
 * Resolve platform-specific interpreter and library locations without changing the environment.
 * @param root - Absolute payload or installation directory.
 * @param manifest - Validated runtime metadata.
 * @returns Absolute paths for explicit script execution and recorded bundled Python versions.
 */
export function workspaceDependencyPaths(root: string, manifest: PrimaryRuntimeManifest): WorkspaceDependencies {
  const dependencies = join(root, 'dependencies')
  const windows = manifest.platform === 'win32'
  const node = manifest.node === undefined ? {} : {
    node: join(dependencies, 'node', 'bin', windows ? 'node.exe' : 'node'),
    nodePackages: join(dependencies, 'node', 'node_modules'),
  }
  const pnpm = manifest.pnpm === undefined ? {} : { pnpm: join(dependencies, 'pnpm', 'bin', 'pnpm.mjs') }
  return {
    python: join(dependencies, 'python', ...(windows ? ['python.exe'] : ['bin', 'python3'])),
    ...node,
    ...pnpm,
    pythonPackages: join(dependencies, 'python', ...(windows ? ['Lib'] : ['lib', `python${manifest.python.split('.').slice(0, 2).join('.')}`]), 'site-packages'),
    pythonDistributions: manifest.pythonPackages,
  }
}
