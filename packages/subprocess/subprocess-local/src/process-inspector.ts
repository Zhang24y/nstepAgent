/** Linux process-group liveness read from `/proc`, for the ordinary managed range. */

import { readFileSync, readdirSync } from 'node:fs'

/** Testable boundary around the `/proc` filesystem reads. */
export interface ProcessInspectorInternals {
  readFile(path: string): string
  readDir(path: string): string[]
}

/* v8 ignore start -- thin OS bindings; injected logic is unit-tested and real platform composition exercises them. */
const DEFAULT_INTERNALS: ProcessInspectorInternals = {
  readFile: path => readFileSync(path, 'utf8'),
  readDir: path => readdirSync(path),
}
/* v8 ignore stop */

interface ProcStat {
  pid: number
  parentPid: number
  pgrp: number
  session: number
  state: string
  ttyDevice: number
  tpgid: number
  started: string
}

/**
 * Parse fields used from Linux `/proc/<pid>/stat`, including parenthesized comm text.
 * @param text - complete stat line.
 * @returns Parsed identity/group fields, or undefined for malformed input.
 */
export function parseProcStat(text: string): ProcStat | undefined {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open <= 0 || close <= open) return undefined
  const pid = Number(text.slice(0, open).trim())
  const rest = text.slice(close + 2).trim().split(/\s+/)
  const state = rest[0] || ''
  const parentPid = Number(rest[1])
  const pgrp = Number(rest[2])
  const session = Number(rest[3])
  const ttyDevice = Number(rest[4])
  const tpgid = Number(rest[5])
  const started = rest[19]
  if (![pid, parentPid, pgrp, session, ttyDevice, tpgid].every(Number.isSafeInteger)
    || state.length !== 1 || started === undefined) return undefined
  return { pid, parentPid, pgrp, session, state, ttyDevice, tpgid, started }
}

function readLinuxStat(internals: ProcessInspectorInternals, pid: number): ProcStat | undefined {
  try {
    return parseProcStat(internals.readFile(`/proc/${pid}/stat`))
  } catch (_unreadableProcEntry) {
    return undefined
  }
}

// Zombie and dead states answer "present in the table" but never "still running".
function quiescent(state: string): boolean {
  return /^[ZXx]$/.test(state)
}

/**
 * Find an executing member of a Linux process group. `false` means the group
 * contains only zombie/dead entries; `undefined` means the process table could
 * not prove either outcome. A still-executing `knownMember` is returned from
 * its own stat entry without enumerating `/proc`, so repeated polls of a
 * long-lived group cost one file read instead of one per host process.
 * @param processGroupId - POSIX process-group id to inspect.
 * @param knownMember - member PID returned by an earlier call, if any.
 * @param internals - injectable process-table operations.
 * @returns An executing member's PID; `false` when every group entry is
 * zombie/dead; `undefined` when `/proc` is unreadable or lists no group entry.
 */
export function linuxProcessGroupLiveMember(
  processGroupId: number,
  knownMember?: number,
  internals: ProcessInspectorInternals = DEFAULT_INTERNALS,
): number | false | undefined {
  if (knownMember !== undefined) {
    const known = readLinuxStat(internals, knownMember)
    if (known?.pgrp === processGroupId && !quiescent(known.state)) return knownMember
  }
  let entries: string[]
  try {
    entries = internals.readDir('/proc')
  } catch (_unreadableProcDirectory) {
    return undefined
  }
  let matched = false
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue
    const stat = readLinuxStat(internals, Number(entry))
    if (stat?.pgrp !== processGroupId) continue
    matched = true
    if (!quiescent(stat.state)) return stat.pid
  }
  return matched ? false : undefined
}
