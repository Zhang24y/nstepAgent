// Shared by the walkthrough scripts: where the trial writes, how to find the page, and a browser.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The throwaway directory of this walkthrough: home, logs, and process ids. Never a dsh in daily use. */
export const WALK_HOME = process.env.NSTEP_WALK_HOME ?? join(process.env.TMPDIR ?? '/tmp', 'nstep-walk')

/** The throwaway directory of the real-model smoke test, which boots the product as shipped. */
export const REAL_HOME = `${WALK_HOME}-real`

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
  } catch {
    // No log yet: the server was not started.
  }
  return log.split('\n').find(item => item.startsWith('dsh web: http'))?.split(/\s+/)[2]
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
    } catch {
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
    } catch {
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
 * Attach to the product window of a desktop shell that is already running, over its renderer debugging port.
 * The shell is started with `dev:desktop`, which opens that port.
 * @param cdpUrl - `http://127.0.0.1:<port>` of the shell's renderer debugging port.
 * @returns the browser connection and the product page.
 */
export async function attachDesktop(cdpUrl) {
  const problems = []
  for (const [playwright, specifier] of await playwrightModules()) {
    try {
      const browser = await playwright.chromium.connectOverCDP(cdpUrl, { timeout: 20000 })
      const page = browser.contexts().flatMap(context => context.pages()).find(candidate => candidate.url().startsWith('dsh-app://app'))
      if (page === undefined) throw new Error('no product page is open in the desktop shell')
      return { browser, page }
    } catch (error) {
      problems.push(`${specifier}: ${String(error?.message ?? error).split('\n')[0]}`)
    }
  }
  throw new Error(`Could not attach to the desktop shell at ${cdpUrl}.\n${problems.join('\n')}`)
}
