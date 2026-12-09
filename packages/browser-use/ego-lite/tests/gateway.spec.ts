import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { brandNumber } from '@deepseek-ai/dsh-brand'
import { EGO_LITE_REPORT_PREFIX, EgoLiteError, findEgoLite, readEgoReport, runEgoLite, showInEgoLite } from '@deepseek-ai/dsh-ego-lite'
import type { EgoLiteRequest, EgoLiteSpaceId } from '@deepseek-ai/dsh-ego-lite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

/**
 * A stand-in for the ego-browser command. It reads the script it is given and then behaves as its
 * environment tells it: `ok` reports, `fail` and `broken` end badly, `silent` says nothing useful, `hang` never ends.
 */
const FAKE = `#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
const script = readFileSync(0, 'utf8')
if (process.env.FAKE_SAVE !== undefined) writeFileSync(process.env.FAKE_SAVE, script)
const mode = process.env.FAKE_MODE ?? 'ok'
process.stderr.write('[ego-browser:skill] a line the browser prints besides any report\\n')
if (mode === 'fail') { process.stderr.write('Error: boom\\n'); process.exitCode = 1 }
else if (mode === 'broken') { process.exitCode = 2 }
else if (mode === 'silent') { process.stdout.write('nothing useful\\n') }
else if (mode !== 'hang') { process.stderr.write('${EGO_LITE_REPORT_PREFIX}' + (process.env.FAKE_REPORT ?? '{"kind":"closed","id":7}') + '\\n') }
if (mode === 'hang') setInterval(() => {}, 1000)
`

/** One request every run test sends. */
const REQUEST: EgoLiteRequest = { kind: 'close', space: { name: 'nstepAgent · Example', id: brandNumber<EgoLiteSpaceId>(25) } }

let root = ''
let command = ''
let saved = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-ego-lite-gateway-'))
  command = join(root, 'ego-browser')
  await writeFile(command, FAKE, { mode: 0o755 })
  await chmod(command, 0o755)
  saved = join(root, 'script.js')
  process.env.FAKE_SAVE = saved
})

afterAll(async () => {
  delete process.env.FAKE_SAVE
  await rm(root, { recursive: true, force: true })
})

afterEach(() => {
  for (const name of ['FAKE_MODE', 'FAKE_REPORT']) Reflect.deleteProperty(process.env, name)
})

/** The script the stand-in was last given. */
async function handed(): Promise<string> {
  return await readFile(saved, 'utf8')
}

const outcome = () => runEgoLite(REQUEST, { command, timeoutMs: 5000 })

describe('finding the ego-browser command', () => {
  let a = ''
  let b = ''
  let home = ''
  beforeAll(async () => {
    a = join(root, 'a')
    b = join(root, 'b')
    home = join(root, 'home')
    for (const directory of [a, b, join(home, '.local', 'bin')]) {
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'ego-browser'), '', { mode: 0o755 })
    }
  })

  it('takes the first directory of the PATH that has it', () => {
    expect(findEgoLite('ego-browser', { path: [join(root, 'nowhere'), '', b, a].join(delimiter), home: root, platform: 'darwin' })).toBe(join(b, 'ego-browser'))
  })

  it('looks beside the home directory when the PATH does not have it', () => {
    // An application started from the desktop often inherits a PATH without the person's own directories.
    expect(findEgoLite('ego-browser', { path: '/usr/bin:/bin', home, platform: 'darwin' })).toBe(join(home, '.local', 'bin', 'ego-browser'))
  })

  it('answers undefined when it is installed nowhere that is looked', () => {
    expect(findEgoLite('ego-browser', { path: '/usr/bin:/bin', home: join(root, 'no-home'), platform: 'darwin' })).toBeUndefined()
  })

  it('takes a path as it is given, and refuses one that is not there', () => {
    expect(findEgoLite(command, { path: '', home, platform: 'darwin' })).toBe(command)
    expect(findEgoLite(join(root, 'missing', 'ego-browser'), { path: '', home, platform: 'darwin' })).toBeUndefined()
  })

  it('looks for an executable suffix on Windows', () => {
    expect(findEgoLite('ego-browser', { path: a, home, platform: 'win32' })).toBeUndefined()
  })
})

describe('reading what a run reported', () => {
  it('reads the last report among everything that was printed', () => {
    const output = `noise\n${EGO_LITE_REPORT_PREFIX}{"kind":"closed","id":3}\nmore noise\n${EGO_LITE_REPORT_PREFIX}{"kind":"shown","id":4,"url":"https://a/","title":"A"}\n`
    expect(readEgoReport(output)).toEqual({ kind: 'shown', id: 4, url: 'https://a/', title: 'A' })
  })

  it('reads a report of failure, for the run to raise', () => {
    expect(readEgoReport(`${EGO_LITE_REPORT_PREFIX}{"kind":"failed","message":"gone","code":null}\n`)).toEqual({ kind: 'failed', message: 'gone', code: null })
  })

  it('refuses what is not a report: another kind, text that is not JSON, a number where an identifier belongs', () => {
    expect(readEgoReport(`${EGO_LITE_REPORT_PREFIX}{"kind":"exec","code":"x"}\n`)).toBeUndefined()
    expect(readEgoReport(`${EGO_LITE_REPORT_PREFIX}{not json\n`)).toBeUndefined()
    expect(readEgoReport(`${EGO_LITE_REPORT_PREFIX}{"kind":"closed","id":"7"}\n`)).toBeUndefined()
    expect(readEgoReport(`${EGO_LITE_REPORT_PREFIX}{"kind":"closed","id":7,"extra":{"nested":true}}\n`)).toBeUndefined()
    expect(readEgoReport('nothing')).toBeUndefined()
  })
})

describe.skipIf(process.platform === 'win32')('running one script in ego lite', () => {
  it('hands the generated script to the command and returns the report it printed', async () => {
    const report = await outcome()
    expect(report).toEqual({ kind: 'closed', id: 7 })
    const script = await handed()
    expect(script.startsWith('const main = (async function egoLiteMain(')).toBe(true)
    expect(script).toContain('"kind":"close","space":{"name":"nstepAgent · Example","id":25}')
    expect(script.trimEnd().endsWith(`, (line) => console.log(line), ${JSON.stringify(EGO_LITE_REPORT_PREFIX)});`)).toBe(true)
  })

  it('reports a failure the browser raised as one failed run', async () => {
    process.env.FAKE_REPORT = '{"kind":"failed","message":"no such space","code":"EGO_SPACE_GONE"}'
    await expect(outcome()).rejects.toMatchObject({ name: 'EgoLiteError', code: 'EGO_LITE_FAILED', message: 'ego lite could not do it: no such space' })
  })

  it('names the exit and the last line the browser wrote when a run ends without a report', async () => {
    process.env.FAKE_MODE = 'fail'
    const failure = (error: unknown): EgoLiteError => {
      if (!(error instanceof EgoLiteError)) throw new Error(`the run did not fail as expected: ${String(error)}`)
      return error
    }
    process.env.FAKE_MODE = 'fail'
    const refused = failure(await outcome().then(() => undefined, (error: unknown) => error))
    expect(refused.message).toMatch(/exit 1\): Error: boom$/u)
    process.env.FAKE_MODE = 'broken'
    expect(failure(await outcome().then(() => undefined, (error: unknown) => error)).message).toContain('exit 2')
    process.env.FAKE_MODE = 'silent'
    expect(failure(await outcome().then(() => undefined, (error: unknown) => error)).message).toContain('nothing useful')
  })

  it('ends a run that does not answer in time', async () => {
    process.env.FAKE_MODE = 'hang'
    await expect(runEgoLite(REQUEST, { command, timeoutMs: 300 })).rejects.toMatchObject({ code: 'EGO_LITE_TIMEOUT', message: 'ego lite did not answer within 300 ms' })
  })

  it('ends a run when its signal fires, with the reason it was given', async () => {
    process.env.FAKE_MODE = 'hang'
    const controller = new AbortController()
    const reason = new Error('the conversation was stopped')
    const started = Date.now()
    const running = runEgoLite(REQUEST, { command, timeoutMs: 30_000 }, controller.signal)
    setTimeout(() => { controller.abort(reason) }, 200)
    await expect(running).rejects.toBe(reason)
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('refuses before anything runs when the command is nowhere', async () => {
    await expect(runEgoLite(REQUEST, { command: join(root, 'nowhere', 'ego-browser') })).rejects.toMatchObject({ code: 'EGO_LITE_NOT_INSTALLED' })
  })

  it('reports a command that cannot be started', async () => {
    const quiet = join(root, 'not-executable')
    await writeFile(quiet, FAKE, { mode: 0o644 })
    const notStarted = await runEgoLite(REQUEST, { command: quiet }).then(() => undefined, (error: unknown) => error)
    if (!(notStarted instanceof EgoLiteError)) throw new Error(`the run did not fail as expected: ${String(notStarted)}`)
    expect(notStarted.message).toContain('ego lite could not be started')
  })

  it('shows a page for the person in the task space named for the product', async () => {
    process.env.FAKE_REPORT = '{"kind":"shown","id":40,"url":"https://a/","title":"A"}'
    expect(await showInEgoLite('https://a/', { command, timeoutMs: 8000 })).toEqual({ kind: 'shown', id: 40, url: 'https://a/', title: 'A' })
    expect(await handed()).toContain('"kind":"show","spaceName":"nstepAgent","url":"https://a/","timeoutMs":8000')
  })
})
