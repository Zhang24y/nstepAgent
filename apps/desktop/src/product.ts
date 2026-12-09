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
  /** Whether the product's profile installs plugins while it runs (`pluginManager`). */
  readonly pluginInstallation: boolean
  /** Whether the product's profile handles Office documents (`officeKit` and the bundled `office` skill). */
  readonly officeDocuments: boolean
  /** Whether the macOS window's sidebar is translucent glass that shows the desktop behind it. */
  readonly translucentSidebar: boolean
  /** Whether quitting asks for confirmation while the Host reports work that quitting would interrupt. */
  readonly quitConfirmation: boolean
  /** Where a web link the learner opens goes: `ego-lite`, or the system's default browser. */
  readonly links: 'ego-lite' | 'default-browser'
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
  // The learning product installs no plugins and converts no Office documents: the coding product's rows that
  // provide them are switched off in its bundle. The packaging runtime smoke probes a service only when it is on.
  pluginInstallation: false,
  officeDocuments: false,
  // The learning product keeps a solid sidebar. Glass takes the colour of whatever lies behind the window and
  // reads as grey over a dark desktop; the sidebar keeps its tint and washes over the window's own fill.
  translucentSidebar: false,
  // The learning product quits without asking, even while a reply is being written. Its owner removed the
  // confirmation for this stage of the product and will reconsider it once the product is complete.
  quitConfirmation: false,
  // The learning product has no browser of its own: a link the learner opens goes to ego lite, and to the
  // default browser only when ego lite is not installed.
  links: 'ego-lite',
}
