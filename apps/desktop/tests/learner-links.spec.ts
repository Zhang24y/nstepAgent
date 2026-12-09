import { describe, expect, it, vi } from 'vitest'
import { openLearnerLink } from '../src/learner-links.ts'

// The module reads Electron's default-browser opener only to hand it to a caller that names none of its own.
vi.mock('electron', () => ({ shell: { openExternal: vi.fn(async () => {}) } }))

describe('opening a link for the learner', () => {
  it('goes to ego lite when the product sends its links there, and not to the default browser', async () => {
    const open = vi.fn(async () => ({ kind: 'shown' }))
    const external = vi.fn(async () => {})
    expect(await openLearnerLink('https://example.com/a', 'ego-lite', open, external)).toBe('ego-lite')
    expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/a')
    expect(external).not.toHaveBeenCalled()
  })

  it('takes ego lite as the place a link goes when a caller names none', async () => {
    const open = vi.fn(async () => ({ kind: 'shown' }))
    const external = vi.fn(async () => {})
    expect(await openLearnerLink('https://example.com/a', undefined, open, external)).toBe('ego-lite')
    expect(external).not.toHaveBeenCalled()
  })

  it('goes to the default browser when the product sends its links there', async () => {
    const open = vi.fn(async () => ({ kind: 'shown' }))
    const external = vi.fn(async () => {})
    expect(await openLearnerLink('https://example.com/a', 'default-browser', open, external)).toBe('default-browser')
    expect(open).not.toHaveBeenCalled()
    expect(external).toHaveBeenCalledExactlyOnceWith('https://example.com/a')
  })

  it('goes to the default browser when ego lite cannot open it, and says why', async () => {
    const open = vi.fn(async () => { throw new Error('ego lite is not installed') })
    const external = vi.fn(async () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(await openLearnerLink('https://example.com/a', 'ego-lite', open, external)).toBe('default-browser')
      expect(external).toHaveBeenCalledExactlyOnceWith('https://example.com/a')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).toContain('ego lite is not installed')
    } finally {
      warn.mockRestore()
    }
  })

  it('hands a default browser that refuses the link to the caller', async () => {
    const open = vi.fn(async () => { throw new Error('no ego lite') })
    const external = vi.fn(async () => { throw new Error('no browser') })
    await expect(openLearnerLink('https://example.com/a', 'ego-lite', open, external)).rejects.toThrow('no browser')
  })
})
