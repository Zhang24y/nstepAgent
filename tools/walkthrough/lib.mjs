// Shared by the walkthrough scripts: where the trial writes, how to find the page, and a browser.
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/** The throwaway directory of this walkthrough: home, logs, and process ids. Never a dsh in daily use. */
export const WALK_HOME = process.env.NSTEP_WALK_HOME ?? join(process.env.TMPDIR ?? '/tmp', 'nstep-walk')

/** The throwaway directory of the real-model smoke test, which boots the product as shipped. */
export const REAL_HOME = `${WALK_HOME}-real`

/** The throwaway directory of the desktop walkthrough: the shell's home, logs, and process ids. */
export const DESKTOP_HOME = `${WALK_HOME}-desktop`

/**
 * The page URL with its access token, read from the server's log. Callers never print it.
 * @param home - the throwaway directory the server logs to.
 * @returns the URL, or undefined before the server is ready.
 */
export function pageUrl(home = WALK_HOME) {
  if (process.env.NSTEP_URL) return process.env.NSTEP_URL
  let log = ''
  try {
    log = readFileSync(join(home, 'server.log'), 'utf8')
  } catch (error) {
    // No log yet: the server was not started.
  }
  return log.split('\n').find(item => item.startsWith('dsh web: http'))?.split(/\s+/)[2]
}

/** The first option of each question of the welcome questionnaire, in order. The page is read in Chinese. */
const FIRST_OPTIONS = ['每周两三次', '有件具体的事想做出来', '自己瞎试，试出来特别爽', '直接告诉我下一步做什么', '直接说哪儿不对，别绕弯子']

/**
 * Answer the welcome questionnaire a fresh installation asks before the first goal, picking the first option of
 * each of its five questions: the last pick submits the answers, and the page then asks what to learn. A home
 * that answered before shows no questionnaire.
 * @param page - the page, on the Today page.
 * @returns whether a questionnaire was answered.
 */
export async function answerQuestionnaire(page) {
  const today = page.locator('[data-learning-today]')
  const steps = today.getByText(/共 5 步/)
  if ((await steps.count()) === 0) return false
  for (const label of FIRST_OPTIONS) {
    await today.getByRole('button').filter({ hasText: label }).first().click()
    await page.waitForTimeout(250)
  }
  await steps.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {})
  return true
}

/** Installed Playwright modules to try, the one named in `PLAYWRIGHT_MODULE` first. */
async function playwrightModules() {
  const specifiers = [
    ...(process.env.PLAYWRIGHT_MODULE === undefined ? [] : [process.env.PLAYWRIGHT_MODULE]),
    'playwright',
    // The Playwright that ships with the command-line client installed on this machine.
    join(homedir(), '.npm-global/lib/node_modules/@playwright/cli/node_modules/playwright/index.mjs'),
  ]
  const modules = []
  for (const specifier of specifiers) {
    try {
      modules.push([await import(specifier), specifier])
    } catch (error) {
      // Not installed here; the next one may be.
    }
  }
  return modules
}

/** The newest headless Chromium that a Playwright installation already downloaded, if any. */
function cachedHeadlessShell() {
  const roots = [join(homedir(), 'Library', 'Caches', 'ms-playwright'), join(homedir(), '.cache', 'ms-playwright')]
  const executables = [
    'chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'chrome-headless-shell-mac-x64/chrome-headless-shell',
    'chrome-headless-shell-linux64/chrome-headless-shell',
  ]
  const prefix = 'chromium_headless_shell-'
  const found = []
  for (const root of roots) {
    let names = []
    try {
      names = readdirSync(root)
    } catch (error) {
      // No Playwright cache there.
    }
    for (const name of names.filter(item => item.startsWith(prefix))) {
      for (const executable of executables) {
        const path = join(root, name, executable)
        if (existsSync(path)) found.push({ path, build: Number(name.slice(prefix.length)) })
      }
    }
  }
  // The newest build serves every Playwright module that finds it.
  return found.sort((left, right) => right.build - left.build)[0]?.path
}

/**
 * Launch a headless Chromium. `PLAYWRIGHT_MODULE` names a Playwright installation and
 * `PLAYWRIGHT_CHROMIUM` a browser executable when the ones on this machine do not go together.
 * @returns the browser.
 */
export async function launch() {
  const problems = []
  for (const [playwright, specifier] of await playwrightModules()) {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM || cachedHeadlessShell()
    try {
      return await playwright.chromium.launch({ headless: true, ...(executablePath === undefined ? {} : { executablePath }) })
    } catch (error) {
      problems.push(`${specifier}: ${String(error?.message ?? error).split('\n')[0]}`)
    }
  }
  throw new Error(`No headless Chromium could be launched. Install one with "npx playwright install chromium", or name a browser executable in PLAYWRIGHT_CHROMIUM.\n${problems.join('\n')}`)
}

/**
 * The debugging ports of the walkthrough's desktop shell, as its launcher wrote them down when it started the
 * shell. Ports given by hand are refused when they differ from those: another desktop shell may be listening
 * on them, and a shell a person has open is never driven.
 * @param given - `NSTEP_WALK_ATTACH` and `NSTEP_WALK_MAIN` as given on the environment, either possibly undefined.
 * @returns the renderer debugging address and the inspector port of the main process, or undefined when no
 *   launcher of this walkthrough's shell wrote them down.
 * @throws {Error} when ports were given by hand and are not the ones the shell was started on.
 */
export function desktopPorts(given = { attach: process.env.NSTEP_WALK_ATTACH, main: process.env.NSTEP_WALK_MAIN }) {
  let written = ''
  try {
    written = readFileSync(join(DESKTOP_HOME, 'ports'), 'utf8')
  } catch (error) {
    // No shell of this walkthrough was started, or its launcher wrote no ports down.
  }
  const values = Object.fromEntries(written.split('\n').filter(line => line.includes('=')).map(line => {
    const at = line.indexOf('=')
    return [line.slice(0, at), line.slice(at + 1)]
  }))
  if (values.NSTEP_WALK_ATTACH === undefined || values.NSTEP_WALK_MAIN === undefined) return undefined
  if ((given.attach !== undefined && given.attach !== values.NSTEP_WALK_ATTACH) || (given.main !== undefined && given.main !== values.NSTEP_WALK_MAIN)) {
    throw new Error(`the ports given by hand (${String(given.attach ?? '')} and ${String(given.main ?? '')}) are not the ones the walkthrough's shell was started on (${values.NSTEP_WALK_ATTACH} and ${values.NSTEP_WALK_MAIN})`)
  }
  return { attach: values.NSTEP_WALK_ATTACH, main: values.NSTEP_WALK_MAIN }
}

/**
 * Attach to the product window of a desktop shell that is already running, over its renderer debugging port.
 * The shell is started with `dev:desktop`, which opens that port.
 * @param cdpUrl - `http://127.0.0.1:<port>` of the shell's renderer debugging port.
 * @returns the browser connection and the product page.
 */
export async function attachDesktop(cdpUrl) {
  const problems = []
  for (const [playwright, specifier] of await playwrightModules()) {
    try {
      // The window keeps the color scheme and focus state the desktop shell gave it. Without `noDefaults`
      // Playwright emulates a light scheme on the page, which then disagrees with a window the system paints dark.
      const browser = await playwright.chromium.connectOverCDP(cdpUrl, { timeout: 20000, noDefaults: true })
      const page = browser.contexts().flatMap(context => context.pages()).find(candidate => candidate.url().startsWith('dsh-app://app'))
      if (page === undefined) throw new Error('no product page is open in the desktop shell')
      return { browser, page }
    } catch (error) {
      problems.push(`${specifier}: ${String(error?.message ?? error).split('\n')[0]}`)
    }
  }
  throw new Error(`Could not attach to the desktop shell at ${cdpUrl}.\n${problems.join('\n')}`)
}

/**
 * Evaluate an expression in the main process of a desktop shell that runs with its inspector open, as the
 * development launcher opens it. `electron` in the expression is the Electron module.
 * @param port - the main process's inspector port.
 * @param expression - the expression to evaluate; a promise it returns is waited for.
 * @returns the value of the expression.
 * @throws {Error} when no inspector answers on the port, when it does not answer within 15 seconds, or when
 *   the expression throws.
 */
export async function evaluateInDesktopMain(port, expression) {
  const inspector = `the inspector on port ${String(port)}`
  const listing = await fetch(`http://127.0.0.1:${String(port)}/json`, { signal: AbortSignal.timeout(5000) })
    .then(reply => reply.json())
    .catch(() => [])
  const target = listing.find(item => item.webSocketDebuggerUrl)?.webSocketDebuggerUrl
  if (target === undefined) throw new Error(`${inspector} is not listening`)
  const socket = new WebSocket(target)
  // An inspector that is alive and does not answer must end the walkthrough, not leave it waiting.
  const bounded = (promise, ms, refuse) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`${inspector} ${refuse}`)) }, ms)
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
  try {
    await bounded(new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', () => { reject(new Error(`${inspector} refused the connection`)) }, { once: true })
    }), 5000, 'did not take the connection')
    const answer = new Promise((resolve, reject) => {
      const gone = (why) => { reject(new Error(`${inspector} ${why}`)) }
      socket.addEventListener('close', () => { gone('closed before it answered') })
      socket.addEventListener('error', () => { gone('failed before it answered') })
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(String(event.data))
        if (message.id === 1) resolve(message)
      })
    })
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression: `(() => { const electron = process.mainModule.require('electron'); return (${expression}) })()`,
      returnByValue: true, awaitPromise: true,
    } }))
    const message = await bounded(answer, 15000, 'did not answer in time')
    const failure = message.result?.exceptionDetails?.exception?.description
    if (failure !== undefined) throw new Error(failure)
    return message.result?.result?.value
  } finally {
    socket.close()
  }
}

/**
 * A headless browser on the product: 1440 by 900 at single scale, in Chinese, as a system set to light
 * paints it. `open()` then loads the Today page; nothing is loaded before, so what the page logs while it
 * loads is still heard by listeners added first.
 * @returns the frame.
 */
export async function browserFrame() {
  const browser = await launch()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN', acceptDownloads: true })
  const page = await context.newPage()
  return {
    page, shell: false, narrow: [768, 375],
    open: async () => {
      const url = pageUrl()
      if (!url) throw new Error('no server log with a ready line; run nstep-up.sh first')
      await page.goto(url, { waitUntil: 'load' })
    },
    paint: (scheme) => page.emulateMedia({ colorScheme: scheme }),
    resize: async (width, height) => {
      await page.setViewportSize({ width, height })
    },
    saved: async (trigger) => {
      const waiting = page.waitForEvent('download', { timeout: 15000 })
      await trigger()
      return { name: (await waiting).suggestedFilename() }
    },
    consoleLines: () => [],
    finish: async () => {
      await browser.close()
    },
  }
}

/**
 * The product window of a desktop shell that is already running, in place of a browser (`nstep-up-desktop.sh`
 * starts one). The window is out of sight, from the shell's own first moment, and is 1440 by 900. `open()` waits for
 * the page the shell loaded, then has a system set to light paint it, as the browser frame is painted; what the
 * page wrote to the console since it loaded is in the shell's log (`consoleLines()`). The window's own minimum
 * width is the narrowest width it is squeezed to, where the browser frame takes a phone's. A download is written
 * to `outDir` without the shell's save dialog.
 * @param cdpUrl - `http://127.0.0.1:<port>` of the shell's renderer debugging port.
 * @param mainPort - inspector port of the shell's main process, which owns the window, its fill, and downloads.
 * @param outDir - where a download the walkthrough asks for is written.
 * @throws {Error} when the shell on these ports is not the one started on the walkthrough's throwaway home by
 *   nstep-up-desktop.sh, or when its window is on a display: a desktop shell a person has open is never driven.
 * @returns the frame.
 */
export async function desktopFrame(cdpUrl, mainPort, outDir) {
  const { browser, page } = await attachDesktop(cdpUrl)
  const main = (expression) => evaluateInDesktopMain(mainPort, expression)
  const window = 'electron.BrowserWindow.getAllWindows()[0]'
  const leave = async (problem) => {
    await browser.close()
    throw new Error(problem)
  }
  // Only the walkthrough's own shell is driven: the one started on the throwaway home.
  const home = await main('process.env.DSH_HOME')
  const own = join(DESKTOP_HOME, 'home')
  let same = false
  try {
    same = typeof home === 'string' && realpathSync(home) === realpathSync(own)
  } catch (error) {
    // A home that does not exist is not the walkthrough's.
  }
  if (!same) await leave(`the desktop shell on these ports runs on ${String(home)}, not on the walkthrough's ${own}`)
  // It was started by nstep-up-desktop.sh, whose shell keeps its windows out of sight and answers its dialogs.
  const kept = await main('globalThis.__nstepWalkShell === true')
  if (kept !== true) await leave('the desktop shell on these ports was not started by nstep-up-desktop.sh')
  // The shell was started with its window out of sight; it stays so, and the page keeps drawing.
  const outOfSight = await main(`(() => { if (${window}.isVisible()) return false; ${window}.webContents.setBackgroundThrottling(false); return true })()`)
  if (outOfSight !== true) await leave('a window of the walkthrough shell is on a display; start it with nstep-up-desktop.sh')
  const minWidth = await main(`(() => { ${window}.setContentSize(1440, 900); return ${window}.getMinimumSize()[0] })()`)
  const paint = (scheme) => main(`(() => { electron.nativeTheme.themeSource = ${JSON.stringify(scheme)}; return true })()`)
  await page.waitForFunction(() => innerWidth === 1440 && innerHeight === 900, undefined, { timeout: 15000 })
  const shellLog = join(DESKTOP_HOME, 'shell.log')
  return {
    page, browser, shell: true, narrow: [768, minWidth],
    open: async () => {
      if (!existsSync(shellLog)) await leave(`no shell log at ${shellLog}: run the walkthrough with the NSTEP_WALK_HOME the shell was started with`)
      await page.waitForSelector('[data-slot]', { timeout: 30000 })
      // The page loads with the appearance the learner chose; a system set to light paints it from then on.
      await page.waitForTimeout(1500)
      await paint('light')
      await page.waitForFunction(() => !matchMedia('(prefers-color-scheme: dark)').matches, undefined, { timeout: 10000 })
    },
    // The shell writes every line of the page's console to its log, from the first one.
    consoleLines: () => readFileSync(shellLog, 'utf8').split('\n').filter(line => line.includes(':CONSOLE'))
      .map(line => `[console] ${String(/CONSOLE[^"]*"(.*)"/.exec(line)?.[1] ?? line).slice(0, 300)}`),
    paint,
    resize: async (width, height) => {
      await main(`(() => { ${window}.setContentSize(${String(width)}, ${String(height)}); return true })()`)
      await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [width, height], { timeout: 15000 })
    },
    saved: async (trigger) => {
      await main(`(() => {
        const session = electron.session.defaultSession
        globalThis.__nstepWalkDownload = { state: 'armed' }
        const handler = (_event, item) => {
          session.off('will-download', handler)
          const record = globalThis.__nstepWalkDownload
          // A save the shell asks about is offered under the name the page gave it; Chromium's own is a blob's.
          const offered = typeof item.getSaveDialogOptions === 'function' ? item.getSaveDialogOptions()?.defaultPath : undefined
          record.name = offered === undefined ? item.getFilename() : offered.split('/').pop()
          record.state = 'started'
          item.setSavePath(${JSON.stringify(resolve(outDir))} + '/' + record.name)
          item.once('done', (_event, state) => { record.state = state })
        }
        session.on('will-download', handler)
        return true
      })()`)
      await trigger()
      return main(`new Promise((resolve) => {
        const deadline = Date.now() + 15000
        const poll = () => {
          const record = globalThis.__nstepWalkDownload
          if (record.state !== 'armed' && record.state !== 'started') return resolve(record)
          if (Date.now() > deadline) return resolve({ state: 'timeout', name: record.name })
          setTimeout(poll, 100)
        }
        poll()
      })`)
    },
    finish: async () => {
      await paint('system')
      await browser.close()
    },
  }
}

/**
 * Read every conversation log of a throwaway home: what the model was asked, what it wrote, and what
 * its tools answered. A log is a run of zstd frames, one for each write, each of JSON lines.
 * @param home - the throwaway directory whose `home` holds the conversations.
 * @returns the events of every conversation, each with the name of its conversation.
 */
export function sessionEvents(home) {
  const root = join(home, 'home', 'sessions')
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const out = []
  let spaces = []
  try {
    spaces = readdirSync(root)
  } catch (error) {
    // No conversations were kept here.
  }
  for (const space of spaces) {
    const dir = join(root, space)
    let names = []
    try {
      names = readdirSync(dir)
    } catch (error) {
      // Not a directory of conversations.
    }
    for (const name of names) {
      const file = join(dir, name, 'session.v4.jsonl.zstd')
      if (!existsSync(file)) continue
      const bytes = readFileSync(file)
      const starts = []
      for (let at = bytes.indexOf(magic); at !== -1; at = bytes.indexOf(magic, at + 4)) starts.push(at)
      const pieces = []
      let first = 0
      while (first < starts.length) {
        // The frame's own bytes may hold the mark of the next one: grow the piece until it reads.
        let next = first + 1
        for (;;) {
          try {
            pieces.push(zstdDecompressSync(bytes.subarray(starts[first], next < starts.length ? starts[next] : bytes.length)))
            break
          } catch {
            if (next >= starts.length) break
            next += 1
          }
        }
        first = next
      }
      for (const line of Buffer.concat(pieces).toString('utf8').split('\n')) {
        if (line !== '') out.push({ session: name, event: JSON.parse(line) })
      }
    }
  }
  return out
}
