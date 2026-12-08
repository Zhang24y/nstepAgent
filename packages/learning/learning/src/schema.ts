/**
 * SQLite layout of the learning records: the ordered migrations, the
 * version stamp, and the open sequence.
 * @module @deepseek-ai/dsh-learning/schema
 */

import { mkdir, open } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { MAX_BRANCH_DEPTH } from './constants.ts'

/** Current layout version, stored in `PRAGMA user_version`. Only grows. */
export const LEARNING_SCHEMA_VERSION = 5

/**
 * Ordered migrations; index `n` upgrades a database from version `n` to `n + 1`.
 * A committed migration is never edited: a later change appends a new step.
 */
export const LEARNING_MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE user_profile (
    id               INTEGER PRIMARY KEY CHECK (id = 1),
    baseline         TEXT NOT NULL DEFAULT '',
    expectations     TEXT NOT NULL DEFAULT '',
    time_constraint  TEXT NOT NULL DEFAULT '',
    updated_at       TEXT NOT NULL
  ) STRICT;

  CREATE TABLE goals (
    id              TEXT PRIMARY KEY,
    title           TEXT NOT NULL,
    description     TEXT NOT NULL,
    ai_understanding TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL CHECK (status IN ('exploring', 'active', 'paused', 'completed', 'archived')),
    current_version INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
  ) STRICT;

  CREATE TABLE goal_events (
    id            TEXT PRIMARY KEY,
    goal_id       TEXT NOT NULL REFERENCES goals(id),
    kind          TEXT NOT NULL CHECK (kind IN ('create', 'revise', 'pause', 'resume', 'complete', 'archive')),
    from_version  INTEGER NOT NULL,
    to_version    INTEGER NOT NULL,
    change_reason TEXT NOT NULL DEFAULT '',
    before_json   TEXT NOT NULL,
    after_json    TEXT NOT NULL,
    proposal_json TEXT,
    status        TEXT NOT NULL CHECK (status IN ('proposed', 'confirmed', 'rejected')),
    created_at    TEXT NOT NULL,
    confirmed_at  TEXT
  ) STRICT;
  CREATE INDEX goal_events_goal ON goal_events(goal_id, created_at);

  CREATE TABLE actions (
    id                     TEXT PRIMARY KEY,
    goal_id                TEXT NOT NULL REFERENCES goals(id),
    branch_id              TEXT REFERENCES branches(id),
    action_type            TEXT NOT NULL CHECK (action_type IN ('learn', 'practice', 'read', 'build', 'review', 'explore', 'clarify')),
    title                  TEXT NOT NULL,
    description            TEXT NOT NULL DEFAULT '',
    rationale              TEXT NOT NULL DEFAULT '',
    success_criteria_json  TEXT NOT NULL DEFAULT '[]',
    estimated_minutes      INTEGER,
    tool_tier              TEXT NOT NULL DEFAULT 'none' CHECK (tool_tier IN ('none', 'code', 'full')),
    status                 TEXT NOT NULL CHECK (status IN ('recommended', 'in_progress', 'awaiting_verification', 'completed', 'paused', 'replaced')),
    verify_failed_count    INTEGER NOT NULL DEFAULT 0,
    sequence               INTEGER NOT NULL,
    session_id             TEXT,
    created_at             TEXT NOT NULL,
    started_at             TEXT,
    completed_at           TEXT
  ) STRICT;
  CREATE INDEX actions_goal ON actions(goal_id, sequence);

  CREATE TABLE learning_sessions (
    id              TEXT PRIMARY KEY,
    goal_id         TEXT REFERENCES goals(id),
    action_id       TEXT REFERENCES actions(id),
    dsh_session_id  TEXT NOT NULL UNIQUE,
    mode            TEXT NOT NULL CHECK (mode IN ('onboarding', 'teach', 'decide')),
    status          TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    summary         TEXT NOT NULL DEFAULT '',
    started_at      TEXT NOT NULL,
    ended_at        TEXT
  ) STRICT;
  CREATE INDEX learning_sessions_goal ON learning_sessions(goal_id);

  CREATE TABLE knowledge_items (
    id               TEXT PRIMARY KEY,
    goal_id          TEXT NOT NULL REFERENCES goals(id),
    concept          TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    mastery_state    TEXT NOT NULL CHECK (mastery_state IN ('unknown', 'introduced', 'developing', 'demonstrated', 'needs_review')),
    confidence       REAL NOT NULL DEFAULT 0,
    last_assessed_at TEXT,
    updated_at       TEXT NOT NULL,
    UNIQUE (goal_id, concept)
  ) STRICT;

  CREATE TABLE learning_evidence (
    id                     TEXT PRIMARY KEY,
    knowledge_id           TEXT REFERENCES knowledge_items(id),
    action_id              TEXT NOT NULL REFERENCES actions(id),
    learning_session_id    TEXT REFERENCES learning_sessions(id),
    concept                TEXT NOT NULL DEFAULT '',
    evidence_type          TEXT NOT NULL CHECK (evidence_type IN ('recall', 'explanation', 'exercise', 'code', 'summary')),
    evidence_content       TEXT NOT NULL,
    outcome                TEXT NOT NULL CHECK (outcome IN ('pass', 'fail')),
    criterion_indexes_json TEXT NOT NULL DEFAULT '[]',
    source_message_id      TEXT,
    created_at             TEXT NOT NULL
  ) STRICT;
  CREATE INDEX evidence_action ON learning_evidence(action_id);

  CREATE TABLE branches (
    id                           TEXT PRIMARY KEY,
    goal_id                      TEXT NOT NULL REFERENCES goals(id),
    parent_branch_id             TEXT REFERENCES branches(id),
    depth                        INTEGER NOT NULL CHECK (depth BETWEEN 1 AND ${MAX_BRANCH_DEPTH}),
    source_action_id             TEXT NOT NULL REFERENCES actions(id),
    source_action_title          TEXT NOT NULL DEFAULT '',
    knowledge_gap                TEXT NOT NULL,
    why_required                 TEXT NOT NULL DEFAULT '',
    minimum_scope                TEXT NOT NULL DEFAULT '',
    minimum_success_criteria_json TEXT NOT NULL DEFAULT '[]',
    exit_condition               TEXT NOT NULL DEFAULT '',
    return_point                 TEXT NOT NULL DEFAULT '',
    return_action_id             TEXT REFERENCES actions(id),
    status                       TEXT NOT NULL CHECK (status IN ('in_progress', 'awaiting_verification', 'finished', 'abandoned')),
    created_at                   TEXT NOT NULL,
    closed_at                    TEXT
  ) STRICT;
  CREATE INDEX branches_goal ON branches(goal_id);

  CREATE TABLE gap_flags (
    id             TEXT PRIMARY KEY,
    action_id      TEXT NOT NULL REFERENCES actions(id),
    gap            TEXT NOT NULL,
    why_it_blocks  TEXT NOT NULL DEFAULT '',
    minimum_needed TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'dismissed')),
    created_at     TEXT NOT NULL
  ) STRICT;
  CREATE INDEX gap_flags_action ON gap_flags(action_id);
  `,
  // A card each conversation turn may end with, and the answer the learner gave it on the page.
  `
  CREATE TABLE learning_cards (
    id              TEXT PRIMARY KEY,
    action_id       TEXT REFERENCES actions(id),
    session_id      TEXT NOT NULL REFERENCES learning_sessions(id),
    dsh_session_id  TEXT NOT NULL,
    preset          TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('explain', 'choice', 'fill', 'replies')),
    card_json       TEXT NOT NULL,
    answer          TEXT,
    correct         INTEGER,
    answered_at     TEXT,
    created_at      TEXT NOT NULL
  ) STRICT;
  CREATE INDEX learning_cards_session ON learning_cards(session_id);
  CREATE INDEX learning_cards_dsh_session ON learning_cards(dsh_session_id);
  `,
  // A code card runs the learner's code; the run that went with what they handed in is kept beside its answer.
  // SQLite cannot change a CHECK constraint in place, so the table is rebuilt under its new one.
  `
  CREATE TABLE learning_cards_next (
    id              TEXT PRIMARY KEY,
    action_id       TEXT REFERENCES actions(id),
    session_id      TEXT NOT NULL REFERENCES learning_sessions(id),
    dsh_session_id  TEXT NOT NULL,
    preset          TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('explain', 'choice', 'fill', 'replies', 'code')),
    card_json       TEXT NOT NULL,
    answer          TEXT,
    correct         INTEGER,
    answered_at     TEXT,
    run             TEXT,
    created_at      TEXT NOT NULL
  ) STRICT;
  INSERT INTO learning_cards_next
    (id, action_id, session_id, dsh_session_id, preset, kind, card_json, answer, correct, answered_at, run, created_at)
  SELECT id, action_id, session_id, dsh_session_id, preset, kind, card_json, answer, correct, answered_at, NULL, created_at
    FROM learning_cards;
  DROP TABLE learning_cards;
  ALTER TABLE learning_cards_next RENAME TO learning_cards;
  CREATE INDEX learning_cards_session ON learning_cards(session_id);
  CREATE INDEX learning_cards_dsh_session ON learning_cards(dsh_session_id);
  `,
  // A step carries what the page shows at a glance, its size, and the same step at its two other sizes
  // while it waits to be started. A step stored earlier keeps empty values.
  `
  ALTER TABLE actions ADD COLUMN summary         TEXT NOT NULL DEFAULT '';
  ALTER TABLE actions ADD COLUMN tasks_json      TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE actions ADD COLUMN size            TEXT CHECK (size IN ('small', 'standard', 'large'));
  ALTER TABLE actions ADD COLUMN difficulty      TEXT CHECK (difficulty IN ('gentle', 'moderate', 'stretch'));
  ALTER TABLE actions ADD COLUMN alternatives_json TEXT NOT NULL DEFAULT '[]';
  `,
  // The welcome questionnaire's answers, kept apart from `user_profile`: the profile is prose the goal
  // dialogue writes after a goal is confirmed, while these are the learner's own choices, stored before
  // any goal exists. One row, like `user_profile`, because the questionnaire keeps one current answer set.
  // The CHECK lists are the closed option sets the interview offers; adding an option appends a migration.
  `
  CREATE TABLE learner_preferences (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    time_budget     TEXT NOT NULL CHECK (time_budget IN ('fragments', 'weekly_sessions', 'weekend', 'variable', 'unsure')),
    goal_shape      TEXT NOT NULL CHECK (goal_shape IN ('concrete', 'systematic', 'curious', 'required', 'habit')),
    stuck_style     TEXT NOT NULL CHECK (stuck_style IN ('try', 'example', 'ask', 'pause', 'frustrated')),
    guidance        TEXT NOT NULL CHECK (guidance IN ('direct', 'choice', 'map', 'explore', 'ask')),
    feedback        TEXT NOT NULL CHECK (feedback IN ('blunt', 'sandwich', 'sample', 'explain', 'action')),
    updated_at      TEXT NOT NULL
  ) STRICT;
  `,
]

/** Exclusively create a missing database file with owner-only permissions; an existing file keeps its mode. */
async function createDatabaseFile(path: string): Promise<void> {
  try {
    const handle = await open(path, 'wx', 0o600)
    await handle.close()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

/**
 * Open (creating when missing) the learning database and bring it to {@link LEARNING_SCHEMA_VERSION}.
 * Each pending migration runs in its own transaction and stamps its version on commit.
 * @param path - database file, or `:memory:`.
 * @returns the open handle with foreign keys on and the schema current.
 * @throws HarnessError `LEARNING_SCHEMA_VERSION` when the file was written by a newer build.
 * @throws HarnessError `LEARNING_STORAGE` when a migration fails; that migration is rolled back.
 */
export async function openLearningDatabase(path: string): Promise<DatabaseSync> {
  const actual = path === ':memory:' ? path : resolve(path)
  if (actual !== ':memory:') {
    await mkdir(dirname(actual), { recursive: true, mode: 0o700 })
    await createDatabaseFile(actual)
  }
  const db = new DatabaseSync(actual, { timeout: 5000 })
  try {
    db.exec('PRAGMA foreign_keys = ON')
    if (actual !== ':memory:') db.exec('PRAGMA journal_mode = WAL')
    const { user_version: found } = db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (found > LEARNING_SCHEMA_VERSION) {
      throw new HarnessError(
        `learning database at "${actual}" has schema version ${found}, newer than this build (${LEARNING_SCHEMA_VERSION})`,
        'LEARNING_SCHEMA_VERSION',
      )
    }
    LEARNING_MIGRATIONS.slice(found).forEach((sql, offset) => {
      const version = found + offset + 1
      db.exec('BEGIN')
      try {
        db.exec(sql)
        db.exec(`PRAGMA user_version = ${version}`)
        db.exec('COMMIT')
      } catch (error: unknown) {
        db.exec('ROLLBACK')
        throw new HarnessError(
          `learning database migration to version ${version} failed: ${String(error)}`,
          'LEARNING_STORAGE',
          { cause: error },
        )
      }
    })
    return db
  } catch (error: unknown) {
    db.close()
    throw error
  }
}
