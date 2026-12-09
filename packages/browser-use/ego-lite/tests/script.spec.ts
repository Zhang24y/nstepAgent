import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { EGO_LITE_REPORT_PREFIX, egoLiteScript } from '@deepseek-ai/dsh-ego-lite'
import type { EgoLiteRequest, EgoLiteScriptReport, EgoLiteSpace, EgoLiteSpaceEntry, EgoLiteSpaceId } from '@deepseek-ai/dsh-ego-lite'
import { brandNumber } from '@deepseek-ai/dsh-brand'
import { describe, expect, it } from 'vitest'

const run = promisify(execFile)

/** The task space every script of these tests works in. */
const MINE: EgoLiteSpace = { name: 'nstepAgent · Example · 123456', id: brandNumber<EgoLiteSpaceId>(25) }

/** One page as the stubbed browser offers it, recording every call made to it. */
const PAGE = `{
  label: 'p1',
  goto: async (url, options) => { calls.push(['goto', url, options]) },
  url: async () => 'https://example.com/',
  title: async () => 'Example Domain',
  snapshot: async () => { calls.push(['snapshot']); return 'root\\n  link "More"' },
  click: async (target, options) => { calls.push(['click', target, options]) },
  fill: async (target, text, options) => { calls.push(['fill', target, text, options]) },
  evaluate: async (body) => { calls.push(['evaluate', body]); return 'TEXT' },
  screenshot: async (options) => { calls.push(['screenshot', options]); return options.path },
}`

/** The globals ego lite gives a script, as one stub that records every call made to it. */
function runtime(): string {
  return `
    const task = {
      spaceId: 25,
      pages: async () => { calls.push(['pages']); return [PAGE] },
      tabs: async () => { calls.push(['tabs']); return TABS },
      newPage: async () => { calls.push(['newPage']); return { ...PAGE, label: 'p2' } },
      adopt: async (page) => { calls.push(['adopt', page]); return { ...PAGE, label: 'adopted-' + String(calls.filter(call => call[0] === 'adopt').length) } },
      finish: async (options) => { calls.push(['finish', options]) },
    }
    globalThis.taskSpace = async (key) => { calls.push(['taskSpace', key]); return task }
    globalThis.listTaskSpaces = async () => { calls.push(['listTaskSpaces']); return SPACES }
    globalThis.claimTaskSpace = async (id) => { calls.push(['claimTaskSpace', id]); return task }
    console.log = (line) => { if (line.startsWith(${JSON.stringify(EGO_LITE_REPORT_PREFIX)})) globalThis.report = line }
  `
}

/**
 * Run one generated script in a Node of its own, over stubbed browser globals.
 * @param request - What the script does.
 * @param spaces - What the browser lists.
 * @param tabs - The tabs of the task space, for the ones a `show` keeps.
 * @param extra - Further stub code run before the script.
 * @returns What the script reported, and every call the stubs recorded.
 */
async function runScript(
  request: EgoLiteRequest,
  spaces: readonly EgoLiteSpaceEntry[] = [],
  tabs: readonly { readonly label?: string; readonly page: string }[] = [],
  extra = '',
): Promise<{ readonly report?: EgoLiteScriptReport; readonly calls: unknown[][]; readonly failure?: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-ego-lite-'))
  try {
    const script = join(directory, 'script.mjs')
    await writeFile(script, egoLiteScript(request))
    const runner = join(directory, 'run.mjs')
    await writeFile(runner, [
      'const calls = []',
      'globalThis.calls = calls',
      'const PAGE = ' + PAGE,
      'const SPACES = ' + JSON.stringify(spaces),
      'const TABS = ' + JSON.stringify(tabs),
      runtime(),
      extra,
      `await import(${JSON.stringify(pathToFileURL(script).href)})`,
      'process.stdout.write(JSON.stringify({ calls, report: globalThis.report ?? null }) + String.fromCharCode(10))',
    ].join('\n'))
    const out = await run(process.execPath, [runner], { env: { ...process.env, NODE_OPTIONS: '' } })
    const result = JSON.parse(out.stdout.trim().split('\n').at(-1) ?? '{}') as { calls: unknown[][]; report: string | null }
    return {
      calls: result.calls,
      ...(result.report === null ? {} : { report: JSON.parse(result.report.slice(EGO_LITE_REPORT_PREFIX.length)) as EgoLiteScriptReport }),
    }
  } catch (error) {
    return { calls: [], failure: String(error) }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const own = (id: number, name = MINE.name): EgoLiteSpaceEntry => ({ id, name, ownership: 'agent' })

describe('the ego lite script', () => {
  it('opens a task space by name on a first action, and reports the page with its structure', async () => {
    const { report, calls } = await runScript({ kind: 'open', space: MINE, url: 'https://example.com/', timeoutMs: 5000 })
    expect(calls).toEqual([['listTaskSpaces'], ['taskSpace', MINE.name], ['pages'], ['goto', 'https://example.com/', { timeout: 5000 }], ['snapshot']])
    expect(report).toEqual({ kind: 'page', id: 25, url: 'https://example.com/', title: 'Example Domain', snapshot: 'root\n  link "More"' })
  })

  it('returns to the task space it remembers', async () => {
    const { calls, report } = await runScript({ kind: 'read', space: MINE, structure: false }, [own(25)])
    expect(calls[1]).toEqual(['taskSpace', 25])
    expect(report).toEqual({ kind: 'text', id: 25, url: 'https://example.com/', title: 'Example Domain', text: 'TEXT' })
    // The text is read by page code given as a string, in the page.
    expect(calls[3]).toEqual(['evaluate', 'document.body ? document.body.innerText : ""'])
  })

  it('recognises its task space by name when the identifier it remembers is gone', async () => {
    const { calls } = await runScript({ kind: 'close', space: { ...MINE, id: brandNumber<EgoLiteSpaceId>(99) } }, [own(31)])
    expect(calls).toEqual([['listTaskSpaces'], ['taskSpace', 31], ['finish', { keep: [] }]])
  })

  it('leaves the task space to the person once they took it over', async () => {
    const { calls, report } = await runScript({ kind: 'close', space: MINE }, [{ ...own(25), ownership: 'user' }])
    expect(report).toEqual({ kind: 'taken-over', id: 25 })
    expect(calls).toEqual([['listTaskSpaces']])
  })

  it('clicks with a label beside the cursor and reports the page it lands on', async () => {
    const { calls, report } = await runScript({ kind: 'act', space: MINE, action: 'click', target: '@12', timeoutMs: 3000 }, [own(25)])
    expect(calls[3]).toEqual(['click', '@12', { label: 'nstepAgent', timeout: 3000 }])
    expect(calls[4]).toEqual(['snapshot'])
    expect(report).toMatchObject({ kind: 'page', snapshot: 'root\n  link "More"' })
  })

  it('fills and reports where the page is, without reading its structure again', async () => {
    const { calls, report } = await runScript({ kind: 'act', space: MINE, action: 'fill', target: 'loc=css:#q', text: 'a b', timeoutMs: 3000 }, [own(25)])
    expect(calls[3]).toEqual(['fill', 'loc=css:#q', 'a b', { label: 'nstepAgent', timeout: 3000 }])
    expect(calls.some(call => call[0] === 'snapshot')).toBe(false)
    expect(report).toEqual({ kind: 'page', id: 25, url: 'https://example.com/', title: 'Example Domain' })
  })

  it('reads the structure of the page when asked', async () => {
    const { report } = await runScript({ kind: 'read', space: MINE, structure: true }, [own(25)])
    expect(report).toMatchObject({ kind: 'page', snapshot: 'root\n  link "More"' })
  })

  it('takes a screenshot to the path it was given', async () => {
    const { report, calls } = await runScript({ kind: 'screenshot', space: MINE, path: '/tmp/a.png' }, [own(25)])
    expect(calls[3]).toEqual(['screenshot', { path: '/tmp/a.png' }])
    expect(report).toEqual({ kind: 'image', id: 25, url: 'https://example.com/', title: 'Example Domain', path: '/tmp/a.png' })
  })

  it('takes over a tab it does not manage when the task space has no managed page', async () => {
    const { calls, report } = await runScript({ kind: 'read', space: MINE, structure: false }, [own(25)], [{ page: 'tab-1' }],
      'task.pages = async () => []')
    expect(calls.slice(1, 3)).toEqual([['taskSpace', 25], ['tabs']])
    expect(calls[3]).toEqual(['adopt', 'tab-1'])
    expect(report).toMatchObject({ kind: 'text', text: 'TEXT' })
  })

  it('shows a page for the person in a new task space and keeps only that page', async () => {
    const { calls, report } = await runScript({ kind: 'show', spaceName: 'nstepAgent', url: 'https://e.com/', timeoutMs: 9000 })
    expect(calls).toEqual([
      ['listTaskSpaces'], ['taskSpace', 'nstepAgent'], ['tabs'], ['newPage'],
      ['goto', 'https://e.com/', { timeout: 9000 }], ['finish', { keep: ['p2'] }],
    ])
    expect(report).toEqual({ kind: 'shown', id: 25, url: 'https://example.com/', title: 'Example Domain' })
  })

  it('claims the task space it handed over before and keeps the pages the person still has', async () => {
    // The first and third tabs were kept for the person before and carry no label; the second is still managed.
    const kept = [{ page: 'tab-1' }, { label: 'p3', page: 'tab-2' }, { page: 'tab-3' }]
    const { calls } = await runScript({ kind: 'show', spaceName: 'nstepAgent', url: 'https://e.com/', timeoutMs: 9000 },
      [{ id: 40, name: 'nstepAgent', ownership: 'user' }], kept)
    expect(calls).toEqual([
      ['listTaskSpaces'], ['claimTaskSpace', 40], ['tabs'], ['adopt', 'tab-1'], ['adopt', 'tab-3'], ['newPage'],
      ['goto', 'https://e.com/', { timeout: 9000 }], // The kept labels are the ones the first and third tabs were adopted under.
      ['finish', { keep: ['adopted-1', 'adopted-2', 'p2'] }],
    ])
  })

  it('reports what went wrong instead of leaving the run without an answer', async () => {
    const { report } = await runScript({ kind: 'open', space: MINE, url: 'https://example.com/', timeoutMs: 5000 }, [], [],
      "globalThis.taskSpace = async () => { throw Object.assign(new Error('no such space'), { code: 'EGO_SPACE_GONE' }) }")
    expect(report).toEqual({ kind: 'failed', message: 'no such space', code: 'EGO_SPACE_GONE' })
  })
})
