/**
 * Types of the ego lite gateway: what one run asks of the browser and what comes back.
 * @module types
 */

import type { BrandedNumber } from '@deepseek-ai/dsh-brand'

/** The identifier ego lite gives one task space. */
export type EgoLiteSpaceId = BrandedNumber<'EgoLiteSpaceId'>

/** The task space one owner works in: remembered by identifier, and named so a forgotten one is recognised. */
export interface EgoLiteSpace {
  /** Name shown in ego lite. Task space names are unique there. */
  readonly name: string
  /** Identifier learned from the last run; null before the first one. */
  readonly id: EgoLiteSpaceId | null
}

/**
 * One request to the browser. Every kind but `show` works in the owner's task space and leaves it under the
 * owner's control; `show` opens one page for the person in a space handed over to them.
 */
export type EgoLiteRequest =
  | { readonly kind: 'open'; readonly space: EgoLiteSpace; readonly url: string; readonly timeoutMs: number }
  | { readonly kind: 'read'; readonly space: EgoLiteSpace; readonly structure: boolean }
  | {
    /** `click` answers with the page's structure; `fill` only confirms the page it acted on. */
    readonly kind: 'act'
    readonly space: EgoLiteSpace
    readonly action: 'click' | 'fill'
    /** A snapshot reference (`@12`), a `text=`, `loc=` or `xpath=` locator, or a CSS selector. */
    readonly target: string
    readonly text?: string
    readonly timeoutMs: number
  }
  | { readonly kind: 'screenshot'; readonly space: EgoLiteSpace; readonly path: string }
  | { readonly kind: 'close'; readonly space: EgoLiteSpace }
  | { readonly kind: 'show'; readonly spaceName: string; readonly url: string; readonly timeoutMs: number }

/** What a script reports back, with the identifiers as the browser gives them. */
export type EgoLiteScriptReport =
  | { readonly kind: 'page'; readonly id: number; readonly url: string; readonly title: string; readonly snapshot?: string }
  | { readonly kind: 'text'; readonly id: number; readonly url: string; readonly title: string; readonly text: string }
  | { readonly kind: 'image'; readonly id: number; readonly url: string; readonly title: string; readonly path: string }
  /** The person took the space over; its owner does not take it back. */
  | { readonly kind: 'taken-over'; readonly id: number }
  | { readonly kind: 'closed'; readonly id: number }
  | { readonly kind: 'shown'; readonly id: number; readonly url: string; readonly title: string }
  | { readonly kind: 'failed'; readonly message: string; readonly code: string | null }

/** What one run reports back once the gateway has read it. `failed` is turned into an error before it leaves. */
export type EgoLiteReport = EgoLiteScriptReport extends infer Report
  ? Report extends { readonly id: number } ? Omit<Report, 'id'> & { readonly id: EgoLiteSpaceId } : Report
  : never

/** The report of a run that ended well: every kind but `failed`. */
export type EgoLiteOutcome = Exclude<EgoLiteReport, { readonly kind: 'failed' }>

/** One task space as ego lite lists it. */
export interface EgoLiteSpaceEntry {
  readonly id: number
  readonly name: string
  /** `agent` while its owner holds it; `user` or `agentDelegatedToUser` once the person has it. */
  readonly ownership: string
}

/** One tab of a task space. */
export interface EgoLiteTab {
  /** Label of a tab the script manages; absent for one it does not. */
  readonly label?: string
  readonly page: EgoLitePage
}

/** A page of a task space. This declares only what the gateway calls. */
export interface EgoLitePage {
  readonly label: string
  goto(url: string, options?: { readonly timeout?: number }): Promise<unknown>
  url(): Promise<string>
  title(): Promise<string>
  /** Accessibility structure of the page, with references to act on. */
  snapshot(): Promise<string>
  click(target: string, options?: { readonly label?: string; readonly timeout?: number }): Promise<unknown>
  fill(target: string, text: string, options?: { readonly label?: string; readonly timeout?: number }): Promise<unknown>
  evaluate<Result>(body: string): Promise<Result>
  screenshot(options: { readonly path: string }): Promise<string>
}

/** A task space. This declares only what the gateway calls. */
export interface EgoLiteTask {
  readonly spaceId: number
  /** Pages the script manages. */
  pages(): Promise<EgoLitePage[]>
  /** Every tab of the space, managed or not. */
  tabs(): Promise<EgoLiteTab[]>
  newPage(): Promise<EgoLitePage>
  /** Take a tab the script does not manage into its labels. */
  adopt(page: EgoLitePage): Promise<EgoLitePage>
  /** End the labels; the kept pages stay open for the person. */
  finish(options: { readonly keep: readonly string[] }): Promise<unknown>
}

/** The globals ego lite gives a script it runs. */
export interface EgoLiteRuntime {
  /** Open a task space by name (creating it) or by identifier. */
  taskSpace(nameOrId: string | number): Promise<EgoLiteTask>
  listTaskSpaces(): Promise<EgoLiteSpaceEntry[]>
  /** Resume a space that was finished with kept pages. */
  claimTaskSpace(id: number): Promise<EgoLiteTask>
}
