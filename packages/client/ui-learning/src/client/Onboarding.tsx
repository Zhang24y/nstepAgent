/**
 * The welcome questionnaire: five choices before any goal exists, each answer shaping how the
 * learner is taught rather than what they learn. One step per screen; choosing the last answer
 * submits, so the questionnaire has no submit button of its own. Everything it reads and writes
 * arrives through the injected learning face.
 */
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LearningPreferences } from '@deepseek-ai/dsh-learning/types'
import type { LearningT } from './parts.tsx'
import type { LearningInjected } from './face.ts'
import css from './Onboarding.module.css'

/** Where one answer comes from: the value stored, and the copy key naming its label. */
interface Answer {
  value: string
  label: Parameters<LearningT>[0]
  note: Parameters<LearningT>[0]
}

/** One step of the questionnaire: what it stores and the answers it offers, widest pick first. */
interface Step {
  key: keyof LearningPreferences
  /** The copy key of the sentence that says what this step decides; it is why the question is asked. */
  why: Parameters<LearningT>[0]
  answers: readonly Answer[]
}

/** The five steps, in the order the questionnaire asks them. */
const STEPS: readonly Step[] = [
  {
    key: 'timeBudget',
    why: 'intro.timeBudget',
    answers: [
      { value: 'weekly_sessions', label: 'onboard.time.weekly', note: 'onboard.time.weeklyNote' },
      { value: 'weekend', label: 'onboard.time.weekend', note: 'onboard.time.weekendNote' },
      { value: 'fragments', label: 'onboard.time.fragments', note: 'onboard.time.fragmentsNote' },
      { value: 'variable', label: 'onboard.time.variable', note: 'onboard.time.variableNote' },
      { value: 'unsure', label: 'onboard.time.unsure', note: 'onboard.time.unsureNote' },
    ],
  },
  {
    key: 'goalShape',
    why: 'intro.goalShape',
    answers: [
      { value: 'concrete', label: 'onboard.goal.concrete', note: 'onboard.goal.concreteNote' },
      { value: 'systematic', label: 'onboard.goal.systematic', note: 'onboard.goal.systematicNote' },
      { value: 'curious', label: 'onboard.goal.curious', note: 'onboard.goal.curiousNote' },
      { value: 'required', label: 'onboard.goal.required', note: 'onboard.goal.requiredNote' },
      { value: 'habit', label: 'onboard.goal.habit', note: 'onboard.goal.habitNote' },
    ],
  },
  {
    key: 'stuckStyle',
    why: 'intro.stuckStyle',
    answers: [
      { value: 'try', label: 'onboard.stuck.try', note: 'onboard.stuck.tryNote' },
      { value: 'example', label: 'onboard.stuck.example', note: 'onboard.stuck.exampleNote' },
      { value: 'ask', label: 'onboard.stuck.ask', note: 'onboard.stuck.askNote' },
      { value: 'pause', label: 'onboard.stuck.pause', note: 'onboard.stuck.pauseNote' },
      { value: 'frustrated', label: 'onboard.stuck.frustrated', note: 'onboard.stuck.frustratedNote' },
    ],
  },
  {
    key: 'guidance',
    why: 'intro.guidance',
    answers: [
      { value: 'direct', label: 'onboard.guidance.direct', note: 'onboard.guidance.directNote' },
      { value: 'choice', label: 'onboard.guidance.choice', note: 'onboard.guidance.choiceNote' },
      { value: 'map', label: 'onboard.guidance.map', note: 'onboard.guidance.mapNote' },
      { value: 'explore', label: 'onboard.guidance.explore', note: 'onboard.guidance.exploreNote' },
      { value: 'ask', label: 'onboard.guidance.ask', note: 'onboard.guidance.askNote' },
    ],
  },
  {
    key: 'feedback',
    why: 'intro.feedback',
    answers: [
      { value: 'blunt', label: 'onboard.feedback.blunt', note: 'onboard.feedback.bluntNote' },
      { value: 'sandwich', label: 'onboard.feedback.sandwich', note: 'onboard.feedback.sandwichNote' },
      { value: 'sample', label: 'onboard.feedback.sample', note: 'onboard.feedback.sampleNote' },
      { value: 'explain', label: 'onboard.feedback.explain', note: 'onboard.feedback.explainNote' },
      { value: 'action', label: 'onboard.feedback.action', note: 'onboard.feedback.actionNote' },
    ],
  },
]

/** One partial set of answers, as the questionnaire collects them step by step. */
type Draft = Partial<LearningPreferences>

/** Props of the questionnaire: copy and the injected learning face. */
export type OnboardingProps = PropsLocale<'learning'> & { face: Pick<LearningInjected, 'savePreferences' | 'say'> }

/**
 * Render the welcome questionnaire.
 * @param props - copy and the injected learning face.
 * @returns the questionnaire at its current step.
 */
export function Onboarding({ t, face }: OnboardingProps): ReactNode {
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState<Draft>({})
  const [saving, setSaving] = useState(false)
  const headingId = useId()
  const current = STEPS[step] as Step

  /** Store every answer; picking the last one submits, so no separate submit step exists. */
  const submit = async (answers: Draft): Promise<void> => {
    setSaving(true)
    const stored = await face.savePreferences(answers as LearningPreferences)
    // A failed save leaves the questionnaire on its last step, every card usable again.
    if (!stored) setSaving(false)
  }

  const choose = (value: string): void => {
    const next: Draft = { ...draft, [current.key]: value }
    setDraft(next)
    if (step === STEPS.length - 1) void submit(next)
    else setStep(step + 1)
  }

  // The back control is disabled on the first step, so this only runs where a step exists below.
  const back = (): void => { setStep(step - 1) }

  return (
    <div className={css.page}>
      <div className={css.stage}>
        <div className={css.head}>
          <div className={css.eyebrow} id={headingId}>{t('onboard.step', { step: step + 1, total: STEPS.length })}</div>
          <p className={css.why}>{t(current.why)}</p>
        </div>

        <div className={css.cards} role="group" aria-labelledby={headingId}>
          {current.answers.map((answer, index) => (
            <button
              key={answer.value}
              type="button"
              className={css.card}
              data-first={index === 0 ? '' : undefined}
              disabled={saving}
              aria-pressed={draft[current.key] === answer.value}
              onClick={() => { choose(answer.value) }}
            >
              <span className={css.label}>{t(answer.label)}</span>
              <span className={css.note}>{t(answer.note)}</span>
              <span className={css.tick} aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4"><path d="M20 6L9 17l-5-5" /></svg>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className={css.actions}>
        <Button variant="ghost" size="sm" disabled={step === 0 || saving} onClick={back}>{t('onboard.back')}</Button>
        <Button variant="ghost" size="sm" disabled={saving} onClick={() => { void face.say(t('onboard.skipText')) }}>
          {t('onboard.skip')}
        </Button>
      </div>
    </div>
  )
}
