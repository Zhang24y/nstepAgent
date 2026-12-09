import { describe, expect, it } from 'vitest'
import { linuxProcessGroupLiveMember, parseProcStat } from '@deepseek-ai/dsh-subprocess-local/src/process-inspector.ts'
import type { ProcessInspectorInternals } from '@deepseek-ai/dsh-subprocess-local/src/process-inspector.ts'

function stat(
  pid: number,
  pgrp: number,
  session: number,
  tpgid: number,
  started: string,
  parentPid = 1,
  state = 'S',
  ttyDevice = 99,
): string {
  const rest = [state, String(parentPid), String(pgrp), String(session), String(ttyDevice), String(tpgid)]
  while (rest.length < 19) rest.push('0')
  rest.push(started)
  return `${pid} (command with space) ${rest.join(' ')}`
}

function fakeInternals() {
  const files = new Map<string, string>()
  const dirs = new Map<string, string[]>()
  const internals: ProcessInspectorInternals = {
    readFile(path) {
      const value = files.get(path)
      if (value === undefined) throw new Error(`missing ${path}`)
      return value
    },
    readDir(path) {
      const value = dirs.get(path)
      if (value === undefined) throw new Error(`missing ${path}`)
      return value
    },
  }
  return { internals, files, dirs }
}

describe('Linux process-group liveness', () => {
  it('treats zombie-only process groups as quiescent and fails closed when unobservable', () => {
    const fake = fakeInternals()
    expect(linuxProcessGroupLiveMember(77, undefined, fake.internals)).toBeUndefined()

    fake.dirs.set('/proc', ['self', '10', '11', '12'])
    fake.files.set('/proc/10/stat', stat(10, 77, 10, -1, '500', 1, 'Z'))
    fake.files.set('/proc/11/stat', stat(11, 77, 10, -1, '501', 1, 'X'))
    fake.files.set('/proc/12/stat', stat(12, 88, 12, -1, '502'))
    expect(linuxProcessGroupLiveMember(77, undefined, fake.internals)).toBe(false)
    expect(linuxProcessGroupLiveMember(99, undefined, fake.internals)).toBeUndefined()

    fake.files.set('/proc/11/stat', stat(11, 77, 10, -1, '501'))
    expect(linuxProcessGroupLiveMember(77, undefined, fake.internals)).toBe(11)
  })

  it('rechecks a known live group member without enumerating /proc', () => {
    const fake = fakeInternals()
    let scans = 0
    fake.internals.readDir = (path) => {
      scans += 1
      return fake.dirs.get(path) ?? []
    }
    fake.dirs.set('/proc', ['10', '11', '12'])
    fake.files.set('/proc/10/stat', stat(10, 77, 10, -1, '500', 1, 'Z'))
    fake.files.set('/proc/11/stat', stat(11, 77, 10, -1, '501'))
    fake.files.set('/proc/12/stat', stat(12, 77, 10, -1, '502'))
    expect(linuxProcessGroupLiveMember(77, 11, fake.internals)).toBe(11)
    expect(scans).toBe(0)

    fake.files.set('/proc/11/stat', stat(11, 77, 10, -1, '501', 1, 'Z'))
    expect(linuxProcessGroupLiveMember(77, 11, fake.internals)).toBe(12)
    fake.files.set('/proc/12/stat', stat(12, 88, 12, -1, '502'))
    expect(linuxProcessGroupLiveMember(77, 12, fake.internals)).toBe(false)
    fake.files.delete('/proc/12/stat')
    expect(linuxProcessGroupLiveMember(77, 12, fake.internals)).toBe(false)
    expect(scans).toBe(3)
  })

  it('parses the identity and group fields of a stat line', () => {
    expect(parseProcStat('bad')).toBeUndefined()
    expect(parseProcStat('1 () ')).toBeUndefined()
    expect(parseProcStat('1 () S')).toBeUndefined()
    expect(parseProcStat(stat(10, 20, 30, 40, '500', 1, 'SS'))).toBeUndefined()
    expect(parseProcStat(stat(10, 20, 30, 40, '500'))).toEqual({ pid: 10, parentPid: 1, pgrp: 20, session: 30, state: 'S', ttyDevice: 99, tpgid: 40, started: '500' })
  })
})
