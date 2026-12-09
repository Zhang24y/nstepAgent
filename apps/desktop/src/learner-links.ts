/** Where a web link the learner opens goes. */

import { shell } from 'electron'
import { showInEgoLite } from '@deepseek-ai/dsh-ego-lite'
import type { Product } from './product.ts'

/**
 * Open a web link for the learner. A product that sends its links to ego lite opens the page there, beside
 * the application, in a task space handed over to the learner. When ego lite is not installed or cannot open
 * the page, the link goes to the system's default browser instead, and the reason is written to the log.
 * @param url - The link the learner opened.
 * @param target - Where the product sends its links; ego lite when a caller names none.
 * @param open - Opens a page for the person; the ego lite gateway unless a caller names another.
 * @param external - Opens a link in the default browser; Electron's own unless a caller names another.
 * @returns Where the link went.
 */
export async function openLearnerLink(
  url: string,
  target: Product['links'] = 'ego-lite',
  open: (url: string) => Promise<unknown> = showInEgoLite,
  external: (url: string) => Promise<void> = link => shell.openExternal(link),
): Promise<Product['links']> {
  if (target === 'default-browser') {
    await external(url)
    return target
  }
  try {
    await open(url)
    return 'ego-lite'
  } catch (error) {
    console.warn(`dsh desktop: a link was opened in the default browser instead, because ego lite could not open it: ${String(error)}`)
    await external(url)
    return 'default-browser'
  }
}
