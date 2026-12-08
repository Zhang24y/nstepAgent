/** The welcome questionnaire's answers: stored before any goal, read back into the snapshot, and fed to the prompts. */
import { describe, expect, it } from 'vitest'
import type { LearningPreferences } from '../src/types.ts'
import { startLearning } from './harness.ts'
import { signal } from './scenarios.ts'

const ANSWERS: LearningPreferences = {
  timeBudget: 'weekly_sessions',
  goalShape: 'concrete',
  stuckStyle: 'example',
  guidance: 'choice',
  feedback: 'sandwich',
}

describe('the welcome questionnaire', () => {
  it('stores the answers before a goal exists and reads them back', async () => {
    const h = await startLearning()
    try {
      expect(h.service.read()).toMatchObject({ state: 'onboarding', preferences: null })
      await h.service.savePreferences(ANSWERS, signal())
      // Still no goal: the answers live beside the goal, not inside it.
      expect(h.service.read()).toMatchObject({ state: 'onboarding', goal: null, preferences: ANSWERS })
    } finally {
      await h.close()
    }
  })

  it('replaces the answers when the learner answers again', async () => {
    const h = await startLearning()
    try {
      await h.service.savePreferences(ANSWERS, signal())
      await h.service.savePreferences({ ...ANSWERS, timeBudget: 'weekend' }, signal())
      expect(h.service.read().preferences).toMatchObject({ timeBudget: 'weekend', feedback: 'sandwich' })
    } finally {
      await h.close()
    }
  })

  it('refuses an answer its step does not offer, and keeps what was stored', async () => {
    const h = await startLearning()
    try {
      await h.service.savePreferences(ANSWERS, signal())
      // An answer the questionnaire never offered, passed the way a page would send it.
      const bad: LearningPreferences = Object.assign({}, ANSWERS, { guidance: 'freeform' })
      await expect(h.service.savePreferences(bad, signal())).rejects.toMatchObject({ code: 'learning/bad-preferences' })
      expect(h.service.read().preferences).toEqual(ANSWERS)
    } finally {
      await h.close()
    }
  })

  it('travels with a backup, and a backup taken before the questionnaire restores without answers', async () => {
    const h = await startLearning()
    try {
      await h.service.savePreferences(ANSWERS, signal())
      const backup = h.service.exportData()
      expect(backup.preferences).toEqual(ANSWERS)
      await h.service.clearData(signal())
      expect(h.service.read().preferences).toBeNull()
      await h.service.restoreData(backup, signal())
      expect(h.service.read().preferences).toEqual(ANSWERS)

      // A file written before the questionnaire: the key is absent, and restore must not store nothing.
      const { preferences: _, ...older } = backup
      await h.service.restoreData(older as typeof backup, signal())
      expect(h.service.read().preferences).toBeNull()
    } finally {
      await h.close()
    }
  })
})
