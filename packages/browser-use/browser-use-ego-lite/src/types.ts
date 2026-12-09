/**
 * Types of the ego lite browser tools.
 * @module types
 */

/** Deployment-varying choices of the browser tools, with every optional one set. */
export interface BrowserToolsConfig {
  /** The ego-browser command: a path, or a name looked up on the PATH and then in its usual install places. */
  readonly command: string | undefined
  /** Ceiling for one browser action, in milliseconds. */
  readonly timeoutMs: number
  /** Most characters of a page's structure one answer returns; the rest is cut and the answer says so. */
  readonly snapshotChars: number
  /** Most characters of a page's text `browser_read` returns; the rest is cut and the answer says so. */
  readonly textChars: number
}

/** A page as the tools report it after an action: where it is, what it is called, and its structure when asked. */
export interface PageValue {
  readonly url: string
  readonly title: string
  /** The page's accessibility structure with references to act on; absent when the action was a fill. */
  readonly snapshot?: string
  /** Whether `snapshot` was cut to the configured length. */
  readonly truncated: boolean
}

/** What `browser_read` returns: the page's text, or its structure. */
export interface ReadValue {
  readonly url: string
  readonly title: string
  /** Which of the two `content` holds. */
  readonly kind: 'text' | 'structure'
  readonly content: string
  /** Whether `content` was cut to the configured length. */
  readonly truncated: boolean
}
