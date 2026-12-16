/**
 * Typed access to the learning records. Every method is synchronous and runs
 * on the caller's thread; multi-row changes go through {@link LearningStore.transaction}.
 * @module @deepseek-ai/dsh-learning/store
 */

import type { DatabaseSync, SQLOutputValue, SQLInputValue } from 'node:sqlite'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {
  ActionId,
  BranchId,
  CardId,
  EvidenceId,
  GapFlagId,
  GoalId,
  KnowledgeId,
  LearningAction,
  LearningBranch,
  LearningCard,
  LearningCardAnswer,
  LearningCardRecord,
  LearningCodeRun,
  LearningEvidence,
  LearningExport,
  LearningGapFlag,
  LearningGoal,
  LearningGoalChange,
  LearningGoalEvent,
  LearningGoalProposal,
  LearningKnowledgeItem,
  LearningPreferences,
  LearningProfileText,
  LearningSessionMode,
  LearningStepOffer,
} from './types.ts'

type Row = Record<string, SQLOutputValue>

const PROFILE_COLUMNS = 'baseline, expectations, time_constraint'

/** One conversation session owned by the learning agent. */
export interface LearningSessionRecord {
  id: string
  goalId: GoalId | null
  actionId: ActionId | null
  dshSessionId: SessionId
  mode: LearningSessionMode
  status: 'open' | 'closed'
  summary: string
  startedAt: string
  endedAt: string | null
}

function text(row: Row, key: string): string {
  const value = row[key]
  /* v8 ignore next -- the column is STRICT TEXT NOT NULL: the database holds text or refuses the row */
  if (typeof value !== 'string') throw new HarnessError(`learning record field "${key}" is not text`, 'LEARNING_STORAGE')
  return value
}

function optionalText(row: Row, key: string): string | null {
  const value = row[key]
  if (value === null) return null
  /* v8 ignore next -- the column is STRICT TEXT: the database holds text, a null, or refuses the row */
  if (typeof value !== 'string') throw new HarnessError(`learning record field "${key}" is neither text nor null`, 'LEARNING_STORAGE')
  return value
}

function integer(row: Row, key: string): number {
  const value = row[key]
  /* v8 ignore next -- the column is STRICT INTEGER NOT NULL: the database holds an integer or refuses the row */
  if (typeof value !== 'number') throw new HarnessError(`learning record field "${key}" is not an integer`, 'LEARNING_STORAGE')
  return value
}

function optionalInteger(row: Row, key: string): number | null {
  const value = row[key]
  if (value === null) return null
  /* v8 ignore next -- the column is STRICT INTEGER: the database holds an integer, a null, or refuses the row */
  if (typeof value !== 'number') throw new HarnessError(`learning record field "${key}" is neither an integer nor null`, 'LEARNING_STORAGE')
  return value
}

/**
 * Decode the JSON text a column holds.
 * @param raw - the column's text.
 * @param key - the column's name, for the report.
 * @returns the decoded value.
 */
function parseJson(raw: string, key: string): unknown {
  try {
    return JSON.parse(raw)
  } catch (error: unknown) {
    throw new HarnessError(`learning record field "${key}" is not valid JSON`, 'LEARNING_STORAGE', { cause: error })
  }
}

/**
 * Decode a stored JSON array whose every item is of one kind; anything else is a storage fault.
 * @param row - the stored record.
 * @param key - the column holding the JSON.
 * @param kind - what the items are, for the error.
 * @param isItem - the check one item must pass.
 * @returns the decoded array.
 */
function jsonList<T>(row: Row, key: string, kind: string, isItem: (item: unknown) => item is T): T[] {
  const parsed = parseJson(text(row, key), key)
  if (!Array.isArray(parsed) || !parsed.every(isItem)) {
    throw new HarnessError(`learning record field "${key}" is not an array of ${kind}`, 'LEARNING_STORAGE')
  }
  return parsed
}

/** Decode a stored JSON array of strings; anything else is a storage fault. */
function stringList(row: Row, key: string): string[] {
  return jsonList(row, key, 'strings', (item): item is string => typeof item === 'string')
}

/** Decode a stored JSON array of integers; anything else is a storage fault. */
function integerList(row: Row, key: string): number[] {
  return jsonList(row, key, 'integers', (item): item is number => Number.isSafeInteger(item))
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the brand a column carries
function optionalBrand<T extends Branded<string>>(row: Row, key: string): T | null {
  const value = optionalText(row, key)
  return value === null ? null : brandString<T>(value)
}

function all(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): Row[] {
  return db.prepare(sql).all(...params)
}

function one(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): Row | undefined {
  return db.prepare(sql).get(...params)
}

function goalOf(row: Row): LearningGoal {
  return {
    id: brandString<GoalId>(text(row, 'id')),
    title: text(row, 'title'),
    description: text(row, 'description'),
    aiUnderstanding: text(row, 'ai_understanding'),
    status: text(row, 'status') as LearningGoal['status'],
    version: integer(row, 'current_version'),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
  }
}

function goalEventOf(row: Row): LearningGoalEvent {
  return {
    id: text(row, 'id'),
    goalId: brandString<GoalId>(text(row, 'goal_id')),
    kind: text(row, 'kind') as LearningGoalEvent['kind'],
    fromVersion: integer(row, 'from_version'),
    toVersion: integer(row, 'to_version'),
    changeReason: text(row, 'change_reason'),
    status: text(row, 'status') as LearningGoalEvent['status'],
    createdAt: text(row, 'created_at'),
    confirmedAt: optionalText(row, 'confirmed_at'),
  }
}

/** Whether a decoded value is one size of a step, as a record holds it. */
function isSize(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'size' in value
    && typeof value.size === 'string' && ['small', 'standard', 'large'].includes(value.size)
}

/**
 * The other sizes a waiting step came in, as the decision that made it stored them.
 * @param row - the step's row.
 * @returns the offers, smallest or largest first as the decision wrote them.
 */
function alternativesOf(row: Row): LearningStepOffer[] {
  const stored = parseJson(text(row, 'alternatives_json'), 'alternatives_json')
  // A record written by hand may hold anything here: a size that is no size would reach the page as one.
  if (!Array.isArray(stored) || !stored.every(isSize)) {
    throw new HarnessError('learning record field "alternatives_json" does not hold sizes of the step', 'LEARNING_STORAGE')
  }
  return stored as LearningStepOffer[]
}

function actionOf(row: Row): LearningAction {
  const session = optionalText(row, 'session_id')
  return {
    id: brandString<ActionId>(text(row, 'id')),
    goalId: brandString<GoalId>(text(row, 'goal_id')),
    branchId: optionalBrand<BranchId>(row, 'branch_id'),
    actionType: text(row, 'action_type') as LearningAction['actionType'],
    title: text(row, 'title'),
    summary: text(row, 'summary'),
    tasks: stringList(row, 'tasks_json'),
    description: text(row, 'description'),
    rationale: text(row, 'rationale'),
    successCriteria: stringList(row, 'success_criteria_json'),
    estimatedMinutes: optionalInteger(row, 'estimated_minutes'),
    toolTier: text(row, 'tool_tier') as LearningAction['toolTier'],
    // A step decided before steps came in sizes carries neither column.
    size: optionalText(row, 'size') as LearningAction['size'],
    difficulty: optionalText(row, 'difficulty') as LearningAction['difficulty'],
    alternatives: alternativesOf(row),
    status: text(row, 'status') as LearningAction['status'],
    verifyFailedCount: integer(row, 'verify_failed_count'),
    sequence: integer(row, 'sequence'),
    sessionId: session === null ? null : SessionId(session),
    createdAt: text(row, 'created_at'),
    startedAt: optionalText(row, 'started_at'),
    completedAt: optionalText(row, 'completed_at'),
  }
}

function branchOf(row: Row): LearningBranch {
  return {
    id: brandString<BranchId>(text(row, 'id')),
    goalId: brandString<GoalId>(text(row, 'goal_id')),
    parentBranchId: optionalBrand<BranchId>(row, 'parent_branch_id'),
    depth: integer(row, 'depth'),
    sourceActionId: brandString<ActionId>(text(row, 'source_action_id')),
    sourceActionTitle: text(row, 'source_action_title'),
    knowledgeGap: text(row, 'knowledge_gap'),
    whyRequired: text(row, 'why_required'),
    minimumScope: text(row, 'minimum_scope'),
    minimumSuccessCriteria: stringList(row, 'minimum_success_criteria_json'),
    exitCondition: text(row, 'exit_condition'),
    returnPoint: text(row, 'return_point'),
    returnActionId: optionalBrand<ActionId>(row, 'return_action_id'),
    status: text(row, 'status') as LearningBranch['status'],
    createdAt: text(row, 'created_at'),
    closedAt: optionalText(row, 'closed_at'),
  }
}

function knowledgeOf(row: Row): LearningKnowledgeItem {
  return {
    id: brandString<KnowledgeId>(text(row, 'id')),
    goalId: brandString<GoalId>(text(row, 'goal_id')),
    concept: text(row, 'concept'),
    description: text(row, 'description'),
    mastery: text(row, 'mastery_state') as LearningKnowledgeItem['mastery'],
    lastAssessedAt: optionalText(row, 'last_assessed_at'),
    updatedAt: text(row, 'updated_at'),
  }
}

function evidenceOf(row: Row): LearningEvidence {
  return {
    id: brandString<EvidenceId>(text(row, 'id')),
    actionId: brandString<ActionId>(text(row, 'action_id')),
    knowledgeId: optionalBrand<KnowledgeId>(row, 'knowledge_id'),
    concept: text(row, 'concept'),
    evidenceType: text(row, 'evidence_type') as LearningEvidence['evidenceType'],
    content: text(row, 'evidence_content'),
    outcome: text(row, 'outcome') as LearningEvidence['outcome'],
    criterionIndexes: integerList(row, 'criterion_indexes_json'),
    createdAt: text(row, 'created_at'),
  }
}

function gapFlagOf(row: Row): LearningGapFlag {
  return {
    id: brandString<GapFlagId>(text(row, 'id')),
    actionId: brandString<ActionId>(text(row, 'action_id')),
    gap: text(row, 'gap'),
    whyItBlocks: text(row, 'why_it_blocks'),
    minimumNeeded: text(row, 'minimum_needed'),
    status: text(row, 'status') as LearningGapFlag['status'],
    createdAt: text(row, 'created_at'),
  }
}

/**
 * Read a stored card. A card stored before code cards existed carries neither a language nor starter code.
 * @param row - the card's row.
 * @returns the card with every field set.
 */
function storedCard(row: Row): LearningCard {
  const card = parseJson(text(row, 'card_json'), 'card_json') as Omit<LearningCard, 'language' | 'starter'>
    & Partial<Pick<LearningCard, 'language' | 'starter'>>
  return { ...card, language: card.language ?? 'python', starter: card.starter ?? '' }
}

function cardOf(row: Row): LearningCardRecord {
  const verdict = optionalInteger(row, 'correct')
  return {
    callId: brandString<CardId>(text(row, 'id')),
    actionId: optionalBrand<ActionId>(row, 'action_id'),
    sessionId: text(row, 'session_id'),
    dshSessionId: SessionId(text(row, 'dsh_session_id')),
    preset: text(row, 'preset'),
    card: storedCard(row),
    answer: optionalText(row, 'answer'),
    correct: verdict === null ? null : verdict === 1,
    answeredAt: optionalText(row, 'answered_at'),
    run: optionalText(row, 'run') === null ? null : parseJson(text(row, 'run'), 'run') as LearningCodeRun,
    createdAt: text(row, 'created_at'),
  }
}

function goalChangeOf(row: Row): LearningGoalChange {
  return {
    ...goalEventOf(row),
    before: parseJson(text(row, 'before_json'), 'before_json') as LearningGoal | null,
    after: parseJson(text(row, 'after_json'), 'after_json') as LearningGoal,
    proposal: proposalOf(row),
  }
}

function sessionOf(row: Row): LearningSessionRecord {
  return {
    id: text(row, 'id'),
    goalId: optionalBrand<GoalId>(row, 'goal_id'),
    actionId: optionalBrand<ActionId>(row, 'action_id'),
    dshSessionId: SessionId(text(row, 'dsh_session_id')),
    mode: text(row, 'mode') as LearningSessionMode,
    status: text(row, 'status') as LearningSessionRecord['status'],
    summary: text(row, 'summary'),
    startedAt: text(row, 'started_at'),
    endedAt: optionalText(row, 'ended_at'),
  }
}

function profileOf(row: Row): LearningProfileText {
  return {
    baseline: text(row, 'baseline'),
    expectations: text(row, 'expectations'),
    timeConstraint: text(row, 'time_constraint'),
  }
}

const PREFERENCE_COLUMNS = 'time_budget, goal_shape, stuck_style, guidance, feedback'

function preferencesOf(row: Row): LearningPreferences {
  return {
    timeBudget: text(row, 'time_budget') as LearningPreferences['timeBudget'],
    goalShape: text(row, 'goal_shape') as LearningPreferences['goalShape'],
    stuckStyle: text(row, 'stuck_style') as LearningPreferences['stuckStyle'],
    guidance: text(row, 'guidance') as LearningPreferences['guidance'],
    feedback: text(row, 'feedback') as LearningPreferences['feedback'],
  }
}

/**
 * A step of a backup, with the fields a step carries since steps came in sizes. A backup reaches the store as
 * loose values: the parameter type says what this build writes, not what the file holds.
 * @param action - the step as the backup holds it.
 * @returns the step with its summary, its tasks, its size, and its other sizes set.
 */
function stepFieldsOf(action: LearningAction): LearningAction {
  const stored: Partial<Pick<LearningAction, 'summary' | 'tasks' | 'size' | 'difficulty' | 'alternatives'>> = action
  return {
    ...action,
    summary: stored.summary ?? '',
    tasks: stored.tasks ?? [],
    size: stored.size ?? null,
    difficulty: stored.difficulty ?? null,
    alternatives: stored.alternatives ?? [],
  }
}

/** Decode the proposal attached to a goal change, when it carries one. */
function proposalOf(row: Row): LearningGoalProposal | null {
  const raw = optionalText(row, 'proposal_json')
  if (raw === null) return null
  const parsed = parseJson(raw, 'proposal_json')
  if (typeof parsed !== 'object' || parsed === null) {
    throw new HarnessError('learning goal change proposal is not an object', 'LEARNING_STORAGE')
  }
  const proposal = parsed as LearningGoalProposal
  // A proposal stored before the scope and the limits existed carries neither.
  const earlier: Partial<Pick<LearningGoalProposal, 'scope' | 'limits'>> = proposal
  return { ...proposal, scope: earlier.scope ?? [], limits: earlier.limits ?? [] }
}

/** Columns of one stored goal, in {@link goalOf} order. */
const GOAL_COLUMNS = 'id, title, description, ai_understanding, status, current_version, created_at, updated_at'
/** Columns of one stored goal change, in {@link goalEventOf} order. */
const GOAL_EVENT_COLUMNS = 'id, goal_id, kind, from_version, to_version, change_reason, status, created_at, confirmed_at'
/** Columns of one stored evidence record, in {@link evidenceOf} order. */
const EVIDENCE_COLUMNS = 'id, knowledge_id, action_id, concept, evidence_type, evidence_content, outcome, criterion_indexes_json, created_at'
/** Columns of one stored conversation session, in {@link sessionOf} order. */
const SESSION_COLUMNS = 'id, goal_id, action_id, dsh_session_id, mode, status, summary, started_at, ended_at'

/** Typed CRUD over the learning database; owns no policy. */
export class LearningStore {
  constructor(private readonly db: DatabaseSync) {}

  /** Close the underlying handle. */
  close(): void {
    this.db.close()
  }

  /**
   * Run `fn` inside one transaction and commit; a throw rolls back every change.
   * @param fn - synchronous body.
   * @returns the body's value.
   */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error: unknown) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /**
   * Read the learner's profile.
   * @returns the stored learner profile, or null before the first goal is confirmed.
   */
  getProfile(): LearningProfileText | null {
    const row = one(this.db, `SELECT ${PROFILE_COLUMNS} FROM user_profile WHERE id = 1`)
    return row === undefined ? null : profileOf(row)
  }

  /**
   * Replace the learner profile.
   * @param profile - the learner's profile
   * @param now - the time of the change, in ISO form
   */
  setProfile(profile: LearningProfileText, now: string): void {
    this.db.prepare(
      'INSERT INTO user_profile (id, baseline, expectations, time_constraint, updated_at) VALUES (1, ?, ?, ?, ?) '
      + 'ON CONFLICT(id) DO UPDATE SET baseline = excluded.baseline, expectations = excluded.expectations, '
      + 'time_constraint = excluded.time_constraint, updated_at = excluded.updated_at',
    ).run(profile.baseline, profile.expectations, profile.timeConstraint, now)
  }

  /**
   * The welcome questionnaire's answers.
   * @returns the stored answers, or null before the learner answered the questionnaire.
   */
  getPreferences(): LearningPreferences | null {
    const row = one(this.db, `SELECT ${PREFERENCE_COLUMNS} FROM learner_preferences WHERE id = 1`)
    return row === undefined ? null : preferencesOf(row)
  }

  /**
   * Replace the welcome questionnaire's answers.
   * @param preferences - the answers the learner chose
   * @param now - the time of the change, in ISO form
   */
  setPreferences(preferences: LearningPreferences, now: string): void {
    this.db.prepare(
      `INSERT INTO learner_preferences (id, ${PREFERENCE_COLUMNS}, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?) `
      + 'ON CONFLICT(id) DO UPDATE SET time_budget = excluded.time_budget, goal_shape = excluded.goal_shape, '
      + 'stuck_style = excluded.stuck_style, guidance = excluded.guidance, feedback = excluded.feedback, '
      + 'updated_at = excluded.updated_at',
    ).run(
      preferences.timeBudget, preferences.goalShape, preferences.stuckStyle,
      preferences.guidance, preferences.feedback, now,
    )
  }

  /**
   * The goal the product works on now.
   * @returns the goal the product currently works on: the newest one that is not archived.
   */
  currentGoal(): LearningGoal | null {
    const row = one(this.db, `SELECT ${GOAL_COLUMNS} FROM goals WHERE status <> 'archived' ORDER BY created_at DESC, rowid DESC LIMIT 1`)
    return row === undefined ? null : goalOf(row)
  }

  /**
   * Read one goal.
   * @param id - the record's id
   * @returns the goal with that id.
   */
  goal(id: GoalId): LearningGoal | null {
    const row = one(this.db, `SELECT ${GOAL_COLUMNS} FROM goals WHERE id = ?`, id)
    return row === undefined ? null : goalOf(row)
  }

  /**
   * Every goal, newest first.
   * @returns every goal, newest first.
   */
  listGoals(): LearningGoal[] {
    return all(this.db, `SELECT ${GOAL_COLUMNS} FROM goals ORDER BY created_at DESC, rowid DESC`).map(goalOf)
  }

  /**
   * The goals the learner finished, other than the one named: a completed goal that is not the current one,
   * and every archived one.
   * @param except - the id of the goal to leave out, or null for none
   * @param limit - the most goals to return
   * @returns the finished goals other than the one named, newest first, at most `limit`.
   */
  pastGoals(except: GoalId | null, limit: number): LearningGoal[] {
    return all(this.db,
      `SELECT ${GOAL_COLUMNS} FROM goals WHERE status IN ('completed', 'archived') AND id <> ? `
      + 'ORDER BY created_at DESC, rowid DESC LIMIT ?', except ?? '', limit).map(goalOf)
  }

  /**
   * Insert one goal.
   * @param goal - the goal to insert
   */
  insertGoal(goal: LearningGoal): void {
    this.db.prepare(`INSERT INTO goals (${GOAL_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      goal.id, goal.title, goal.description, goal.aiUnderstanding, goal.status, goal.version, goal.createdAt, goal.updatedAt,
    )
  }

  /**
   * Write every mutable field of one existing goal.
   * @param goal - the goal
   */
  updateGoal(goal: LearningGoal): void {
    this.db.prepare(
      'UPDATE goals SET title = ?, description = ?, ai_understanding = ?, status = ?, current_version = ?, updated_at = ? WHERE id = ?',
    ).run(goal.title, goal.description, goal.aiUnderstanding, goal.status, goal.version, goal.updatedAt, goal.id)
  }

  /**
   * The goal's changes, newest first.
   * @param goalId - the goal's id
   * @returns the goal's changes, newest first.
   */
  goalEvents(goalId: GoalId): LearningGoalEvent[] {
    return all(this.db,
      `SELECT ${GOAL_EVENT_COLUMNS} FROM goal_events WHERE goal_id = ? ORDER BY created_at DESC, rowid DESC`, goalId).map(goalEventOf)
  }

  /**
   * The change that waits for the learner, if any.
   * @param goalId - the goal's id
   * @returns the newest proposed (unconfirmed) goal change, when one waits for the learner.
   */
  proposedGoalEvent(goalId: GoalId): LearningGoalChange | null {
    const row = one(this.db,
      `SELECT ${GOAL_EVENT_COLUMNS}, before_json, after_json, proposal_json FROM goal_events `
      + "WHERE goal_id = ? AND status = 'proposed' ORDER BY created_at DESC, rowid DESC LIMIT 1", goalId)
    return row === undefined ? null : goalChangeOf(row)
  }

  /**
   * Store one goal change with the complete goal before and after it.
   * @param event - the change to insert
   */
  insertGoalEvent(event: LearningGoalChange): void {
    this.db.prepare(
      'INSERT INTO goal_events (id, goal_id, kind, from_version, to_version, change_reason, before_json, after_json, proposal_json, status, created_at, confirmed_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(event.id, event.goalId, event.kind, event.fromVersion, event.toVersion, event.changeReason,
      JSON.stringify(event.before), JSON.stringify(event.after), event.proposal === null ? null : JSON.stringify(event.proposal),
      event.status, event.createdAt, event.confirmedAt)
  }

  /**
   * Mark one goal change confirmed or rejected.
   * @param id - the record's id
   * @param status - how the proposal was settled
   * @param confirmedAt - when the learner settled it, in ISO form
   */
  settleGoalEvent(id: string, status: 'confirmed' | 'rejected', confirmedAt: string): void {
    this.db.prepare('UPDATE goal_events SET status = ?, confirmed_at = ? WHERE id = ?').run(status, confirmedAt, id)
  }

  /**
   * Insert one action.
   * @param action - the action to insert
   */
  insertAction(action: LearningAction): void {
    this.db.prepare(
      'INSERT INTO actions (id, goal_id, branch_id, action_type, title, summary, tasks_json, description, rationale, '
      + 'success_criteria_json, estimated_minutes, tool_tier, size, difficulty, alternatives_json, '
      + 'status, verify_failed_count, sequence, session_id, created_at, started_at, completed_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      action.id, action.goalId, action.branchId, action.actionType, action.title, action.summary, JSON.stringify(action.tasks),
      action.description, action.rationale, JSON.stringify(action.successCriteria), action.estimatedMinutes, action.toolTier,
      action.size, action.difficulty, JSON.stringify(action.alternatives), action.status, action.verifyFailedCount,
      action.sequence, action.sessionId, action.createdAt, action.startedAt, action.completedAt,
    )
  }

  /**
   * Write every mutable field of one existing action.
   * @param action - the action
   */
  updateAction(action: LearningAction): void {
    // The other sizes are written as given: a step that started comes in none, so pass the step as it is to stand.
    this.db.prepare(
      'UPDATE actions SET branch_id = ?, status = ?, verify_failed_count = ?, session_id = ?, started_at = ?, completed_at = ?, '
      + 'alternatives_json = ? WHERE id = ?',
    ).run(
      action.branchId, action.status, action.verifyFailedCount, action.sessionId, action.startedAt, action.completedAt,
      JSON.stringify(action.alternatives), action.id,
    )
  }

  /**
   * Change what a waiting step has the learner do to one of its other sizes. The step keeps its id and its
   * place in the goal, and comes without other sizes afterwards.
   * @param action - the waiting step
   * @param offer - the size the step takes: one of its other sizes, or its own to put it back
   * @param alternatives - the other sizes it comes in afterwards; none once one of them was taken
   */
  offerWith(action: LearningAction, offer: LearningStepOffer, alternatives: readonly LearningStepOffer[] = []): void {
    this.db.prepare(
      'UPDATE actions SET action_type = ?, title = ?, summary = ?, tasks_json = ?, description = ?, rationale = ?, '
      + 'success_criteria_json = ?, estimated_minutes = ?, tool_tier = ?, size = ?, difficulty = ?, alternatives_json = ? WHERE id = ?',
    ).run(
      offer.actionType, offer.title, offer.summary, JSON.stringify(offer.tasks), offer.description, offer.rationale,
      JSON.stringify(offer.successCriteria), offer.estimatedMinutes, offer.toolTier, offer.size, offer.difficulty,
      JSON.stringify(alternatives), action.id,
    )
  }

  /**
   * Read one action.
   * @param id - the record's id
   * @returns the action with that id.
   */
  action(id: ActionId): LearningAction | null {
    const row = one(this.db, 'SELECT * FROM actions WHERE id = ?', id)
    return row === undefined ? null : actionOf(row)
  }

  /**
   * Every action of the goal, in proposal order.
   * @param goalId - the goal's id
   * @returns the goal's actions in proposal order.
   */
  actionsForGoal(goalId: GoalId): LearningAction[] {
    return all(this.db, 'SELECT * FROM actions WHERE goal_id = ? ORDER BY sequence', goalId).map(actionOf)
  }

  /**
   * The goal's actions that are in one of the statuses.
   * @param goalId - the goal's id
   * @param statuses - the statuses to keep
   * @returns the goal's actions with one of the given statuses, in proposal order.
   */
  actionsWithStatus(goalId: GoalId, statuses: readonly LearningAction['status'][]): LearningAction[] {
    return all(this.db,
      `SELECT * FROM actions WHERE goal_id = ? AND status IN (${statuses.map(() => '?').join(', ')}) ORDER BY sequence`,
      goalId, ...statuses).map(actionOf)
  }

  /**
   * The action whose conversation is the session.
   * @param sessionId - the conversation session's id
   * @returns the action whose conversation is that session, when one is.
   */
  actionBySession(sessionId: SessionId): LearningAction | null {
    const row = one(this.db, 'SELECT * FROM actions WHERE session_id = ? ORDER BY sequence DESC LIMIT 1', sessionId)
    return row === undefined ? null : actionOf(row)
  }

  /**
   * The number the goal's next action takes.
   * @param goalId - the goal's id
   * @returns the proposal order number for the goal's next action.
   */
  nextSequence(goalId: GoalId): number {
    const row = one(this.db, 'SELECT COUNT(*) AS total FROM actions WHERE goal_id = ?', goalId)
    /* v8 ignore next -- a count always answers with one row */
    return row === undefined ? 1 : integer(row, 'total') + 1
  }

  /**
   * The learning session that owns the conversation.
   * @param dshSessionId - the conversation session's id
   * @returns the conversation session record bound to that Harness session, when one is.
   */
  learningSession(dshSessionId: SessionId): LearningSessionRecord | null {
    const row = one(this.db,
      `SELECT ${SESSION_COLUMNS} FROM learning_sessions WHERE dsh_session_id = ?`,
      dshSessionId)
    return row === undefined ? null : sessionOf(row)
  }

  /**
   * Insert one conversation session record.
   * @param session - the session to insert
   */
  insertLearningSession(session: LearningSessionRecord): void {
    this.db.prepare(
      'INSERT INTO learning_sessions (id, goal_id, action_id, dsh_session_id, mode, status, summary, started_at, ended_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(session.id, session.goalId, session.actionId, session.dshSessionId, session.mode, session.status,
      session.summary, session.startedAt, session.endedAt)
  }

  /**
   * Attach an open session to its goal once the goal exists.
   * @param id - the record's id
   * @param goalId - the goal's id
   */
  bindLearningSessionGoal(id: string, goalId: GoalId): void {
    this.db.prepare('UPDATE learning_sessions SET goal_id = ? WHERE id = ?').run(goalId, id)
  }

  /**
   * Record what a dialogue amounted to, as the next-step decision summarized it.
   * @param dshSessionId - the conversation session's id
   * @param summary - the summary to keep
   */
  updateLearningSessionSummary(dshSessionId: SessionId, summary: string): void {
    this.db.prepare('UPDATE learning_sessions SET summary = ? WHERE dsh_session_id = ?').run(summary, dshSessionId)
  }

  /**
   * End the open goal dialogue, if one is open.
   * @param endedAt - when the session ended, in ISO form
   */
  closeOpenDialogue(endedAt: string): void {
    this.db.prepare("UPDATE learning_sessions SET status = 'closed', ended_at = ? WHERE mode = 'onboarding' AND status = 'open'").run(endedAt)
  }

  /**
   * The newest goal dialogue session that is still open, when one is.
   * @returns the open goal dialogue, or null when none is open.
   */
  openDialogue(): LearningSessionRecord | null {
    const row = one(this.db,
      `SELECT ${SESSION_COLUMNS} FROM learning_sessions WHERE mode = 'onboarding' AND status = 'open' ORDER BY started_at DESC, rowid DESC LIMIT 1`)
    return row === undefined ? null : sessionOf(row)
  }

  /**
   * Remove one conversation session record; its Harness session log is not a learning record and stays.
   * @param dshSessionId - the conversation session's id
   */
  deleteLearningSession(dshSessionId: SessionId): void {
    this.db.prepare('DELETE FROM learning_sessions WHERE dsh_session_id = ?').run(dshSessionId)
  }

  /**
   * Forget one conversation: the cards it showed and the record that binds its Harness session to a step. The
   * step's own record and its evidence stay, and so does the Harness session log; the step says it opens no
   * conversation.
   * @param dshSessionId - the conversation session's id
   */
  forgetConversation(dshSessionId: SessionId): void {
    this.db.prepare('DELETE FROM learning_cards WHERE dsh_session_id = ?').run(dshSessionId)
    this.deleteLearningSession(dshSessionId)
    this.db.prepare('UPDATE actions SET session_id = NULL WHERE session_id = ?').run(dshSessionId)
  }

  /**
   * Mark every proposed change of the goal rejected, except the one named.
   * @param goalId - the goal's id
   * @param keep - the one proposal that stays waiting
   * @param rejectedAt - when it was rejected, in ISO form
   */
  rejectProposedGoalEvents(goalId: GoalId, keep: string | null, rejectedAt: string): void {
    this.db.prepare("UPDATE goal_events SET status = 'rejected', confirmed_at = ? WHERE goal_id = ? AND status = 'proposed' AND id <> ?")
      .run(rejectedAt, goalId, keep ?? '')
  }

  /**
   * Close decision sessions an interrupted process left open.
   * @param endedAt - when the session ended, in ISO form
   */
  closeStaleDecisionSessions(endedAt: string): void {
    this.db.prepare("UPDATE learning_sessions SET status = 'closed', ended_at = ? WHERE mode = 'decide' AND status = 'open'").run(endedAt)
  }

  /**
   * Write a consistent copy of the whole database to a new file.
   * @param path - the file to write the copy to
   */
  backupTo(path: string): void {
    this.db.exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`)
  }

  /**
   * Record the summary and end time of one session.
   * @param dshSessionId - the conversation session's id
   * @param summary - the summary to keep
   * @param endedAt - when the session ended, in ISO form
   */
  closeLearningSession(dshSessionId: SessionId, summary: string, endedAt: string): void {
    this.db.prepare('UPDATE learning_sessions SET status = \'closed\', summary = ?, ended_at = ? WHERE dsh_session_id = ?')
      .run(summary, endedAt, dshSessionId)
  }

  /**
   * Read one knowledge item.
   * @param id - the record's id
   * @returns the knowledge item with that id.
   */
  knowledge(id: KnowledgeId): LearningKnowledgeItem | null {
    const row = one(this.db, 'SELECT * FROM knowledge_items WHERE id = ?', id)
    return row === undefined ? null : knowledgeOf(row)
  }

  /**
   * The goal's knowledge items.
   * @param goalId - the goal's id
   * @returns the goal's knowledge items, alphabetical by concept.
   */
  knowledgeForGoal(goalId: GoalId): LearningKnowledgeItem[] {
    return all(this.db, 'SELECT * FROM knowledge_items WHERE goal_id = ? ORDER BY concept', goalId).map(knowledgeOf)
  }

  /**
   * The goal's knowledge item for one concept.
   * @param goalId - the goal's id
   * @param concept - the concept's name
   * @returns the goal's knowledge item with that exact concept, when one is.
   */
  knowledgeByConcept(goalId: GoalId, concept: string): LearningKnowledgeItem | null {
    const row = one(this.db, 'SELECT * FROM knowledge_items WHERE goal_id = ? AND concept = ?', goalId, concept)
    return row === undefined ? null : knowledgeOf(row)
  }

  /**
   * Insert one knowledge item.
   * @param item - the knowledge item to insert
   */
  insertKnowledge(item: LearningKnowledgeItem): void {
    this.db.prepare(
      'INSERT INTO knowledge_items (id, goal_id, concept, description, mastery_state, confidence, last_assessed_at, updated_at) '
      + 'VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    ).run(item.id, item.goalId, item.concept, item.description, item.mastery, item.lastAssessedAt, item.updatedAt)
  }

  /**
   * Write the mastery fields of one existing knowledge item.
   * @param item - the knowledge item
   */
  updateKnowledge(item: LearningKnowledgeItem): void {
    this.db.prepare('UPDATE knowledge_items SET description = ?, mastery_state = ?, last_assessed_at = ?, updated_at = ? WHERE id = ?')
      .run(item.description, item.mastery, item.lastAssessedAt, item.updatedAt, item.id)
  }

  /**
   * An action's evidence, oldest first.
   * @param actionId - the action's id
   * @returns the evidence recorded for one action, oldest first.
   */
  evidenceForAction(actionId: ActionId): LearningEvidence[] {
    return all(this.db,
      `SELECT ${EVIDENCE_COLUMNS} FROM learning_evidence WHERE action_id = ? ORDER BY rowid`, actionId).map(evidenceOf)
  }

  /**
   * The goal's newest evidence.
   * @param goalId - the goal's id
   * @param limit - the most records to return
   * @returns the goal's most recent evidence records, newest first, at most `limit`.
   */
  recentEvidence(goalId: GoalId, limit: number): LearningEvidence[] {
    return all(this.db,
      `SELECT ${EVIDENCE_COLUMNS.split(', ').map(column => `e.${column}`).join(', ')} `
      + 'FROM learning_evidence e JOIN actions a ON a.id = e.action_id WHERE a.goal_id = ? ORDER BY e.rowid DESC LIMIT ?', goalId, limit)
      .map(evidenceOf)
  }

  /**
   * Insert one evidence record.
   * @param evidence - the evidence to insert
   */
  insertEvidence(evidence: LearningEvidence): void {
    this.db.prepare(
      'INSERT INTO learning_evidence (id, knowledge_id, action_id, concept, evidence_type, evidence_content, outcome, criterion_indexes_json, created_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(evidence.id, evidence.knowledgeId, evidence.actionId, evidence.concept, evidence.evidenceType, evidence.content,
      evidence.outcome, JSON.stringify(evidence.criterionIndexes), evidence.createdAt)
  }

  /**
   * Read one branch.
   * @param id - the record's id
   * @returns the branch with that id.
   */
  branch(id: BranchId): LearningBranch | null {
    const row = one(this.db, 'SELECT * FROM branches WHERE id = ?', id)
    return row === undefined ? null : branchOf(row)
  }

  /**
   * The goal's branches that are in one of the statuses.
   * @param goalId - the goal's id
   * @param statuses - the statuses to keep
   * @returns the goal's branches with one of the given statuses, outermost first.
   */
  branchesWithStatus(goalId: GoalId, statuses: readonly LearningBranch['status'][]): LearningBranch[] {
    return all(this.db,
      `SELECT * FROM branches WHERE goal_id = ? AND status IN (${statuses.map(() => '?').join(', ')}) ORDER BY depth`, goalId, ...statuses)
      .map(branchOf)
  }

  /**
   * Insert one branch.
   * @param branch - the branch to insert
   */
  insertBranch(branch: LearningBranch): void {
    this.db.prepare(
      'INSERT INTO branches (id, goal_id, parent_branch_id, depth, source_action_id, source_action_title, knowledge_gap, why_required, '
      + 'minimum_scope, minimum_success_criteria_json, exit_condition, return_point, return_action_id, status, created_at, closed_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(branch.id, branch.goalId, branch.parentBranchId, branch.depth, branch.sourceActionId, branch.sourceActionTitle,
      branch.knowledgeGap, branch.whyRequired, branch.minimumScope, JSON.stringify(branch.minimumSuccessCriteria),
      branch.exitCondition, branch.returnPoint, branch.returnActionId, branch.status, branch.createdAt, branch.closedAt)
  }

  /**
   * Write the mutable fields of one existing branch.
   * @param branch - the branch whose minimum criteria are the standard
   */
  updateBranch(branch: LearningBranch): void {
    this.db.prepare('UPDATE branches SET status = ?, closed_at = ? WHERE id = ?').run(branch.status, branch.closedAt, branch.id)
  }

  /**
   * The goal's gap reports.
   * @param goalId - the goal's id
   * @returns the goal's gap flags, newest first.
   */
  gapFlagsForGoal(goalId: GoalId): LearningGapFlag[] {
    return all(this.db,
      'SELECT g.id, g.action_id, g.gap, g.why_it_blocks, g.minimum_needed, g.status, g.created_at '
      + 'FROM gap_flags g JOIN actions a ON a.id = g.action_id WHERE a.goal_id = ? ORDER BY g.rowid DESC', goalId).map(gapFlagOf)
  }

  /**
   * Insert one gap flag.
   * @param flag - the gap report to insert
   */
  insertGapFlag(flag: LearningGapFlag): void {
    this.db.prepare('INSERT INTO gap_flags (id, action_id, gap, why_it_blocks, minimum_needed, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(flag.id, flag.actionId, flag.gap, flag.whyItBlocks, flag.minimumNeeded, flag.status, flag.createdAt)
  }

  /**
   * Write the status of one existing gap flag.
   * @param flag - the gap report
   */
  updateGapFlag(flag: LearningGapFlag): void {
    this.db.prepare('UPDATE gap_flags SET status = ? WHERE id = ?').run(flag.status, flag.id)
  }

  /**
   * Read one gap report.
   * @param id - the record's id
   * @returns the gap flag with that id.
   */
  gapFlag(id: GapFlagId): LearningGapFlag | null {
    const row = one(this.db, 'SELECT * FROM gap_flags WHERE id = ?', id)
    return row === undefined ? null : gapFlagOf(row)
  }

  /**
   * Store a card one of the agent's turns showed. It takes no answer until the learner gives one.
   * @param card - the card to insert
   */
  insertCard(card: Omit<LearningCardRecord, 'answer' | 'correct' | 'answeredAt' | 'run'>): void {
    this.db.prepare(
      'INSERT INTO learning_cards (id, action_id, session_id, dsh_session_id, preset, kind, card_json, answer, correct, answered_at, run, created_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      card.callId, card.actionId, card.sessionId, card.dshSessionId, card.preset, card.card.kind, JSON.stringify(card.card),
      null, null, null, null, card.createdAt,
    )
  }

  /**
   * Read one stored card.
   * @param id - the card's id
   * @returns the card and the answer it has taken, or null when no card of that id is stored.
   */
  card(id: CardId): LearningCardRecord | null {
    const row = one(this.db, 'SELECT * FROM learning_cards WHERE id = ?', id)
    return row === undefined ? null : cardOf(row)
  }

  /**
   * Write the answer a learner gave a card.
   * @param id - the card's id
   * @param answer - the answer as the agent reads it
   * @param correct - whether it was right; null when the agent judges it
   * @param answeredAt - the time of the answer, in ISO form
   * @param run - the run that went with code the learner handed in; null for every other answer
   */
  storeCardAnswer(
    id: CardId, answer: string, correct: boolean | null, answeredAt: string, run: LearningCodeRun | null = null,
  ): void {
    this.db.prepare('UPDATE learning_cards SET answer = ?, correct = ?, answered_at = ?, run = ? WHERE id = ?')
      .run(answer, correct === null ? null : Number(correct), answeredAt, run === null ? null : JSON.stringify(run), id)
  }

  /**
   * The answers given in one conversation's cards, oldest first.
   * @param sessionId - the conversation
   * @returns every answered card of that conversation.
   */
  answeredCards(sessionId: SessionId): LearningCardAnswer[] {
    return all(this.db, 'SELECT id, answer, correct, run FROM learning_cards WHERE dsh_session_id = ? AND answer IS NOT NULL ORDER BY rowid', sessionId)
      .map((row) => {
        const verdict = optionalInteger(row, 'correct')
        const run = optionalText(row, 'run')
        return {
          callId: brandString<CardId>(text(row, 'id')), answer: text(row, 'answer'), correct: verdict === null ? null : verdict === 1,
          ...(run === null ? {} : { run: parseJson(run, 'run') as LearningCodeRun }),
        }
      })
  }

  /**
   * Read every learning record for a backup file. Conversation transcripts are not included.
   * @param exportedAt - the time of the export, in ISO form
   * @returns every learning record, for export.
   */
  exportAll(exportedAt: string): LearningExport {
    return {
      format: 'nstep-learning-backup',
      version: 1,
      exportedAt,
      profile: this.getProfile(),
      preferences: this.getPreferences(),
      goals: this.listGoals(),
      goalEvents: all(this.db,
        `SELECT ${GOAL_EVENT_COLUMNS}, before_json, after_json, proposal_json FROM goal_events ORDER BY rowid`).map(goalChangeOf),
      actions: all(this.db, 'SELECT * FROM actions ORDER BY rowid').map(actionOf),
      knowledge: all(this.db, 'SELECT * FROM knowledge_items ORDER BY rowid').map(knowledgeOf),
      evidence: all(this.db, `SELECT ${EVIDENCE_COLUMNS} FROM learning_evidence ORDER BY rowid`).map(evidenceOf),
      branches: all(this.db, 'SELECT * FROM branches ORDER BY rowid').map(branchOf),
      gapFlags: all(this.db, 'SELECT * FROM gap_flags ORDER BY rowid').map(gapFlagOf),
      cards: all(this.db, 'SELECT * FROM learning_cards ORDER BY rowid').map(cardOf),
    }
  }

  /**
   * Delete every learning record. Run inside a transaction: actions and branches
   * reference each other, so foreign keys are checked when that transaction commits.
   * Conversation transcripts are not learning records and stay.
   */
  deleteAll(): void {
    this.db.exec('PRAGMA defer_foreign_keys = ON')
    for (const table of ['learning_cards', 'learning_evidence', 'gap_flags', 'learning_sessions', 'actions', 'branches', 'knowledge_items', 'goal_events', 'goals', 'user_profile', 'learner_preferences']) {
      this.db.exec(`DELETE FROM ${table}`)
    }
  }

  /**
   * Replace every learning record with an export's contents, in dependency order.
   * @param data - the records to restore
   */
  restoreAll(data: LearningExport): void {
    this.deleteAll()
    if (data.profile !== null) {
      this.db.prepare('INSERT INTO user_profile (id, baseline, expectations, time_constraint, updated_at) VALUES (1, ?, ?, ?, ?)')
        .run(data.profile.baseline, data.profile.expectations, data.profile.timeConstraint, data.exportedAt)
    }
    // A backup written before the welcome questionnaire carries no answers: the file, not this build's
    // parameter type, decides what it holds.
    const restoredPreferences = (data as { preferences?: LearningPreferences | null }).preferences
    if (restoredPreferences !== null && restoredPreferences !== undefined) {
      this.setPreferences(restoredPreferences, data.exportedAt)
    }
    for (const goal of data.goals) this.insertGoal(goal)
    for (const event of data.goalEvents) this.insertGoalEvent(event)
    // Actions reference branches and branches reference actions: load actions detached, then branches, then reattach.
    for (const action of data.actions) this.insertAction({ ...stepFieldsOf(action), branchId: null })
    for (const branch of data.branches) this.insertBranch(branch)
    for (const action of data.actions) {
      if (action.branchId !== null) {
        this.db.prepare('UPDATE actions SET branch_id = ? WHERE id = ?').run(action.branchId, action.id)
      }
    }
    // Transcripts are not learning records; a restored action keeps its conversation binding only as an id.
    for (const action of data.actions) {
      if (action.sessionId === null) continue
      this.insertLearningSession({
        id: `restored-${action.id}`,
        goalId: action.goalId,
        actionId: action.id,
        dshSessionId: action.sessionId,
        mode: 'teach',
        status: action.status === 'in_progress' || action.status === 'awaiting_verification' ? 'open' : 'closed',
        summary: '',
        startedAt: action.startedAt ?? action.createdAt,
        endedAt: action.completedAt,
      })
    }
    this.restoreCards(data)
    for (const item of data.knowledge) this.insertKnowledge(item)
    for (const evidence of data.evidence) this.insertEvidence(evidence)
    for (const flag of data.gapFlags) this.insertGapFlag(flag)
  }

  /**
   * Put back the cards of a backup. A card hangs on the record of the conversation that showed it, so only the
   * cards of started steps come back: their conversation records are rebuilt above as `restored-<action id>`.
   * A card of a goal dialogue is left out, as goal dialogues are not restored and it has no record to hang on;
   * so is a card whose step is not in the backup, never started, or shows another conversation than its step's.
   * @param data - the backup to restore
   */
  private restoreCards(data: LearningExport): void {
    // A backup written before cards were kept carries none: the file, not this build's parameter type, decides.
    const cards = (data as { cards?: LearningCardRecord[] }).cards ?? []
    for (const card of cards) {
      const owner = data.actions.find(action => action.id === card.actionId)
      if (owner === undefined || owner.sessionId === null || owner.sessionId !== card.dshSessionId) continue
      this.insertCard({ ...card, sessionId: `restored-${owner.id}` })
      if (card.answer !== null) {
        this.storeCardAnswer(card.callId, card.answer, card.correct, card.answeredAt ?? data.exportedAt, card.run)
      }
    }
  }
}
