/** External classic script the module system loads into the page. */
export interface MainRealmScript {
  readonly url: string
}

/** Existing browser transport used when the carrier supplies no load hook. */
const loadPageBundle = (url: string): Promise<void> => new Promise((resolve, reject) => {
  const el = document.createElement('script')
  el.async = true
  el.src = url
  el.addEventListener('load', () => {
    el.remove()
    resolve()
  }, { once: true })
  el.addEventListener('error', () => {
    el.remove()
    reject(new Error(`client-modules: bundle script ${url} failed to load`))
  }, { once: true })
  document.head.append(el)
})

/**
 * The page's Main Realm: every Client package bundle executes here, without a Cordis context.
 * Owns execution requests without assuming the carrier has a browser document.
 */
export class MainScriptRealm {
  /** Environment identity of the page's script environment. */
  readonly id = 'main'
  private readonly pending = new Set<Promise<void>>()
  private closed = false
  private disposal: Promise<void> | undefined

  /** @param loadBundle - Carrier execution hook; absent selects the existing page transport. */
  constructor(private readonly loadBundle: (url: string) => Promise<void> = loadPageBundle) {}

  /**
   * Load one script through the carrier and track the request until it settles.
   * @param script - Script requested by Modules.
   * @returns The carrier's execution completion.
   */
  execute(script: MainRealmScript): Promise<void> {
    if (this.closed) return Promise.reject(new Error('client-modules: Main Realm is disposed'))
    const task = this.loadBundle(script.url)
    this.pending.add(task)
    void task.then(() => { this.pending.delete(task) }, () => { this.pending.delete(task) })
    return task
  }

  /** Stop accepting requests and await existing carrier operations without cancelling them. */
  dispose(): Promise<void> {
    if (this.disposal !== undefined) return this.disposal
    this.closed = true
    this.disposal = Promise.allSettled([...this.pending]).then(() => {})
    return this.disposal
  }
}
