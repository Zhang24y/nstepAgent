/** Packaged runtime HTTP admission, the services its profile provides, and Office skill probe results. */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import * as DesktopAuthentication from '@deepseek-ai/dsh-host-authentication-desktop'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Product } from '../src/product.ts'
import { assertOfficeSkillsLoadable, smokeDesktopRuntime } from '../scripts/smoke-runtime.ts'
import { runtimeFixture } from './runtime-fixture.ts'

const boundary = vi.hoisted(() => ({
  start: vi.fn<() => Promise<{ url: string; injections: []; authenticationCookie: string }>>(),
  stop: vi.fn(async () => {}),
  run: vi.fn<(_executable: string, _args: string[], _options: { cwd?: string }) => Promise<{ stdout: string; stderr: string }>>(),
}))
vi.mock('../src/host-process.ts', () => ({
  DesktopHostProcess: class {
    start = boundary.start
    stop = boundary.stop
  },
}))
vi.mock('node:child_process', async (importOriginal) => {
  const { promisify } = await import('node:util')
  return { ...await importOriginal<typeof import('node:child_process')>(),
    execFile: Object.assign(vi.fn(), { [promisify.custom]: boundary.run }) }
})
afterEach(() => {
  boundary.start.mockReset()
  boundary.stop.mockClear()
  boundary.run.mockReset()
  vi.doUnmock('../src/product.ts')
  vi.restoreAllMocks()
})

/** Load the smoke for a product whose profile provides what `capabilities` switches on; the module is fresh, so it reads that product. */
async function smokeWith(
  capabilities: Partial<Pick<Product, 'pluginInstallation' | 'officeDocuments'>>,
): Promise<typeof import('../scripts/smoke-runtime.ts')> {
  vi.doMock('../src/product.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/product.ts')>()
    return { ...actual, PRODUCT: { ...actual.PRODUCT, ...capabilities } }
  })
  vi.resetModules()
  return import('../scripts/smoke-runtime.ts')
}

type Services = Record<'officeKit' | 'pluginManager' | 'skills', boolean>
/** What the probes find in a profile that provides neither plugin installation nor Office documents. */
const absent: Services = { officeKit: false, pluginManager: false, skills: false }

const loadedSkills = [
  { name: 'office', bytes: 1317 },
]

/**
 * Stand in for the packaged runtime behind a real Host web server: HTTP admission is real, the probes answer from a fixture.
 * @param services - Answers the probe for the profile's services, one per call.
 * @returns The readiness cookie, the requests that reached the server, where the smoke wrote its home, and how to run it.
 */
async function packagedRuntime(services: () => Services = () => absent): Promise<{
  cookie: string
  requests: { path: string | undefined; cookie: string | undefined }[]
  smokeHome: () => string | undefined
  smoke: (run: typeof smokeDesktopRuntime) => Promise<void>
}> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-smoke-auth-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (!isAbsolute(root) || dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('dsh-smoke-auth-')) {
      throw new Error(`refusing unexpected fixture cleanup path: ${root}`)
    }
    await rm(root, { recursive: true, force: true })
  })
  const runtime = runtimeFixture(join(root, 'payload'))
  const resources = join(root, 'runtime')
  const primary = join(resources, 'primary-runtime')
  mkdirSync(primary, { recursive: true })
  writeFileSync(join(primary, 'runtime.json'), JSON.stringify({
    desktopVersion: '1.0.0', platform: process.platform, arch: process.arch,
    python: '3.12.0', pythonPackages: {},
  }))
  const secret = Buffer.alloc(32, 7).toString('base64url')
  const cookie = `dsh-desktop-session=${secret}`
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
  await ctx.plugin(Connection).await()
  await ctx.plugin(DesktopAuthentication, { readSecret: () => secret }).await()
  const requests: { path: string | undefined; cookie: string | undefined }[] = []
  ctx.on('webserver/request', async (request, _response, next) => {
    requests.push({ path: request.url, cookie: request.headers.cookie })
    await next()
  })
  ctx.effect(() => ctx.webServer.registerFallback({
    handler(request, response) {
      const path = request.url
      if (path === '/') response.end('<html>packaged fixture</html>')
      else if (path === '/desktop-smoke') response.end('plugin route ready')
      else if (path === '/desktop-smoke-services') response.end(JSON.stringify(services()))
      else if (path === '/desktop-smoke-install') response.end('{}')
      else if (path === '/desktop-smoke-installed') response.end('installed plugin ready')
      else if (path === '/desktop-smoke-skills') response.end(JSON.stringify(loadedSkills))
      else if (path?.startsWith('/desktop-smoke-office/')) response.end('%PDF-1.7\nfixture\n%%EOF')
      else if (path?.startsWith('/desktop-smoke-office-operations/')) response.end(JSON.stringify({
        images: ['89504e470d0a1a0a'], converted: '504b0304', recalculated: path.endsWith('/xlsx') ? '504b0304' : null,
      }))
      else response.writeHead(404).end()
    },
  }))
  boundary.start.mockResolvedValue({ url: ctx.webServer.getOrigin(), injections: [], authenticationCookie: cookie })
  let smokeHome: string | undefined
  // Only package-manager and Office subprocess work is substituted; HTTP admission is real.
  boundary.run.mockImplementation(async (_executable, args, options) => {
    if (options.cwd === undefined) {
      const home = args.at(-1)!
      for (const extension of ['docx', 'xlsx', 'pptx']) writeFileSync(join(home, `input.${extension}`), 'fixture')
    } else {
      const home = options.cwd
      smokeHome = home
      const installed = join(home, 'profiles', 'desktop', 'node_modules', 'desktop-installed-smoke-plugin')
      if (args.includes('add')) cpSync(join(home, 'desktop-installed-smoke-plugin'), installed, { recursive: true })
      else {
        if (!args.includes('remove') || !isAbsolute(home) || dirname(home) !== resolve(tmpdir())
          || !basename(home).startsWith('dsh-desktop-smoke-')) throw new Error('unexpected package-manager fixture operation')
        expect(readFileSync(join(installed, 'index.js'), 'utf8')).toContain('installed plugin ready')
        rmSync(installed, { recursive: true })
      }
    }
    return { stdout: '', stderr: '' }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  return {
    cookie, requests, smokeHome: () => smokeHome,
    smoke: run => run(join(root, 'payload'), process.execPath, runtime, {}, resources),
  }
}

const installProbes = ['/desktop-smoke-install', '/desktop-smoke-installed']
const officeProbes = [
  '/desktop-smoke-skills',
  '/desktop-smoke-office/docx', '/desktop-smoke-office/xlsx', '/desktop-smoke-office/pptx',
  '/desktop-smoke-office-operations/docx', '/desktop-smoke-office-operations/xlsx', '/desktop-smoke-office-operations/pptx',
]

it('uses the private readiness Cookie for every probe of a product without plugin installation or Office documents', async () => {
  const fixture = await packagedRuntime()
  await fixture.smoke(smokeDesktopRuntime)
  expect(fixture.requests.map(request => request.path)).toEqual(['/', '/desktop-smoke', '/desktop-smoke-services'])
  expect(fixture.requests.every(request => request.cookie === fixture.cookie)).toBe(true)
  // No Office document is written for probes that do not run.
  expect(boundary.run.mock.calls.filter(([, , options]) => options?.cwd === undefined)).toEqual([])
  expect(boundary.stop).toHaveBeenCalledOnce()
  expect(fixture.smokeHome()).toBeDefined()
  expect(existsSync(fixture.smokeHome()!)).toBe(false)
})

describe('assertOfficeSkillsLoadable', () => {
  it('accepts the office skill with a nonempty body and no path', () => {
    expect(() => { assertOfficeSkillsLoadable(loadedSkills) }).not.toThrow()
  })

  it('rejects an empty office skill and reports every result', () => {
    const results = [...loadedSkills.map(skill => ({ ...skill, bytes: 0 })), { name: 'other', bytes: 10 }]
    expect(() => { assertOfficeSkillsLoadable(results) }).toThrow(
      `desktop runtime: packaged Office skills are not loadable: ${JSON.stringify(results)}`,
    )
  })

  it('rejects results missing the office skill', () => {
    const results = [{ name: 'office-docx', bytes: 4543 }]
    expect(() => { assertOfficeSkillsLoadable(results) }).toThrow(
      `desktop runtime: packaged Office skills are not loadable: ${JSON.stringify(results)}`,
    )
  })

  it('ignores empty results for skills other than office', () => {
    expect(() => { assertOfficeSkillsLoadable([...loadedSkills, { name: 'other', bytes: 0 }]) }).not.toThrow()
  })
})

describe('a product whose profile provides plugin installation or Office documents', () => {
  it('probes plugin installation and Office documents once the profile says it provides them', async () => {
    const fixture = await packagedRuntime(() => ({ officeKit: true, pluginManager: true, skills: true }))
    await fixture.smoke((await smokeWith({ pluginInstallation: true, officeDocuments: true })).smokeDesktopRuntime)
    expect(fixture.requests.map(request => request.path)).toEqual([
      '/', '/desktop-smoke', '/desktop-smoke-services', ...installProbes, ...officeProbes,
    ])
    expect(fixture.requests.every(request => request.cookie === fixture.cookie)).toBe(true)
    expect(boundary.stop).toHaveBeenCalledOnce()
  })

  it('waits for a declared service that is still starting', async () => {
    const ready = { ...absent, pluginManager: true }
    let answers = 0
    // The service answers from the third ask on; the first two find it still starting.
    const fixture = await packagedRuntime(() => (answers += 1) > 2 ? ready : { ...absent })
    await fixture.smoke((await smokeWith({ pluginInstallation: true })).smokeDesktopRuntime)
    expect(fixture.requests.map(request => request.path)).toEqual([
      '/', '/desktop-smoke', '/desktop-smoke-services', '/desktop-smoke-services', '/desktop-smoke-services', ...installProbes,
    ])
  })

  it('stops when the profile provides a service the product leaves out', async () => {
    const provided = { ...absent, officeKit: true }
    const fixture = await packagedRuntime(() => provided)
    await expect(fixture.smoke(smokeDesktopRuntime)).rejects.toThrow(
      `desktop runtime: the profile provides ${JSON.stringify(provided)} where the product declares ${JSON.stringify(absent)}`,
    )
    expect(fixture.requests.map(request => request.path)).toEqual(['/', '/desktop-smoke', '/desktop-smoke-services'])
    expect(boundary.stop).toHaveBeenCalledOnce()
    expect(existsSync(fixture.smokeHome()!)).toBe(false)
  })
})
