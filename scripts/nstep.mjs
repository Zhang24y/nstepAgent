#!/usr/bin/env node
/**
 * Launch nstepAgent from source.
 *
 * It boots the `nstep` profile — the learning product over the Web application — with the learning
 * product's own data directory, agents directory, and port, so it never reads or writes the
 * directories of a dsh in daily use. A value the caller already set in the environment or on the
 * command line always wins.
 *
 *   node scripts/nstep.mjs                      # http://127.0.0.1:3090, browser not opened
 *   node scripts/nstep.mjs --port 3099 --open   # another port, open the browser
 *   node scripts/nstep.mjs --patch overlay.yml  # one more patch layer, as `dsh --patch` takes it
 *
 * Every other argument is passed to the `web` command unchanged.
 */
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root: the directory that holds `apps/` and `scripts/`. */
const ROOT = fileURLToPath(new URL('..', import.meta.url))
/** The learning product's own directory under the home directory. */
const NSTEP_HOME = join(homedir(), '.nstep-agent')
/** The port the learning product serves on; dsh itself serves on 3080. */
const DEFAULT_PORT = '3090'

/**
 * Split the arguments into the ones this script answers and the rest.
 * @param argv - arguments after the script path.
 * @returns the picked options and the arguments to pass through.
 */
function parse(argv) {
  const picked = { port: undefined, open: false, patches: [], profile: undefined }
  const rest = []
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    const value = () => {
      const next = argv[index + 1]
      if (next === undefined) throw new Error(`${argument} needs a value`)
      index += 1
      return next
    }
    switch (argument) {
      case '--port': case '-p': picked.port = value(); break
      case '--open': picked.open = true; break
      case '--patch': picked.patches.push(value()); break
      case '--profile': picked.profile = value(); break
      default: rest.push(argument)
    }
  }
  return { picked, rest }
}

const { picked, rest } = parse(process.argv.slice(2))
// `dsh nstep` boots the learning profile; a patch overlay follows the profile, as `dsh <profile> --patch <overlay>` takes it.
// A profile named on the command line wins.
const launcher = []
if (picked.profile !== undefined) launcher.push('--profile', picked.profile)
else launcher.push('nstep')
for (const patch of picked.patches) launcher.push('--patch', patch)

const child = spawn(process.execPath, [
  '--heapsnapshot-near-heap-limit=1',
  '--report-on-fatalerror',
  '--import', 'tsx/esm',
  join(ROOT, 'apps', 'cli', 'src', 'bin.ts'),
  ...launcher,
  ...(picked.open ? [] : ['--no-open']),
  '--port', picked.port ?? DEFAULT_PORT,
  ...rest,
], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    DSH_HOME: process.env.DSH_HOME || NSTEP_HOME,
    DSH_AGENTS_HOME: process.env.DSH_AGENTS_HOME || join(NSTEP_HOME, 'agents'),
  },
})
child.on('error', (error) => {
  console.error(`nstep: could not start: ${error.message}`)
  process.exit(1)
})
child.on('exit', (code, signal) => {
  process.exit(signal === null ? (code ?? 1) : 1)
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(signal) })
