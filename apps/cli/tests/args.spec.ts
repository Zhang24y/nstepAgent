import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseDshArgs } from '../src/args.ts'

const parse = (argv: string[]) => parseDshArgs(argv, '1.2.3')

/** Return the requested exit code while muting Commander's output and rejecting `process.exit`. */
function exitCode(argv: string[]): number {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('unexpected process.exit') })
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  try {
    const invocation = parse(argv)
    expect(exit).not.toHaveBeenCalled()
    if (invocation.mode !== 'exit') {
      throw new Error(`expected ${JSON.stringify(argv)} to return mode "exit", got ${JSON.stringify(invocation)}`)
    }
    return invocation.exitCode
  } finally {
    vi.restoreAllMocks()
  }
}

afterEach(() => { vi.restoreAllMocks() })

describe('parseDshArgs', () => {
  it('routes profile boots and shorthand, handing the rest to the app', () => {
    expect(parse(['--profile', 'tui'])).toEqual({ mode: 'profile', profile: 'tui', patches: [], args: [] })
    expect(parse(['--profile', 'tui', '--patch', 'a.yml', '--patch', 'b.yml']))
      .toEqual({ mode: 'profile', profile: 'tui', patches: ['a.yml', 'b.yml'], args: [] })
    expect(parse(['--profile', 'rescue', '--from-default-profile', 'nstep']))
      .toEqual({ mode: 'profile', profile: 'rescue', fromDefaultProfile: 'nstep', patches: [], args: [] })
    expect(parse(['nstep'])).toEqual({ mode: 'profile', profile: 'nstep', patches: [], args: [] })
    expect(parse(['nstep', '--patch', 'nstep.yml']))
      .toEqual({ mode: 'profile', profile: 'nstep', patches: ['nstep.yml'], args: [] })
  })

  it('ends the launcher flags at the first token it does not own', () => {
    // App flags, including its -h, and positionals reach the app verbatim.
    expect(parse(['--profile', 'tui', '--resume', 'abc']))
      .toEqual({ mode: 'profile', profile: 'tui', patches: [], args: ['--resume', 'abc'] })
    expect(parse(['--profile', 'nstep', '-h']))
      .toEqual({ mode: 'profile', profile: 'nstep', patches: [], args: ['-h'] })
    expect(parse(['nstep', '--host', '127.0.0.1', '--port', '8080', '--no-open', '--future-nstep-flag']))
      .toEqual({ mode: 'profile', profile: 'nstep', patches: [], args: ['--host', '127.0.0.1', '--port', '8080', '--no-open', '--future-nstep-flag'] })
    expect(parse(['--profile', 'tui', 'run', 'the', 'tests']))
      .toEqual({ mode: 'profile', profile: 'tui', patches: [], args: ['run', 'the', 'tests'] })
    // Launcher flags placed after that boundary belong to the app too.
    expect(parse(['--profile', 'tui', '--patch', 'a.yml', '--resume', 'b', '--patch', 'late.yml']))
      .toEqual({ mode: 'profile', profile: 'tui', patches: ['a.yml'], args: ['--resume', 'b', '--patch', 'late.yml'] })
    expect(parse(['--profile', 'rescue', '--resume', 'abc', '--from-default-profile', 'nstep']))
      .toEqual({
        mode: 'profile',
        profile: 'rescue',
        patches: [],
        args: ['--resume', 'abc', '--from-default-profile', 'nstep'],
      })
    expect(parse(['nstep', '--from-default-profile', 'nstep']))
      .toEqual({ mode: 'profile', profile: 'nstep', fromDefaultProfile: 'nstep', patches: [], args: [] })
  })

  it.each(['nstep', 'tui', 'custom', 'run', 'help', 'web', 'headless'])('expands %s without looking up profiles', (profile) => {
    for (const args of [
      [], ['task', 'words'], ['--help'], ['-h'], ['nstep'],
      ['--patch', 'a.yml', '--patch', 'b.yml'],
      ['--from-default-profile', 'nstep', '--help'],
      ['--dump-config'], ['--dump-default-config'], ['--dump-config-schema'],
      ['--patch', 'a.yml', '--resume', 'id', '--patch', 'late.yml'],
      ['--', '--help'], ['--', '--', 'task'],
      ['plugin'], ['--', 'plugin'],
    ]) {
      expect(parse([profile, ...args])).toEqual(parse(['--profile', profile, ...args]))
    }
  })

  it('names a profile `plugin` like any other word and forwards later command names', () => {
    expect(parse(['plugin'])).toEqual({ mode: 'profile', profile: 'plugin', patches: [], args: [] })
    expect(parse(['plugin', 'add', 'x'])).toEqual({ mode: 'profile', profile: 'plugin', patches: [], args: ['add', 'x'] })
    expect(parse(['--profile', 'plugin'])).toMatchObject({ mode: 'profile', profile: 'plugin' })
    expect(parse(['--profile', 'x', 'plugin', 'add', 'y']))
      .toMatchObject({ mode: 'profile', profile: 'x', args: ['plugin', 'add', 'y'] })
    expect(parse(['nstep', 'web'])).toMatchObject({ profile: 'nstep', args: ['web'] })
    expect(exitCode(['--patch', 'a.yml', 'tui'])).toBe(1)
    expect(exitCode(['--', 'tui'])).toBe(1)
  })

  it.each([
    [''], ['desktop'], ['Desktop'], ['DESKTOP'],
    ['custom', '--patch='], ['custom', '--from-default-profile='],
    ['custom', '--dump-config', '--dump-default-config'],
    ['custom', '--dump-default-config', '--patch', 'a.yml'],
    ['custom', '--dump-config', 'task'],
  ])('rejects invalid shorthand %j', (...argv: string[]) => {
    expect(exitCode(argv)).toBe(1)
  })

  it.each(['-V', '--version'])('prints the launcher version and returns exit 0 for %s', (flag) => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('unexpected process.exit') })
    for (const argv of [[flag], ['custom', flag], ['--profile', 'tui', '--dump-default-config', flag]]) {
      stdout.mockClear()
      expect(parse(argv)).toEqual({ mode: 'exit', exitCode: 0 })
      expect(stdout.mock.calls.map(([chunk]) => String(chunk)).join('')).toBe('1.2.3\n')
    }
    expect(exit).not.toHaveBeenCalled()
    expect(parse(['custom', 'task', flag])).toMatchObject({ args: ['task', flag] })
  })

  it.each([
    ['nstep', '--profile', 'tui'],
    ['--profile', 'nstep', '--profile', 'tui'],
    ['--profile=nstep', '--profile=nstep'],
    ['plugin', '--profile', 'nstep', '--profile', 'tui', 'add', 'x'],
  ])('rejects repeated profile selection %j', (...argv: string[]) => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    expect(exitCode(argv)).toBe(1)
    expect(stderr.mock.calls.map(([chunk]) => String(chunk)).join('')).toContain('select a profile only once')
  })

  it('forwards late profile options to the application', () => {
    expect(parse(['nstep', 'task', '--profile', 'tui']))
      .toMatchObject({ profile: 'nstep', args: ['task', '--profile', 'tui'] })
  })

  it.each([
    ['desktop'],
    ['--profile', 'Desktop'],
    ['desktop', '--dump-config'], ['DESKTOP', '--dump-default-config'],
    ['desktop', '--dump-config-schema'],
  ])('keeps Desktop boot and inspection reserved: %j', (...argv: string[]) => {
    expect(exitCode(argv)).toBe(1)
  })

  it('routes profile config dumps', () => {
    expect(parse(['--profile', 'nstep', '--dump-config']))
      .toEqual({ mode: 'dump-config', profile: 'nstep', defaultOnly: false, patches: [] })
    expect(parse(['--profile', 'nstep', '--dump-default-config']))
      .toEqual({ mode: 'dump-config', profile: 'nstep', defaultOnly: true, patches: [] })
    expect(parse(['--profile', 'rescue', '--from-default-profile', 'nstep', '--dump-config']))
      .toEqual({
        mode: 'dump-config',
        profile: 'rescue',
        fromDefaultProfile: 'nstep',
        defaultOnly: false,
        patches: [],
      })
    expect(parse(['--profile', 'tui', '--dump-config', '--patch', 'x.yml']))
      .toEqual({ mode: 'dump-config', profile: 'tui', defaultOnly: false, patches: ['x.yml'] })
    expect(parse(['nstep', '--dump-config']))
      .toEqual({ mode: 'dump-config', profile: 'nstep', defaultOnly: false, patches: [] })
    expect(parse(['nstep', '--dump-default-config']))
      .toEqual({ mode: 'dump-config', profile: 'nstep', defaultOnly: true, patches: [] })
  })

  it('routes schema dumps with ordered overlays and explicit initialization', () => {
    expect(parse(['--profile', 'nstep', '--dump-config-schema']))
      .toEqual({ mode: 'dump-config-schema', profile: 'nstep', patches: [] })
    expect(parse(['rescue', '--from-default-profile', 'nstep', '--patch', 'first.yml', '--dump-config-schema', '--patch', 'second.json']))
      .toEqual({
        mode: 'dump-config-schema',
        profile: 'rescue',
        fromDefaultProfile: 'nstep',
        patches: ['first.yml', 'second.json'],
      })
    expect(parse(['nstep', '--port', '8080', '--dump-config-schema']))
      .toMatchObject({ mode: 'profile', args: ['--port', '8080', '--dump-config-schema'] })
  })

  it.each([
    ['--dump-config', '--dump-default-config'],
    ['--dump-config', '--dump-config-schema'],
    ['--dump-default-config', '--dump-config-schema'],
    ['--dump-config', '--dump-default-config', '--dump-config-schema'],
  ])('rejects competing dump flags %j', (...flags: string[]) => {
    expect(exitCode(['nstep', ...flags])).toBe(1)
    expect(exitCode(['--profile', 'nstep', ...flags.toReversed()])).toBe(1)
  })

  it.each([
    ['--dump-config-schema'],
    ['desktop', '--dump-config-schema'],
    ['--profile', 'Desktop', '--dump-config-schema'],
    ['nstep', '--dump-config-schema', 'task'],
    ['nstep', '--dump-config-schema', '--port', '8080'],
    ['nstep', '--dump-config-schema', '--help'],
    ['nstep', '--dump-config-schema', '--', '--patch', 'late.yml'],
    ['nstep', '--dump-config-schema', '--patch='],
    ['rescue', '--dump-config-schema', '--from-default-profile='],
  ])('rejects invalid schema dump inputs %j', (...argv: string[]) => {
    expect(exitCode(argv)).toBe(1)
  })

  it('rejects missing profile, removed flags, and contradictory inputs', () => {
    expect(exitCode([])).toBe(1)
    expect(exitCode(['--config', 'c.yml'])).toBe(1) // removed
    expect(exitCode(['-p', 'task'])).toBe(1) // removed
    expect(exitCode(['--profile', ''])).toBe(1)
    expect(exitCode(['--profile', 'x', '--from-default-profile='])).toBe(1)
    expect(exitCode(['--profile', 'x', '--from-default-profile'])).toBe(1)
    expect(exitCode(['--profile', 'x', '--patch='])).toBe(1)
    expect(exitCode(['--dump-config'])).toBe(1)
    expect(exitCode(['--profile', 'x', '--dump-config', '--dump-default-config'])).toBe(1)
    expect(exitCode(['--profile', 'x', '--dump-default-config', '--patch', 'p.yml'])).toBe(1)
    expect(exitCode(['--profile', 'x', '--dump-config', 'task'])).toBe(1)
    expect(exitCode(['--bogus'])).toBe(1)
    expect(exitCode(['nstep', '--dump-config', '--dump-default-config'])).toBe(1)
    expect(exitCode(['nstep', '--dump-default-config', '--patch', 'w.yml'])).toBe(1)
    expect(exitCode(['nstep', '--patch='])).toBe(1)
    // A dump never runs app command-line providers, so it cannot show what
    // those flags would decide; printing a tree that differs from the same
    // invocation's boot would mislead.
    expect(exitCode(['nstep', '--dump-config', '--port', '8080'])).toBe(1)
    expect(exitCode(['--profile', 'nstep', '--dump-config', '-h'])).toBe(1)
    expect(exitCode(['--profile', 'desktop'])).toBe(1)
    expect(exitCode(['--profile', 'Desktop'])).toBe(1)
    expect(exitCode(['--profile', 'DESKTOP'])).toBe(1)
    expect(exitCode(['--profile', 'desktop', '--dump-config'])).toBe(1)
  })

  it('keeps its own help for an invocation with no app to hand it to', () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    expect(exitCode(['--help'])).toBe(0)
    expect(stdout.mock.calls.map(([chunk]) => String(chunk)).join('')).not.toContain('help [command]')
    expect(exitCode(['-h'])).toBe(0)
  })
})
