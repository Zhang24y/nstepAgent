// @vitest-environment jsdom
/**
 * The code a learner wrote on a code card and did not hand in: kept by the browser across page loads, dropped with
 * the card it was written on, forgotten with the learning records, and kept in the page alone where the browser
 * keeps none.
 */
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetCodeDrafts, forgetCodeDraftsOf, memoryCodeDrafts, storedCodeDrafts } from '../src/client/code-drafts.ts'

const SESSION = SessionId('session-drafts')
const OTHER = SessionId('session-other')

/** Where the browser keeps the code written on the first card of the first conversation. */
const KEY = 'nstep.learning.code-draft.v1.session-drafts.call-1'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('code drafts the browser keeps', () => {
  it('keep what was written on a card, and give it back once the page is opened again', () => {
    storedCodeDrafts(SESSION).write('call-1', 'print(1)')
    expect(localStorage.getItem(KEY)).toBe('print(1)')
    // A page opened again remembers nothing of its own, and reads the code; another card, or another conversation, has none.
    expect(storedCodeDrafts(SESSION).read('call-1')).toBe('print(1)')
    expect(storedCodeDrafts(SESSION).read('call-2')).toBeUndefined()
    expect(storedCodeDrafts(OTHER).read('call-1')).toBeUndefined()
  })

  it('go with the card they were written on', () => {
    const drafts = storedCodeDrafts(SESSION)
    drafts.write('call-1', 'print(1)')
    drafts.drop('call-1')
    expect(drafts.read('call-1')).toBeUndefined()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('all go with the learning records, and nothing else the browser keeps goes with them', () => {
    storedCodeDrafts(SESSION).write('call-1', 'print(1)')
    storedCodeDrafts(OTHER).write('call-9', 'print(9)')
    localStorage.setItem('dsh.conversation.session-drafts', '{"draft":""}')
    forgetCodeDrafts()
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(localStorage.getItem('nstep.learning.code-draft.v1.session-other.call-9')).toBeNull()
    expect(localStorage.getItem('dsh.conversation.session-drafts')).toBe('{"draft":""}')
    expect(localStorage.length).toBe(1)
  })

  it('of one conversation go with that conversation, and those of the others stay', () => {
    storedCodeDrafts(SESSION).write('call-1', 'print(1)')
    storedCodeDrafts(SESSION).write('call-2', 'print(2)')
    storedCodeDrafts(OTHER).write('call-9', 'print(9)')
    forgetCodeDraftsOf(SESSION)
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(localStorage.getItem('nstep.learning.code-draft.v1.session-drafts.call-2')).toBeNull()
    expect(localStorage.getItem('nstep.learning.code-draft.v1.session-other.call-9')).toBe('print(9)')
    // An id another conversation's begins with is not that conversation.
    storedCodeDrafts(SessionId('session-d')).write('call-3', 'print(3)')
    forgetCodeDraftsOf(SessionId('session'))
    expect(localStorage.getItem('nstep.learning.code-draft.v1.session-d.call-3')).toBe('print(3)')
  })
})

describe('a browser that keeps no code drafts', () => {
  it('is the same as none: the page remembers the code, and nothing is said', () => {
    vi.stubGlobal('localStorage', undefined)
    const drafts = storedCodeDrafts(SESSION)
    drafts.write('call-1', 'print(1)')
    expect(drafts.read('call-1')).toBe('print(1)')
    expect(storedCodeDrafts(SESSION).read('call-1')).toBeUndefined()
    drafts.drop('call-1')
    forgetCodeDrafts()
    expect(drafts.read('call-1')).toBeUndefined()
  })

  it('is the same as none when it refuses its storage outright', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    if (own === undefined) throw new Error('the test page has no local storage to refuse')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => { throw new DOMException('Access is denied for this document.', 'SecurityError') },
    })
    try {
      const drafts = storedCodeDrafts(SESSION)
      drafts.write('call-1', 'print(1)')
      expect(drafts.read('call-1')).toBe('print(1)')
      drafts.drop('call-1')
      forgetCodeDrafts()
      expect(drafts.read('call-1')).toBeUndefined()
    } finally {
      Object.defineProperty(globalThis, 'localStorage', own)
    }
    expect(localStorage.length).toBe(0)
  })

  it('keeps what it can, and a storage that refuses a write stops nobody', () => {
    const refusal = (name: string): (() => never) => () => { throw new DOMException(`The storage refused: ${name}.`, name) }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refusal('QuotaExceededError'))
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refusal('SecurityError'))
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refusal('SecurityError'))
    vi.spyOn(Storage.prototype, 'key').mockImplementation(refusal('SecurityError'))
    const drafts = storedCodeDrafts(SESSION)
    drafts.write('call-1', 'print(1)')
    // What the storage did not take is still in the page's memory.
    expect(drafts.read('call-1')).toBe('print(1)')
    // A page that reads nothing of its own reads nothing, and goes on.
    expect(storedCodeDrafts(SESSION).read('call-1')).toBeUndefined()
    drafts.drop('call-1')
    forgetCodeDrafts()
    expect(drafts.read('call-1')).toBeUndefined()
  })
})

describe('code drafts the page alone keeps', () => {
  it('live as long as the page, and never reach the browser', () => {
    const drafts = memoryCodeDrafts()
    drafts.write('call-1', 'print(1)')
    expect(drafts.read('call-1')).toBe('print(1)')
    expect(memoryCodeDrafts().read('call-1')).toBeUndefined()
    drafts.drop('call-1')
    expect(drafts.read('call-1')).toBeUndefined()
    drafts.write('call-1', '')
    expect(drafts.read('call-1')).toBe('')
    expect(localStorage.length).toBe(0)
  })
})
