/** The product this application shell ships. */

import { PROFILE_TEMPLATES, type ProfileTemplate } from '@deepseek-ai/dsh-official-bundles'

/** What names the shipped product, where it keeps its data, and which optional capabilities it carries. */
export interface Product {
  readonly name: string
  /** Directory under the user's home that holds the product's data when the caller names no `DSH_HOME`. */
  readonly home: string
  /** URL scheme that brings a running application to the front. */
  readonly scheme: string
  /** Bundles the managed profile installs. */
  readonly bundles: readonly string[]
  /** Whether sign-in to an account is required before the workspace opens. */
  readonly signIn: boolean
  /** Whether the shell offers its update service. */
  readonly updates: boolean
  /** Whether the shell offers to install a command into the user's shell. */
  readonly terminalCommand: boolean
}

/**
 * nstepAgent as the shell ships it. Every place that used to name DeepSeek Harness reads this object,
 * so the product is changed here and nowhere else.
 */
export const PRODUCT: Product = {
  name: 'nstepAgent',
  home: '.nstep-agent',
  scheme: 'nstep',
  // The learning product over the browser application.
  bundles: (PROFILE_TEMPLATES.nstep as ProfileTemplate).bundles,
  // The product signs in to no account and configures no provider key, so it opens the workspace directly.
  signIn: false,
  // The product ships no update service; a new release is installed from its own disk image.
  updates: false,
  terminalCommand: false,
}
