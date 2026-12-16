import { statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { LEARNING_MIGRATIONS, LEARNING_SCHEMA_VERSION, openLearningDatabase } from '../src/schema.ts'
import { LearningStore } from '../src/store.ts'
import type { LearningStore as Store } from '../src/store.ts'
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
  LearningCardRecord,
  LearningCodeRun,
  LearningGoal,
  LearningKnowledgeItem,
  LearningStepOffer,
} from '../src/types.ts'

const roots: string[] = []
const stores: LearningStore[] = []

async function open(): Promise<Store> {
  const db = await openLearningDatabase(':memory:')
  const store = new LearningStore(db)
  stores.push(store)
  return store
}

afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const goalId = (id: string): GoalId => brandString<GoalId>(id)
const knowledgeId = (id: string): KnowledgeId => brandString<KnowledgeId>(id)
const evidenceId = (id: string): EvidenceId => brandString<EvidenceId>(id)
const flagId = (id: string): GapFlagId => brandString<GapFlagId>(id)

const goal = (id: string, status: LearningGoal['status'] = 'active'): LearningGoal => ({
  id: brandString<GoalId>(id), title: '学会编程', description: '从零开始', aiUnderstanding: '能写出小程序', status, version: 1,
  createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
})

const action = (goalId: string, sequence: number, patch: Partial<LearningAction> = {}): LearningAction => ({
  id: brandString<ActionId>(`action-${sequence}`), goalId: brandString<GoalId>(goalId), branchId: null, actionType: 'learn',
  title: `第 ${sequence} 步`, summary: '', tasks: [], description: '', rationale: '', successCriteria: ['能做到 A', '能做到 B'], estimatedMinutes: 20,
  toolTier: 'none', size: null, difficulty: null, alternatives: [], status: 'recommended', verifyFailedCount: 0, sequence, sessionId: null,
  createdAt: '2026-12-04T00:00:00.000Z', startedAt: null, completedAt: null, ...patch,
})

describe('opening the database', () => {
  it('creates a file database owner-only, stamped with the schema version', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nstep-learning-'))
    roots.push(root)
    const path = join(root, 'nested', 'learning.sqlite')
    const db = await openLearningDatabase(path)
    try {
      const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
      expect(user_version).toBe(LEARNING_SCHEMA_VERSION)
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(row => row.name)
      expect(tables).toEqual([
        'actions', 'branches', 'gap_flags', 'goal_events', 'goals', 'knowledge_items', 'learner_preferences', 'learning_cards',
        'learning_evidence', 'learning_sessions', 'user_profile',
      ])
    } finally {
      db.close()
    }
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('reopens an existing database without re-running migrations and keeps its rows', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nstep-learning-'))
    roots.push(root)
    const path = join(root, 'learning.sqlite')
    const first = new LearningStore(await openLearningDatabase(path))
    first.insertGoal(goal('goal-1'))
    first.close()
    const second = new LearningStore(await openLearningDatabase(path))
    stores.push(second)
    expect(second.currentGoal()?.id).toBe('goal-1')
  })

  it('refuses a database written by a newer build', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nstep-learning-'))
    roots.push(root)
    const path = join(root, 'learning.sqlite')
    const db = await openLearningDatabase(path)
    db.exec(`PRAGMA user_version = ${LEARNING_SCHEMA_VERSION + 1}`)
    db.close()
    await expect(openLearningDatabase(path)).rejects.toMatchObject({ code: 'LEARNING_SCHEMA_VERSION' })
  })

  it('brings a database written before code cards to the current version, keeping every card', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nstep-learning-'))
    roots.push(root)
    const path = join(root, 'learning.sqlite')
    // The database as a build before code cards left it: the first three migrations, stamped with that version.
    const old = new DatabaseSync(path)
    LEARNING_MIGRATIONS.slice(0, 3).forEach((sql) => { old.exec(sql) })
    old.exec('PRAGMA user_version = 3')
    // The card belongs to a conversation, as every stored card does.
    new LearningStore(old).insertLearningSession({
      id: 'ls-1', goalId: null, actionId: null, dshSessionId: SessionId('session-1'), mode: 'onboarding',
      status: 'closed', summary: '', startedAt: '2026-12-07T09:00:00.000Z', endedAt: '2026-12-07T11:00:00.000Z',
    })
    old.prepare(
      'INSERT INTO learning_cards (id, action_id, session_id, dsh_session_id, preset, kind, card_json, answer, correct, answered_at, created_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'call-1', null, 'ls-1', 'session-1', 'nstep-learn', 'choice',
      JSON.stringify({
        kind: 'choice', title: '', body: '', question: '熊猫主食是什么？', options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }],
        accepted: [], explanation: '', chips: [],
      }),
      '竹子', 1, '2026-12-07T10:00:00.000Z', '2026-12-07T10:00:00.000Z',
    )
    old.close()
    const db = await openLearningDatabase(path)
    const store = new LearningStore(db)
    stores.push(store)
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: LEARNING_SCHEMA_VERSION })
    // The answer is where it was; the card gains the fields a card has since code cards.
    expect(store.card(brandString<CardId>('call-1'))).toMatchObject({
      answer: '竹子', correct: true, run: null, card: { kind: 'choice', language: 'python', starter: '' },
    })
    expect(store.answeredCards(SessionId('session-1'))).toMatchObject([{ callId: 'call-1', answer: '竹子', correct: true }])
    // A code card fits the table now.
    store.insertCard({
      callId: brandString<CardId>('call-2'), actionId: null, sessionId: 'ls-1', dshSessionId: SessionId('session-1'), preset: 'nstep-learn',
      card: {
        kind: 'code', title: '', body: '打印 hello', question: '', options: [], accepted: [], explanation: '', chips: [],
        language: 'python', starter: '',
      },
      createdAt: '2026-12-07T10:01:00.000Z',
    })
    const run: LearningCodeRun = {
      language: 'python', code: 'print("hello")', exitCode: 0, timedOut: false, stdout: 'hello\n', stderr: '', durationMs: 120,
    }
    store.storeCardAnswer(brandString<CardId>('call-2'), run.code, null, '2026-12-07T10:02:00.000Z', run)
    // What a page opened again reads: the code, and the run that went with it.
    expect(store.answeredCards(SessionId('session-1'))).toMatchObject([
      { callId: 'call-1', answer: '竹子', correct: true },
      { callId: 'call-2', answer: 'print("hello")', correct: null, run: { exitCode: 0, stdout: 'hello\n' } },
    ])
  })
})

describe('goals and actions', () => {
  it('stores a goal, its actions in proposal order, and finds them by status and session', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    const sessionId = SessionId('session-a')
    store.insertAction(action('goal-1', 1, { status: 'completed', completedAt: '2026-12-04T01:00:00.000Z' }))
    store.insertAction(action('goal-1', 2, { status: 'in_progress', sessionId, startedAt: '2026-12-04T01:10:00.000Z', toolTier: 'code', estimatedMinutes: null }))
    store.insertAction(action('goal-1', 3))
    expect(store.nextSequence(goalId('goal-1'))).toBe(4)
    expect(store.actionsWithStatus(goalId('goal-1'), ['in_progress', 'awaiting_verification']).map(item => item.sequence)).toEqual([2])
    expect(store.actionsWithStatus(goalId('goal-1'), ['recommended']).map(item => item.sequence)).toEqual([3])
    expect(store.actionBySession(sessionId)?.sequence).toBe(2)
    const read = store.action(brandString<ActionId>('action-2'))
    expect(read).toMatchObject({ title: '第 2 步', status: 'in_progress', toolTier: 'code', estimatedMinutes: null, successCriteria: ['能做到 A', '能做到 B'], sessionId })
  })

  it('rolls back every change of a failed transaction', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    expect(() => store.transaction(() => {
      store.insertAction(action('goal-1', 1))
      throw new Error('boom')
    })).toThrow('boom')
    expect(store.actionsForGoal(goalId('goal-1'))).toEqual([])
  })

  it('lists the finished goals other than the one named, newest first, within a limit', async () => {
    const store = await open()
    const dated = (id: string, status: LearningGoal['status'], createdAt: string): LearningGoal => ({ ...goal(id, status), createdAt })
    store.insertGoal(dated('goal-old', 'archived', '2026-12-01T00:00:00.000Z'))
    store.insertGoal(dated('goal-paused', 'paused', '2026-12-02T00:00:00.000Z'))
    store.insertGoal(dated('goal-done', 'completed', '2026-12-03T00:00:00.000Z'))
    store.insertGoal(dated('goal-current', 'active', '2026-12-04T00:00:00.000Z'))
    // Only a goal that finished is history; a goal still being worked on is not, whichever status it has.
    expect(store.pastGoals(null, 10).map(item => item.id)).toEqual(['goal-done', 'goal-old'])
    // The goal named is left out, as the service names the current one; the limit keeps the newest.
    expect(store.pastGoals(brandString<GoalId>('goal-done'), 10).map(item => item.id)).toEqual(['goal-old'])
    expect(store.pastGoals(brandString<GoalId>('goal-current'), 1).map(item => item.id)).toEqual(['goal-done'])
  })

  it('treats an action inside a branch as belonging to it', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    store.insertAction(action('goal-1', 1, { status: 'paused' }))
    const branch: LearningBranch = {
      id: brandString<BranchId>('branch-1'), goalId: brandString<GoalId>('goal-1'), parentBranchId: null, depth: 1,
      sourceActionId: brandString<ActionId>('action-1'), sourceActionTitle: '第 1 步', knowledgeGap: '循环', whyRequired: '例子都用到',
      minimumScope: '会写 for', minimumSuccessCriteria: ['能写 for'], exitCondition: '独立写出一个', returnPoint: '回到第 1 步',
      returnActionId: brandString<ActionId>('action-1'), status: 'in_progress', createdAt: '2026-12-04T00:00:00.000Z', closedAt: null,
    }
    store.insertBranch(branch)
    store.insertAction(action('goal-1', 2, { branchId: branch.id, status: 'in_progress' }))
    expect(store.branchesWithStatus(goalId('goal-1'), ['in_progress', 'awaiting_verification'])[0]).toMatchObject({ depth: 1, minimumSuccessCriteria: ['能写 for'] })
    expect(store.actionsForGoal(goalId('goal-1')).map(item => [item.sequence, item.branchId])).toEqual([[1, null], [2, 'branch-1']])
    expect(store.branch(brandString<BranchId>('branch-1'))?.returnActionId).toBe('action-1')
  })
})

describe('knowledge, evidence, and gap flags', () => {
  it('keeps one item per concept and lists the evidence of an action oldest first', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    store.insertAction(action('goal-1', 1))
    const item: LearningKnowledgeItem = {
      id: knowledgeId('knowledge-1'), goalId: brandString<GoalId>('goal-1'), concept: '变量', description: '', mastery: 'unknown',
      lastAssessedAt: null, updatedAt: '2026-12-04T00:00:00.000Z',
    }
    store.insertKnowledge(item)
    store.updateKnowledge({ ...item, mastery: 'developing', updatedAt: '2026-12-04T01:00:00.000Z' })
    expect(store.knowledgeByConcept(goalId('goal-1'), '变量')).toMatchObject({ id: 'knowledge-1', mastery: 'developing' })
    expect(store.knowledge(knowledgeId('knowledge-1'))?.concept).toBe('变量')
    const base = { actionId: brandString<ActionId>('action-1'), knowledgeId: knowledgeId('knowledge-1'), concept: '变量', content: '用户原话', createdAt: '2026-12-04T00:00:00.000Z' }
    store.insertEvidence({ ...base, id: evidenceId('evidence-1'), evidenceType: 'recall', outcome: 'fail', criterionIndexes: [0] })
    store.insertEvidence({ ...base, id: evidenceId('evidence-2'), evidenceType: 'recall', outcome: 'pass', criterionIndexes: [0, 1] })
    expect(store.evidenceForAction(brandString<ActionId>('action-1')).map(record => [record.outcome, record.criterionIndexes])).toEqual([['fail', [0]], ['pass', [0, 1]]])
    expect(store.recentEvidence(goalId('goal-1'), 10).map(record => record.id)).toEqual(['evidence-2', 'evidence-1'])
  })

  it('stores a gap flag under its action and changes its status', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    store.insertAction(action('goal-1', 1))
    const flag = { id: flagId('flag-1'), actionId: brandString<ActionId>('action-1'), gap: '循环', whyItBlocks: '看不懂例子', minimumNeeded: '会写 for', status: 'open' as const, createdAt: '2026-12-04T00:00:00.000Z' }
    store.insertGapFlag(flag)
    store.updateGapFlag({ ...flag, status: 'accepted' })
    expect(store.gapFlagsForGoal(goalId('goal-1'))).toEqual([expect.objectContaining({ id: 'flag-1', status: 'accepted', gap: '循环' })])
    expect(store.gapFlag(flagId('flag-1'))?.status).toBe('accepted')
  })
})

describe('goal changes', () => {
  it('keeps the complete goal before and after a change and the proposal attached to it', async () => {
    const store = await open()
    const before = goal('goal-1')
    store.insertGoal(before)
    const after = { ...before, title: '学会 Python', version: 2 }
    store.insertGoalEvent({
      id: 'change-1', goalId: before.id, kind: 'revise', fromVersion: 1, toVersion: 2, changeReason: '缩小范围', before, after,
      proposal: { id: 'change-1', kind: 'revise', title: after.title, description: '', aiUnderstanding: '', baseline: '', expectations: '', timeConstraint: '', changeReason: '缩小范围', scope: [], limits: [], createdAt: '2026-12-04T02:00:00.000Z' },
      status: 'proposed', createdAt: '2026-12-04T02:00:00.000Z', confirmedAt: null,
    })
    const proposed = store.proposedGoalEvent(goalId('goal-1'))
    expect(proposed).toMatchObject({ id: 'change-1', before: { title: '学会编程', version: 1 }, after: { title: '学会 Python', version: 2 } })
    expect(proposed?.proposal?.kind).toBe('revise')
    store.settleGoalEvent('change-1', 'confirmed', '2026-12-04T02:05:00.000Z')
    expect(store.proposedGoalEvent(goalId('goal-1'))).toBeNull()
    expect(store.goalEvents(goalId('goal-1'))).toEqual([expect.objectContaining({ id: 'change-1', status: 'confirmed', confirmedAt: '2026-12-04T02:05:00.000Z' })])
  })

  it('rejects every waiting proposal except the one named', async () => {
    const store = await open()
    const goal1 = goal('goal-1')
    store.insertGoal(goal1)
    const event = (id: string, status: 'proposed' | 'confirmed') => ({
      id, goalId: goal1.id, kind: 'pause' as const, fromVersion: 1, toVersion: 1, changeReason: '', before: goal1, after: goal1, proposal: null,
      status, createdAt: '2026-12-04T02:00:00.000Z', confirmedAt: null,
    })
    store.insertGoalEvent(event('a', 'proposed'))
    store.insertGoalEvent(event('b', 'proposed'))
    store.insertGoalEvent(event('c', 'confirmed'))
    store.rejectProposedGoalEvents(goal1.id, 'b', '2026-12-04T03:00:00.000Z')
    expect(store.proposedGoalEvent(goalId('goal-1'))?.id).toBe('b')
    expect(store.goalEvents(goalId('goal-1')).map(item => [item.id, item.status]).sort()).toEqual([['a', 'rejected'], ['b', 'proposed'], ['c', 'confirmed']])
  })
})

describe('conversation sessions', () => {
  it('finds the open goal dialogue and closes it; keeps decision sessions apart', async () => {
    const store = await open()
    const sessionId = SessionId('session-dialogue')
    store.insertLearningSession({ id: 'ls-1', goalId: null, actionId: null, dshSessionId: sessionId, mode: 'onboarding', status: 'open', summary: '', startedAt: '2026-12-04T00:00:00.000Z', endedAt: null })
    store.insertLearningSession({ id: 'ls-2', goalId: null, actionId: null, dshSessionId: SessionId('session-decide'), mode: 'decide', status: 'open', summary: '', startedAt: '2026-12-04T00:01:00.000Z', endedAt: null })
    expect(store.openDialogue()?.dshSessionId).toBe(sessionId)
    expect(store.learningSession(sessionId)).toMatchObject({ mode: 'onboarding', status: 'open' })
    store.closeStaleDecisionSessions('2026-12-04T00:02:00.000Z')
    expect(store.learningSession(SessionId('session-decide'))).toMatchObject({ status: 'closed', endedAt: '2026-12-04T00:02:00.000Z' })
    store.updateLearningSessionSummary(sessionId, '用户想学编程')
    store.closeOpenDialogue('2026-12-04T00:03:00.000Z')
    expect(store.openDialogue()).toBeNull()
    expect(store.learningSession(sessionId)).toMatchObject({ status: 'closed', summary: '用户想学编程' })
  })
})

describe('export, restore, and clear', () => {
  it('round-trips every record through an export, including branches that reference actions', async () => {
    const store = await open()
    store.setProfile({ baseline: '没学过', expectations: '能写脚本', timeConstraint: '每周 3 小时' }, '2026-12-04T00:00:00.000Z')
    store.insertGoal(goal('goal-1'))
    const paused = action('goal-1', 1, { status: 'paused', sessionId: SessionId('session-1') })
    store.insertAction(paused)
    const branch: LearningBranch = {
      id: brandString<BranchId>('branch-1'), goalId: paused.goalId, parentBranchId: null, depth: 1, sourceActionId: paused.id,
      sourceActionTitle: paused.title, knowledgeGap: '循环', whyRequired: '例子都用到', minimumScope: '会写 for', minimumSuccessCriteria: ['能写 for'],
      exitCondition: '独立写出一个', returnPoint: '回到第 1 步', returnActionId: paused.id, status: 'in_progress',
      createdAt: '2026-12-04T00:00:00.000Z', closedAt: null,
    }
    store.insertBranch(branch)
    store.insertAction(action('goal-1', 2, { branchId: branch.id, status: 'in_progress' }))
    store.insertGapFlag({ id: flagId('flag-1'), actionId: paused.id, gap: '循环', whyItBlocks: '', minimumNeeded: '', status: 'open', createdAt: '2026-12-04T00:00:00.000Z' })
    store.insertGoalEvent({
      id: 'change-1', goalId: paused.goalId, kind: 'create', fromVersion: 0, toVersion: 1, changeReason: '', before: null, after: goal('goal-1'), proposal: null,
      status: 'confirmed', createdAt: '2026-12-04T00:00:00.000Z', confirmedAt: '2026-12-04T00:00:00.000Z',
    })
    const exported = store.exportAll('2026-12-04T05:00:00.000Z')
    expect(exported).toMatchObject({ format: 'nstep-learning-backup', version: 1, profile: { baseline: '没学过' } })
    expect(exported.actions.map(item => [item.sequence, item.status, item.branchId])).toEqual([[1, 'paused', null], [2, 'in_progress', 'branch-1']])
    expect(exported.goalEvents[0]?.after?.title).toBe('学会编程')
    expect(exported.gapFlags).toHaveLength(1)

    const other = await open()
    other.restoreAll(exported)
    expect(other.exportAll('2026-12-04T05:00:00.000Z')).toEqual(exported)
    expect(other.learningSession(SessionId('session-1'))).toMatchObject({ mode: 'teach', status: 'closed' })

    other.transaction(() => { other.deleteAll() })
    expect(other.currentGoal()).toBeNull()
    expect(other.exportAll('2026-12-04T05:00:00.000Z')).toMatchObject({ goals: [], actions: [], profile: null, cards: [] })
  })

  it('round-trips the cards of started steps, and leaves out the cards no restored conversation can carry', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    const started = action('goal-1', 1, { status: 'in_progress', sessionId: SessionId('session-1'), startedAt: '2026-12-04T01:10:00.000Z' })
    store.insertAction(started)
    store.insertAction(action('goal-1', 2))
    const session = (id: string, mode: 'teach' | 'onboarding', actionId: ActionId | null, dsh: string): void => {
      store.insertLearningSession({
        id, goalId: started.goalId, actionId, dshSessionId: SessionId(dsh), mode, status: 'open', summary: '',
        startedAt: '2026-12-04T01:10:00.000Z', endedAt: null,
      })
    }
    session('ls-1', 'teach', started.id, 'session-1')
    session('ls-dialogue', 'onboarding', null, 'session-dialogue')
    const card: LearningCard = {
      kind: 'choice', title: '小测', body: '', question: '熊猫主食是什么？', options: [{ text: '竹子', correct: true }, { text: '肉', correct: false }],
      accepted: [], explanation: '', chips: ['继续'], language: 'python', starter: '',
    }
    const shown = (callId: string, patch: Partial<LearningCardRecord> = {}): void => {
      store.insertCard({
        callId: brandString<CardId>(callId), actionId: started.id, sessionId: 'ls-1', dshSessionId: SessionId('session-1'),
        preset: 'nstep-learn', card, createdAt: '2026-12-04T01:20:00.000Z', ...patch,
      })
    }
    shown('call-code')
    shown('call-waiting')
    shown('call-dialogue', { actionId: null, sessionId: 'ls-dialogue', dshSessionId: SessionId('session-dialogue') })
    shown('call-unstarted', { actionId: brandString<ActionId>('action-2') })
    shown('call-other', { dshSessionId: SessionId('session-other') })
    const run: LearningCodeRun = {
      language: 'python', code: 'print("hello")', exitCode: 0, timedOut: false, stdout: 'hello\n', stderr: '', durationMs: 120,
    }
    store.storeCardAnswer(brandString<CardId>('call-code'), run.code, null, '2026-12-04T02:00:00.000Z', run)
    const exported = store.exportAll('2026-12-04T05:00:00.000Z')
    expect(exported.cards.map(item => item.callId)).toEqual(['call-code', 'call-waiting', 'call-dialogue', 'call-unstarted', 'call-other'])
    // Two more a backup may hold: a card whose step is not in the backup, and an answer that lost its time.
    const waiting = store.card(brandString<CardId>('call-waiting'))
    if (waiting === null) throw new Error('the card was not stored')
    exported.cards.push(
      { ...waiting, callId: brandString<CardId>('call-missing'), actionId: brandString<ActionId>('action-none') },
      { ...waiting, callId: brandString<CardId>('call-undated'), answer: '竹子', correct: true, answeredAt: null },
    )
    const other = await open()
    other.transaction(() => { other.restoreAll(exported) })
    // The cards of the started step hang on its rebuilt conversation record, with what the learner gave them.
    expect(other.card(brandString<CardId>('call-code'))).toMatchObject({
      sessionId: 'restored-action-1', dshSessionId: 'session-1', answer: 'print("hello")', run: { exitCode: 0 },
    })
    expect(other.card(brandString<CardId>('call-waiting'))).toMatchObject({ sessionId: 'restored-action-1', answer: null, answeredAt: null })
    // An answer whose time the backup lost is dated as the backup is.
    expect(other.card(brandString<CardId>('call-undated'))).toMatchObject({ answer: '竹子', answeredAt: '2026-12-04T05:00:00.000Z' })
    for (const skipped of ['call-dialogue', 'call-unstarted', 'call-missing', 'call-other']) {
      expect(other.card(brandString<CardId>(skipped))).toBeNull()
    }
    expect(other.answeredCards(SessionId('session-1')).map(item => item.callId)).toEqual(['call-code', 'call-undated'])
    // A backup written before cards were kept holds none, and restores without them.
    const { cards: _cards, ...earlier } = exported
    const third = await open()
    third.transaction(() => { third.restoreAll({ ...earlier } as never) })
    expect(third.exportAll('2026-12-04T05:00:00.000Z').cards).toEqual([])
  })

  it('stores what the page shows of a step and its other sizes, and changes the step to one of them', async () => {
    const store = await open()
    const small: LearningStepOffer = {
      actionType: 'learn', title: '第 1 步（小步）', summary: '只看一行', tasks: ['看一行'], description: '只看一行，然后停下。', rationale: '想先走一小步时选它。',
      successCriteria: ['能说出这一行做了什么'], estimatedMinutes: 10, relatedKnowledge: ['行'], toolTier: 'none', size: 'small', difficulty: 'gentle',
    }
    store.insertGoal(goal('goal-1'))
    const waiting = action('goal-1', 1, {
      summary: '看一张表', tasks: ['看一行', '看一列'], size: 'standard', difficulty: 'moderate', alternatives: [small],
    })
    store.insertAction(waiting)
    expect(store.action(waiting.id)).toEqual(waiting)
    const exported = store.exportAll('2026-12-04T05:00:00.000Z')
    const other = await open()
    other.restoreAll(exported)
    expect(other.action(waiting.id)).toEqual(waiting)

    store.offerWith(waiting, small)
    // The step keeps its id, its number, and its status; everything the learner does takes the other size.
    expect(store.action(waiting.id)).toEqual({
      ...waiting, title: '第 1 步（小步）', summary: '只看一行', tasks: ['看一行'], description: '只看一行，然后停下。',
      rationale: '想先走一小步时选它。', successCriteria: ['能说出这一行做了什么'], estimatedMinutes: 10, size: 'small', difficulty: 'gentle', alternatives: [],
    })
  })

  it('reads a backup written before steps carried a summary and sizes, with those fields empty', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    const earlier = store.exportAll('2026-12-04T05:00:00.000Z')
    store.insertAction(action('goal-1', 1))
    const { summary: _summary, tasks: _tasks, size: _size, difficulty: _difficulty, alternatives: _alternatives, ...held } = action('goal-1', 1)
    // A backup file reaches the store as loose values, typed as what this build writes.
    store.transaction(() => { store.restoreAll({ ...earlier, actions: [held] } as never) })
    expect(store.action(brandString<ActionId>('action-1'))).toMatchObject({ summary: '', tasks: [], size: null, difficulty: null, alternatives: [] })
  })

  it('writes a backup copy beside the database', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nstep-learning-'))
    roots.push(root)
    const path = join(root, 'learning.sqlite')
    const store = new LearningStore(await openLearningDatabase(path))
    stores.push(store)
    store.insertGoal(goal('goal-1'))
    const backup = join(root, 'learning.backup.sqlite')
    store.backupTo(backup)
    const copy = new LearningStore(await openLearningDatabase(backup))
    stores.push(copy)
    expect(copy.currentGoal()?.id).toBe('goal-1')
    expect(store.currentGoal()?.id).toBe('goal-1')
  })
})

describe('records that are missing or damaged', () => {
  const damaged = expect.objectContaining({ code: 'LEARNING_STORAGE' }) as { code: string }

  it('reads what is not stored as absent', async () => {
    const store = await open()
    store.insertGoal(goal('goal-1'))
    expect(store.action(brandString<ActionId>('no-such-action'))).toBeNull()
    expect(store.actionBySession(SessionId('no-such-session'))).toBeNull()
    expect(store.knowledge(knowledgeId('no-such-item'))).toBeNull()
    expect(store.branch(brandString<BranchId>('no-such-branch'))).toBeNull()
    expect(store.goal(goalId('no-such-goal'))).toBeNull()
    expect(store.nextSequence(goalId('goal-1'))).toBe(1)
  })

  it('refuses a record that holds a list, a proposal, or an identity in a form it cannot read', async () => {
    const db = await openLearningDatabase(':memory:')
    const store = new LearningStore(db)
    stores.push(store)
    store.insertGoal(goal('goal-1'))
    store.insertAction(action('goal-1', 1))
    const after = goal('goal-1')
    store.insertGoalEvent({
      id: 'change-1', goalId: after.id, kind: 'create', fromVersion: 0, toVersion: 1, changeReason: '', before: null, after,
      proposal: { id: 'change-1', kind: 'create', title: after.title, description: '', aiUnderstanding: '', baseline: '', expectations: '', timeConstraint: '', changeReason: '', scope: [], limits: [], createdAt: '2026-12-04T00:00:00.000Z' },
      status: 'proposed', createdAt: '2026-12-04T00:00:00.000Z', confirmedAt: null,
    })
    for (const held of ['{}', 'not json']) {
      db.prepare("UPDATE actions SET success_criteria_json = ? WHERE id = 'action-1'").run(held)
      expect(() => store.action(brandString<ActionId>('action-1'))).toThrow(damaged)
    }
    // The criteria read again first, so they are whole again before the other sizes are damaged.
    db.prepare("UPDATE actions SET success_criteria_json = '[]' WHERE id = 'action-1'").run()
    // A record written by hand may hold a list that is no list of sizes: nothing, an empty object, a size that is no size.
    for (const held of ['{}', '5', 'not json', '[null]', '[{}]', '[{"size":"huge"}]']) {
      db.prepare("UPDATE actions SET alternatives_json = ? WHERE id = 'action-1'").run(held)
      expect(() => store.action(brandString<ActionId>('action-1'))).toThrow(damaged)
    }
    for (const held of ['5', 'null', 'not json']) {
      db.prepare("UPDATE goal_events SET proposal_json = ? WHERE id = 'change-1'").run(held)
      expect(() => store.proposedGoalEvent(goalId('goal-1'))).toThrow(damaged)
    }
    // A proposal stored before it carried a scope and limits still reads, with both empty.
    for (const [held, expected] of [
      [{ kind: 'create', title: '学会编程' }, { scope: [], limits: [] }],
      [{ kind: 'create', title: '学会编程', scope: ['读写表格'] }, { scope: ['读写表格'], limits: [] }],
      [{ kind: 'create', title: '学会编程', limits: ['不做网页'] }, { scope: [], limits: ['不做网页'] }],
    ] as const) {
      db.prepare("UPDATE goal_events SET proposal_json = ? WHERE id = 'change-1'").run(JSON.stringify(held))
      expect(store.proposedGoalEvent(goalId('goal-1'))?.proposal).toMatchObject(expected)
    }
    // The list of changes carries no proposal, so it still reads.
    expect(store.goalEvents(goalId('goal-1'))).toHaveLength(1)
    for (const column of ['before_json', 'after_json']) {
      db.prepare(`UPDATE goal_events SET ${column} = 'not json' WHERE id = 'change-1'`).run()
      expect(() => store.proposedGoalEvent(goalId('goal-1'))).toThrow(damaged)
    }
    // The database itself refuses a row without the identity every record has.
    expect(() => db.prepare("UPDATE goals SET id = NULL WHERE title = '学会编程'").run()).toThrow('NOT NULL constraint failed')
  })
})
