/**
 * The records the learner takes away and brings back, the stream the pages follow, the model route in
 * use, where an installation keeps its records when nothing says where, and a conversation that
 * cannot be opened.
 */
import { existsSync, realpathSync } from 'node:fs'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import { DSH_HOME_ENV } from '@deepseek-ai/dsh-home-paths'
import { describe, expect, it, vi } from 'vitest'
import { resolveConfig } from '../src/config.ts'
import type { LearningExport, LearningFrame } from '../src/types.ts'
import type { Harness } from './harness.ts'
import { MODEL, PRESET_GOAL, PROVIDER, callsTool, says, startLearning, wire } from './harness.ts'
import { decideRequests, finishStep, settleDecision, signal, step, toFirstStep } from './scenarios.ts'

/** One follower's position in the stream of learning states. */
type Reader = AsyncIterator<LearningFrame, undefined>

/** Start following the learning state and read its baseline snapshot. */
async function follower(h: Harness, signal = new AbortController().signal): Promise<Reader> {
  const reader: Reader = h.service.follow(signal)[Symbol.asyncIterator]()
  await expect(reader.next()).resolves.toMatchObject({ done: false, value: { type: 'baseline' } })
  return reader
}

/** Copies of the database taken before its records were replaced or erased. */
async function copies(h: Harness): Promise<string[]> {
  return (await readdir(h.root)).filter(name => name.startsWith('learning.sqlite.')).sort()
}

describe('records, stream, and model route', () => {
  it('restores a backup, refuses what is not one, and clears every record', async () => {
    const h = await startLearning()
    try {
      const action = await toFirstStep(h)
      const backup: LearningExport = h.service.exportData()
      expect(backup).toMatchObject({ format: 'nstep-learning-backup', version: 1 })
      // Conversation transcripts are not learning records and are not in a backup.
      expect(backup).not.toHaveProperty('sessions')
      for (const damaged of [{ format: 'other' }, { version: 2 }, { goals: 'none' }]) {
        await expect(h.service.restoreData({ ...backup, ...damaged } as never, signal())).rejects.toMatchObject({ code: 'learning/bad-backup' })
      }
      expect(await copies(h)).toEqual([])
      // The database as it was is copied beside itself first.
      await h.service.restoreData(backup, signal())
      expect(await copies(h)).toEqual([expect.stringMatching(/^learning\.sqlite\.before-restore-\d+$/u)])
      expect(h.service.read()).toMatchObject({ state: 'action_in_progress', currentAction: { id: action.id }, decision: { phase: 'idle' } })
      await h.service.clearData(signal())
      expect(await copies(h)).toHaveLength(2)
      expect(h.service.read()).toMatchObject({ state: 'onboarding', goal: null, goalDialogue: null, decision: { phase: 'idle' } })
      expect(h.service.exportData()).toMatchObject({
        profile: null, goals: [], goalEvents: [], actions: [], knowledge: [], evidence: [], branches: [], gapFlags: [],
      })
    } finally {
      await h.close()
    }
  })

  it('asks for the next step after restoring a backup that holds none', async () => {
    const source = await startLearning()
    let backup: LearningExport
    try {
      const action = await toFirstStep(source)
      // The step finished and the decision that followed submitted nothing, so nothing waits in the backup.
      await finishStep(source, action.sessionId!)
      expect(source.service.read()).toMatchObject({ state: 'blocked', recommendedAction: null })
      backup = source.service.exportData()
      expect(backup.actions[0]?.status).toBe('completed')
    } finally {
      await source.close()
    }
    const h = await startLearning()
    try {
      h.model.replies.decide.push(() => callsTool('submit_next_step', wire(step('practice', '练一道题'))))
      await h.service.restoreData(backup, signal())
      await settleDecision(h)
      expect(h.service.read()).toMatchObject({ state: 'waiting_for_action', recommendedAction: { title: '练一道题' } })
      expect(JSON.stringify(decideRequests(h).at(-1)?.messages)).toContain('恢复了备份')
    } finally {
      await h.close()
    }
  })

  it('refuses to work once it has shut down', async () => {
    const h = await startLearning()
    await h.close()
    expect(() => h.service.read()).toThrow(expect.objectContaining({ code: 'LEARNING_UNAVAILABLE' }))
    expect(() => h.service.exportData()).toThrow(expect.objectContaining({ code: 'LEARNING_UNAVAILABLE' }))
    await expect(h.service.sayToGoal('再学一次。', signal())).rejects.toMatchObject({ code: 'LEARNING_UNAVAILABLE' })
  })

  it('streams every change to a follower until it stops following', async () => {
    const h = await startLearning()
    try {
      // A change wakes a follower that is waiting for one.
      const following = new AbortController()
      const stream = await follower(h, following.signal)
      const waiting = stream.next()
      h.model.replies.goal.push(() => says('你想学到什么程度？'))
      await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
      await expect(waiting).resolves.toMatchObject({ done: false, value: { type: 'changed', state: { state: 'exploring_goal' } } })
      // Stopping while waiting ends the iteration with the reason given.
      const stillWaiting = stream.next()
      following.abort(new Error('页面关了'))
      await expect(stillWaiting).rejects.toThrow('页面关了')
      // Changes that arrive while nothing reads are kept, in arrival order.
      const later = new AbortController()
      const queued = await follower(h, later.signal)
      await h.service.restoreData(h.service.exportData(), signal())
      await h.service.sayToGoal('我想学会用 Python 自动处理每天的记录。', signal())
      const first = await queued.next()
      const second = await queued.next()
      if (first.value?.type !== 'changed' || second.value?.type !== 'changed') throw new Error('the frames are not changes')
      expect(second.value.state.revision).toBeGreaterThan(first.value.state.revision)
      // A reason that is not an Error still ends the iteration with one.
      later.abort('关了')
      await expect(queued.next()).rejects.toThrow('关了')
    } finally {
      await h.close()
    }
  })

  it('ends a follower’s stream when the service shuts down, whether it is reading or waiting', async () => {
    const h = await startLearning()
    try {
      const idle = await follower(h)
      const waiting = await follower(h)
      const pending = waiting.next()
      await h.close()
      await expect(pending).resolves.toMatchObject({ done: true })
      await expect(idle.next()).resolves.toMatchObject({ done: true })
    } finally {
      await h.close()
    }
  })

  it('lets the learner choose a model its route offers', async () => {
    const h = await startLearning({ catalog: [MODEL, 'learn-model-2'] })
    try {
      await expect(h.service.selectModel({ provider: ' ', model: MODEL }, signal())).rejects.toMatchObject({ code: 'learning/invalid-model' })
      await expect(h.service.selectModel({ provider: PROVIDER, model: '' }, signal())).rejects.toMatchObject({ code: 'learning/invalid-model' })
      await expect(h.service.selectModel({ provider: PROVIDER, model: 'no-such-model' }, signal())).rejects.toMatchObject({ code: 'learning/unknown-model' })
      // The choice, without the spaces around it, goes to the service that saves it for every later conversation.
      const save = vi.spyOn(h.ctx.agentDefaultModel, 'saveSelection')
      const stream = await follower(h)
      await h.service.selectModel({ provider: ` ${PROVIDER} `, model: ' learn-model-2 ' }, signal())
      expect(save).toHaveBeenCalledWith({ provider: PROVIDER, model: 'learn-model-2' })
      // The route is asked about the new choice at once, and the pages hear the answer.
      await expect(stream.next()).resolves.toMatchObject({ done: false, value: { type: 'changed', state: { modelConfigured: true } } })
    } finally {
      await h.close()
    }
  })

  it('asks the route again when a key is stored or a route is edited, and now and then on its own', async () => {
    const h = await startLearning()
    try {
      await toFirstStep(h)
      const asked = vi.spyOn(h.model, 'listModels')
      const before = asked.mock.calls.length
      // The route stops offering the model; nothing has told the product yet.
      h.model.catalog = []
      await h.service.pauseGoal(signal())
      expect(asked.mock.calls.length).toBe(before)
      expect(h.service.read().modelConfigured).toBe(true)
      // An edited route is asked right away, and the page hears that the model cannot be called.
      h.ctx.emit('llm/adapters-updated')
      await h.until(() => !h.service.read().modelConfigured)
      // So is a key typed on the Models page, once the route offers the model again.
      h.model.catalog = [MODEL]
      h.ctx.emit('credentials/reference-updated', brandString<CredentialRef>('pi-ai:learn:key'))
      await h.until(() => h.service.read().modelConfigured)
      // An event that changes nothing asks again and publishes nothing.
      const answered = asked.mock.calls.length
      const revision = h.service.read().revision
      h.ctx.emit('llm/adapters-updated')
      await h.until(() => asked.mock.calls.length === answered + 1)
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      expect(h.service.read().revision).toBe(revision)
      // A route whose models cannot be read is taken to offer none.
      h.model.holdCatalog = Promise.reject(new Error('模型的目录读不到'))
      h.ctx.emit('llm/adapters-updated')
      await h.until(() => !h.service.read().modelConfigured)
      h.model.holdCatalog = null
      // Without an event, the route is asked again only once its last answer is a few seconds old.
      h.model.catalog = [MODEL]
      await h.service.resumeGoal(signal())
      expect(h.service.read().modelConfigured).toBe(false)
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
      try {
        await h.service.pauseGoal(signal())
      } finally {
        clock.mockRestore()
      }
      await h.until(() => h.service.read().modelConfigured)
    } finally {
      await h.close()
    }
  })

  it('publishes nothing for an answer about the model route that arrives after shutdown', async () => {
    const gate = Promise.withResolvers<undefined>()
    const h = await startLearning({ holdCatalog: gate.promise })
    // Until the route has answered, the model in use counts as callable.
    expect(h.service.read().modelConfigured).toBe(true)
    await h.close()
    // The answer lands on a closed store; a publish for it would reject with nothing to catch it.
    gate.resolve(undefined)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(existsSync(join(h.root, 'learning.sqlite'))).toBe(false)
  })

  it('keeps its records under the Harness home when nothing says where', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-learning-home-'))
    const home = realpathSync(root)
    // The Harness home is this test's own directory and nothing else: the service would keep its records under it.
    vi.stubEnv(DSH_HOME_ENV, home)
    let h: Harness | undefined
    try {
      h = await startLearning({ root, bare: true })
      expect(existsSync(join(root, 'data', 'learning', 'learning.sqlite'))).toBe(true)
      expect(existsSync(join(root, 'data', 'learning', 'workspace'))).toBe(true)
      // What nothing says is filled in: the records under the Harness home, and every limit at its default.
      expect(resolveConfig({})).toEqual({
        databasePath: join(home, 'data', 'learning', 'learning.sqlite'), workspaceDirectory: join(home, 'data', 'learning', 'workspace'),
        reviewIntervalDays: 7, maxDecisionRetries: 2, decisionTimeoutMs: 180_000, codeTimeoutSeconds: 30,
        codeMaxTimeoutSeconds: 120, codeMaxOutputChars: 8000,
      })
      expect(resolveConfig({ databasePath: 'elsewhere.sqlite', reviewIntervalDays: 3 })).toMatchObject({
        databasePath: 'elsewhere.sqlite', reviewIntervalDays: 3, maxDecisionRetries: 2, workspaceDirectory: join(home, 'data', 'learning', 'workspace'),
      })
    } finally {
      await h?.close()
      vi.unstubAllEnvs()
    }
  })

  it('leaves nothing behind when a conversation cannot be opened', async () => {
    const h = await startLearning()
    try {
      h.presets.broken.add(PRESET_GOAL)
      await expect(h.service.sayToGoal('我想学会用 Python。', signal())).rejects.toThrow('the preset "nstep-goal" failed to load')
      expect(h.service.read().goalDialogue).toBeNull()
      expect(h.ctx.sessions.list()).toHaveLength(0)
      expect(h.service.exportData().goals).toEqual([])
      // The next attempt opens the dialogue as if nothing had happened.
      h.model.replies.goal.push(() => says('你想学到什么程度？'))
      await expect(h.service.sayToGoal('我想学会用 Python。', signal())).resolves.toBeTruthy()
      expect(h.service.read()).toMatchObject({ state: 'exploring_goal' })
    } finally {
      await h.close()
    }
  })
})
