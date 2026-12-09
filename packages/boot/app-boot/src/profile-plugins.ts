/** Installed profile dependencies and the profile's bundle list. */

import { join } from 'node:path'
import { readProfileManifest, resolveBundleDir, writeProfileManifest, type ProfileManifest } from './profile.ts'

/** Profile directory and installation used by the shared bundle resolver. */
export interface ProfilePluginLocation {
  /** Diagnostic prefix for profile manifest failures. */
  readonly binName: string
  /** Profile package directory managed by pnpm. */
  readonly profileDir: string
  /** Absolute package.json path of the owning dsh installation. */
  readonly installAnchor: string
}

/** One dependency under its package-manager key, including npm aliases. */
export interface ProfilePluginDependency {
  /** Dependency key used in package.json and the bundle list. */
  readonly name: string
  /** Installed version, or the dependency spec when installed metadata is unavailable. */
  readonly version: string
  /** Whether the package selected by the bundle resolver declares a patch. */
  readonly bundle: boolean
  /** Whether the dependency appears in the profile's active bundle list. */
  readonly enabled: boolean
}

/** Profile manifest and dependencies in manifest order. */
export interface ProfilePluginInventory {
  readonly manifest: ProfileManifest
  readonly dependencies: readonly ProfilePluginDependency[]
}

/** Unavailable installed metadata must not prevent listing or removing dependencies. */
function optionalManifest(binName: string, packageDir: string): ProfileManifest | undefined {
  try { return readProfileManifest(binName, packageDir) } catch { return undefined }
}

/** Resolve activation metadata with the same installation precedence as profile loading. */
function bundleManifest(location: ProfilePluginLocation, name: string): ProfileManifest | undefined {
  let packageDir: string
  try {
    packageDir = resolveBundleDir(location.binName, name, location.installAnchor, location.profileDir)
  } catch {
    // An unresolved dependency remains visible as an ordinary package.
    return undefined
  }
  return optionalManifest(location.binName, packageDir)
}

/**
 * Read installed versions and bundle declarations without requiring loadable plugin code.
 * Missing or unreadable installed metadata leaves the dependency visible for repair or removal.
 * @param location - profile and installation resolution inputs.
 * @returns dependency records in package.json order and the profile manifest.
 */
export function readProfilePlugins(location: ProfilePluginLocation): ProfilePluginInventory {
  const manifest = readProfileManifest(location.binName, location.profileDir)
  const bundles = manifest.dsh?.profile?.bundles ?? []
  const dependencies = Object.entries(manifest.dependencies ?? {}).map(([name, spec]) => {
    const installed = optionalManifest(location.binName, join(location.profileDir, 'node_modules', name))
    return {
      name,
      version: typeof installed?.version === 'string' ? installed.version : spec,
      bundle: bundleManifest(location, name)?.dsh?.bundle?.patch !== undefined,
      enabled: bundles.includes(name),
    }
  })
  return { manifest, dependencies }
}

/**
 * Write a bundle list while preserving the supplied profile's other metadata.
 * @param profileDir - directory whose package.json is updated.
 * @param manifest - the profile's current manifest, as read before this write.
 * @param bundles - ordered active bundle names, including any template entries.
 * @returns the written manifest.
 */
export function writeProfileBundles(
  profileDir: string, manifest: ProfileManifest, bundles: readonly string[],
): ProfileManifest {
  const updated = { ...manifest, dsh: { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: [...bundles] } } }
  writeProfileManifest(profileDir, updated)
  return updated
}
