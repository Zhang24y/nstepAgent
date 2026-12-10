#!/usr/bin/env node
// Fill the Desktop primary runtime's verified download cache for one packaging target, from mirrors this machine can
// reach. `pnpm run clean` removes that cache (apps/desktop/.desktop-build/downloads) together with the rest of
// apps/desktop/.desktop-build; without it the dev launcher and the packaging script download the Python interpreter from
// GitHub and the Python libraries from files.pythonhosted.org, which are too slow here to finish. The Node archive keeps its
// own address and is left to the launcher. Every file is checked against the sha256 in scripts/primary-runtime/lock.json
// before it is cached; a file whose checksum does not match is not kept.
//   node tools/desktop/fill-primary-runtime-cache.mjs [mac-arm64|mac-x64|win-x64|linux-x64|linux-arm64]
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repository = resolve(import.meta.dirname, '..', '..')
const lock = JSON.parse(readFileSync(join(repository, 'scripts/primary-runtime/lock.json'), 'utf8'))
const target = process.argv[2] ?? 'mac-arm64'
if (lock.targets[target] === undefined) {
  console.error(`fill-primary-runtime-cache: unknown target "${target}"; the lock has ${Object.keys(lock.targets).join(', ')}`)
  process.exit(1)
}
const cache = join(repository, 'apps/desktop/.desktop-build/downloads')
const scratch = join(tmpdir(), 'nstep-primary-runtime-downloads')
mkdirSync(cache, { recursive: true })
mkdirSync(scratch, { recursive: true })

const pythonArchive = `cpython-${lock.pythonVersion}+${lock.pythonRelease}-${lock.targets[target].pythonTarget}-install_only_stripped.tar.gz`
const assets = [
  {
    name: pythonArchive,
    sha256: lock.targets[target].pythonSha256,
    mirrors: [
      `https://registry.npmmirror.com/-/binary/python-build-standalone/${lock.pythonRelease}/${encodeURIComponent(pythonArchive)}`,
    ],
  },
  ...[...lock.targets[target].wheels, ...lock.wheels].map(wheel => ({
    name: wheel.url.split('/').pop(),
    sha256: wheel.sha256,
    mirrors: [wheel.url.replace('https://files.pythonhosted.org/', 'https://pypi.tuna.tsinghua.edu.cn/'), wheel.url],
  })),
]

const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex')

let missing = 0
for (const asset of assets) {
  const cached = join(cache, asset.sha256)
  if (existsSync(cached) && statSync(cached).size > 0 && sha256(cached) === asset.sha256) {
    console.log(`cached   ${asset.name}`)
    continue
  }
  let stored = false
  for (const url of asset.mirrors) {
    const host = new URL(url).host
    const part = join(scratch, `${asset.sha256}.part`)
    rmSync(part, { force: true })
    try {
      execFileSync('curl', ['-fLsS', '--retry', '3', '--max-time', '420', '-o', part, url], {
        stdio: ['ignore', 'ignore', 'pipe'], timeout: 450_000,
      })
    } catch (error) {
      console.log(`failed   ${asset.name} from ${host}: ${String(error.stderr ?? error.message).trim().slice(0, 120)}`)
      continue
    }
    if (sha256(part) !== asset.sha256) {
      console.log(`rejected ${asset.name}: checksum does not match the lock (${host})`)
      rmSync(part, { force: true })
      continue
    }
    renameSync(part, cached)
    console.log(`fetched  ${asset.name} (${(statSync(cached).size / 1048576).toFixed(1)} MB) from ${host}`)
    stored = true
    break
  }
  if (!stored) {
    console.log(`missing  ${asset.name}`)
    missing += 1
  }
}
rmSync(scratch, { recursive: true, force: true })
process.exitCode = missing === 0 ? 0 : 1
