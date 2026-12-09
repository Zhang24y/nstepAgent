/** The `dsh` command of a Desktop installation locates the runtime archive it runs from. */

import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runtimeArchivePath } from '../../desktop-host/src/cli.ts'

it('locates the archive of an ASAR-contained runtime and leaves a prepared runtime without one', () => {
  const resources = join('Application 中文', 'resources')
  expect(runtimeArchivePath(join(resources, 'app.asar', 'dsh'))).toBe(join(resources, 'app.asar'))
  expect(runtimeArchivePath(join(resources, 'app.asar.unpacked', 'dsh'))).toBeUndefined()
  expect(runtimeArchivePath(join(resources, 'dsh'))).toBeUndefined()
})
