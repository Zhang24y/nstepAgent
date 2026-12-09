/** Shipped profile templates and the bundle lists that stay empty for the learning product. */

import { describe, expect, it } from 'vitest'
import { ON_DEMAND_BUNDLES, OPTIONAL_BUNDLES, PROFILE_TEMPLATES } from '../src/index.ts'

describe('Shipped profile templates', () => {
  it('stacks the learning product over the shared core and the browser application', () => {
    expect(PROFILE_TEMPLATES).toEqual({
      nstep: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nstep-app'] },
    })
  })

  it('offers no bundle to switch on or install on request', () => {
    expect(OPTIONAL_BUNDLES).toEqual([])
    expect(ON_DEMAND_BUNDLES).toEqual([])
  })
})
