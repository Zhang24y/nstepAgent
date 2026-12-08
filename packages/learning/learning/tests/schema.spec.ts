/** Opening the learning database: a file that is not one, one that already exists, and one a migration cannot finish on. */
import { statSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LEARNING_MIGRATIONS, LEARNING_SCHEMA_VERSION, openLearningDatabase } from '../src/schema.ts'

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

  it('brings a database of the previous version up to date, keeping the steps it holds', async () => {
    const path = join(root, 'learning.sqlite')
    // A database as the previous release left it: every migration but the last, with a finished step stored in it.
    const earlier = new DatabaseSync(path)
    for (const sql of LEARNING_MIGRATIONS.slice(0, LEARNING_SCHEMA_VERSION - 1)) earlier.exec(sql)
    earlier.exec(`PRAGMA user_version = ${LEARNING_SCHEMA_VERSION - 1}`)
    earlier.exec(
      'INSERT INTO goals (id, title, description, ai_understanding, status, current_version, created_at, updated_at) '
      + 'VALUES (\'goal-1\', \'学会编程\', \'\', \'\', \'active\', 1, \'2026-12-01T00:00:00.000Z\', \'2026-12-01T00:00:00.000Z\')',
    )
    earlier.exec(
      'INSERT INTO actions (id, goal_id, branch_id, action_type, title, description, rationale, success_criteria_json, estimated_minutes, '
      + 'tool_tier, status, verify_failed_count, sequence, session_id, created_at, started_at, completed_at) '
      + "VALUES ('action-1', 'goal-1', NULL, 'learn', '第 1 步', '读一节', '', '[]', 20, 'none', 'completed', 0, 1, NULL, "
      + "'2026-12-01T00:00:00.000Z', NULL, '2026-12-01T01:00:00.000Z')",
    )
    earlier.close()
    const db = await openLearningDatabase(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: LEARNING_SCHEMA_VERSION })
      // The step stays as it was, with what this build adds to a step empty.
      expect(db.prepare('SELECT title, summary, tasks_json, size, difficulty, alternatives_json FROM actions').all()).toEqual([
        { title: '第 1 步', summary: '', tasks_json: '[]', size: null, difficulty: null, alternatives_json: '[]' },
      ])
      // The columns this build added take one size and one difficulty, or none.
      expect(() => db.prepare("UPDATE actions SET size = 'huge'").run()).toThrow('CHECK constraint failed')
      expect(() => db.prepare("UPDATE actions SET difficulty = 'hard'").run()).toThrow('CHECK constraint failed')
    } finally {
      db.close()
    }
  })
})
