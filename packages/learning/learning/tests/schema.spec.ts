/** Opening the learning database: a file that is not one, one that already exists, and one a migration cannot finish on. */
import { statSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openLearningDatabase } from '../src/schema.ts'

describe('opening the learning database', () => {
  let root: string
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nstep-learning-schema-')) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('keeps the permissions of a file that already exists', async () => {
    const path = join(root, 'learning.sqlite')
    ;(await openLearningDatabase(path)).close()
    await chmod(path, 0o644)
    ;(await openLearningDatabase(path)).close()
    expect(statSync(path).mode & 0o777).toBe(0o644)
  })

  it('refuses a path that is a directory, and one whose file it cannot create', async () => {
    const directory = join(root, 'learning.sqlite')
    await mkdir(directory)
    await expect(openLearningDatabase(directory)).rejects.toThrow('unable to open database file')
    // A name too long for the file system is not a file that already exists.
    await expect(openLearningDatabase(join(root, 'x'.repeat(300)))).rejects.toMatchObject({ code: 'ENAMETOOLONG' })
  })

  it('rolls back a migration that fails, and says which', async () => {
    const path = join(root, 'learning.sqlite')
    // A file that already holds a table of the name a migration creates, at no schema version.
    const stranger = new DatabaseSync(path)
    stranger.exec('CREATE TABLE goals (anything TEXT)')
    stranger.close()
    await expect(openLearningDatabase(path)).rejects.toMatchObject({
      code: 'LEARNING_STORAGE', message: expect.stringContaining('learning database migration to version 1 failed') as string,
    })
    // Nothing of the failed migration was kept.
    const after = new DatabaseSync(path)
    const tables = after.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    const version = after.prepare('PRAGMA user_version').get()
    after.close()
    expect(tables).toEqual([{ name: 'goals' }])
    expect(version).toEqual({ user_version: 0 })
  })
})
