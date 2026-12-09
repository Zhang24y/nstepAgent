/** The bundle package names the installation composes its shipped profile from. */

/** Installation-owned defaults used when a shipped profile is first opened. */
export interface ProfileTemplate {
  /** Ordered bundle layer list. */
  bundles: readonly string[]
}

/** The shipped profile templates auto-initialized on first use, by name. */
export const PROFILE_TEMPLATES: Record<string, ProfileTemplate> = {
  nstep: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nstep-app'],
  },
}

/** The default bundle list for a profile name with no shipped template. */
export const DEFAULT_PROFILE_BUNDLES: readonly string[] = ['@deepseek-ai/dsh-base']

/**
 * The bundles an installation may switch on besides its shipped profile: each a runtime dependency of the
 * installation that declares `dsh.bundle.patch`, an `icon`, and `./locale/*.json` display metadata. The learning
 * product ships none.
 */
export const OPTIONAL_BUNDLES: readonly string[] = []

/** Bundles that the installation offers to install on request. The learning product ships none. */
export const ON_DEMAND_BUNDLES: readonly string[] = []
