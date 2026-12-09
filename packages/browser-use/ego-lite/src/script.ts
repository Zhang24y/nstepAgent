/**
 * The script every gateway run hands to `ego-browser nodejs`.
 * @module script
 */

import type { EgoLitePage, EgoLiteRequest, EgoLiteRuntime, EgoLiteScriptReport, EgoLiteTask } from './types.ts'

/** First characters of the line a script reports on; nothing else ego lite prints starts with it. */
export const EGO_LITE_REPORT_PREFIX = '__DSH_EGO_LITE__'

/**
 * Run one request in ego lite and report its outcome on one line.
 *
 * Self-contained on purpose: {@link egoLiteScript} sends this function's own source to the browser, which has
 * none of this module around it. It names its parameters and nothing else, and it keeps to the calls that
 * {@link EgoLiteRuntime} declares.
 * @param ego - The globals ego lite gives a script.
 * @param request - What to do.
 * @param log - Receives exactly one line: the prefix followed by the report as JSON.
 * @param prefix - {@link EGO_LITE_REPORT_PREFIX}, given as a value because the function cannot import it.
 */
export async function egoLiteMain(
  ego: EgoLiteRuntime, request: EgoLiteRequest, log: (line: string) => void, prefix: string,
): Promise<void> {
  const withThePerson = (ownership: string): boolean => ownership === 'user' || ownership === 'agentDelegatedToUser'
  const firstPage = async (task: EgoLiteTask): Promise<EgoLitePage> => {
    const managed = await task.pages()
    if (managed[0] !== undefined) return managed[0]
    const tabs = await task.tabs()
    if (tabs[0] !== undefined) return await task.adopt(tabs[0].page)
    return await task.newPage()
  }
  // Where a page is: the task space's identifier, and the page's own address and title.
  const where = async (task: EgoLiteTask, target: EgoLitePage): Promise<{
    readonly id: number
    readonly url: string
    readonly title: string
  }> => ({ id: task.spaceId, url: await target.url(), title: await target.title() })
  const run = async (): Promise<EgoLiteScriptReport> => {
    if (request.kind === 'show') {
      const entry = (await ego.listTaskSpaces()).find(space => space.name === request.spaceName)
      const task = entry === undefined ? await ego.taskSpace(request.spaceName)
        : withThePerson(entry.ownership) ? await ego.claimTaskSpace(entry.id)
          : await ego.taskSpace(entry.id)
      // Pages kept for the person carry no label once the space is claimed. They are taken back into the
      // labels so that finishing keeps them open beside the new one.
      const keep: string[] = []
      for (const tab of await task.tabs()) {
        if (tab.label === undefined) keep.push((await task.adopt(tab.page)).label)
      }
      const opened = await task.newPage()
      await opened.goto(request.url, { timeout: request.timeoutMs })
      const shown = { kind: 'shown' as const, ...await where(task, opened) }
      await task.finish({ keep: [...keep, opened.label] })
      return shown
    }
    const spaces = await ego.listTaskSpaces()
    const remembered = request.space.id === null ? undefined : spaces.find(space => space.id === request.space.id)
    const mine = remembered ?? spaces.find(space => space.name === request.space.name)
    if (mine !== undefined && withThePerson(mine.ownership)) return { kind: 'taken-over', id: mine.id }
    const task = mine === undefined ? await ego.taskSpace(request.space.name) : await ego.taskSpace(mine.id)
    if (request.kind === 'close') {
      await task.finish({ keep: [] })
      return { kind: 'closed', id: task.spaceId }
    }
    const target = await firstPage(task)
    if (request.kind === 'open') {
      await target.goto(request.url, { timeout: request.timeoutMs })
    } else if (request.kind === 'act') {
      const options = { label: 'nstepAgent', timeout: request.timeoutMs }
      if (request.action === 'click') await target.click(request.target, options)
      else await target.fill(request.target, request.text ?? '', options)
    } else if (request.kind === 'screenshot') {
      return { kind: 'image', ...await where(task, target), path: await target.screenshot({ path: request.path }) }
    } else if (!request.structure) {
      // Page code, read in the page: the text a person sees, without the page's structure.
      const text = await target.evaluate<string>('document.body ? document.body.innerText : ""')
      return { kind: 'text', ...await where(task, target), text }
    }
    // A filled field does not move the page, so filling reports where it is and nothing more.
    const filled = request.kind === 'act' && request.action === 'fill'
    const snapshot = filled ? {} : { snapshot: await target.snapshot() }
    return { kind: 'page', ...await where(task, target), ...snapshot }
  }
  let report: EgoLiteScriptReport
  try {
    report = await run()
  } catch (error) {
    report = {
      kind: 'failed',
      message: error instanceof Error ? error.message : String(error),
      code: error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null,
    }
  }
  log(`${prefix}${JSON.stringify(report)}`)
}

/**
 * The source of one ego lite script: {@link egoLiteMain} bound to the browser's globals and to one request.
 * @param request - What the script does.
 * @returns JavaScript for `ego-browser nodejs`, which reads a module from its standard input.
 */
export function egoLiteScript(request: EgoLiteRequest): string {
  const runtime = '{ taskSpace, listTaskSpaces, claimTaskSpace }'
  return `const main = (${egoLiteMain.toString()});\nawait main(${runtime}, ${JSON.stringify(request)}, (line) => console.log(line), ${JSON.stringify(EGO_LITE_REPORT_PREFIX)});\n`
}
