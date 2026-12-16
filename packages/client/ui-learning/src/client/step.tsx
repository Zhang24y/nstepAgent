/**
 * A step as every learning surface shows it — what it has the learner do, what counts as done, and how
 * big a bite it is — and the sizes a waiting step comes in for the learner to choose from, on the Today page
 * and at the end of a conversation.
 * Presentation only: every value arrives through props.
 */
import { Fragment, useId } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Button, IconChevronRightOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LearningAction, LearningStepDifficulty, LearningStepSize } from '@deepseek-ai/dsh-learning/types'
import type { LearningKey } from './locales.ts'
import { actionTypeLabel, CriteriaList, TypeTag, type LearningT } from './parts.tsx'
import { choicesOf, firstSentence, item, sizeRank, summaryOf, suitsOf } from './present.ts'
import css from './Step.module.css'
import shared from './shared.module.css'

const SIZE_KEY: Record<LearningStepSize, LearningKey> = {
  small: 'offer.size.small', standard: 'offer.size.standard', large: 'offer.size.large',
}

const DIFFICULTY_KEY: Record<LearningStepDifficulty, LearningKey> = {
  gentle: 'offer.difficulty.gentle', moderate: 'offer.difficulty.moderate', stretch: 'offer.difficulty.stretch',
}

/** What a step says of its difficulty and its time; the recommended size and each other size say it alike. */
type StepMetaText = Pick<LearningAction, 'difficulty' | 'estimatedMinutes'>

/** The element a step's title takes, by its level: a page's own heading, or one of its sections'. */
const LEVEL_ELEMENTS = { h1: 'h1', h3: 'h3' } as const

/** Full props of one step's facts. */
export interface StepFactsProps {
  /** The step. */
  action: LearningAction
  /** Depth of the branch the step lies in; null on the mainline. */
  depth: number | null
  /** How the step stands; only a step that was started shows it. */
  state?: string | undefined
  /** Indexes of the success criteria that passing evidence covers. */
  covered: ReadonlySet<number>
  /**
   * The level of the element the step's title takes: a page's own heading where the step is what the page is
   * about, or one of its sections'.
   */
  heading?: 'h1' | 'h3' | undefined
  /** The id the step's title takes, for a surface that names a region by it. */
  headingId?: string | undefined
  /** Whether to show the standards and their evidence; a step that waits to be chosen shows none, as each size has its own. */
  standards?: boolean | undefined
  /** The namespace translate seat. */
  t: LearningT
}

/**
 * Show one step: its kind and number, its title, the one sentence it comes down to, the few things it has the
 * learner do beside the standards, the standards that count as done with the evidence on each, and its difficulty
 * and time.
 * @param props - the step, the evidence on it, and copy.
 * @returns the step's facts.
 */
export function StepFacts({ action, depth, state, covered, heading, headingId, standards = true, t }: StepFactsProps): ReactNode {
  const criteriaId = useId()
  const summary = summaryOf(action)
  const tasks = action.tasks.map(item).filter(task => task !== '')
  const total = action.successCriteria.length
  const done = action.successCriteria.filter((_criterion, index) => covered.has(index)).length
  const progress = { '--step-progress': `${total === 0 ? 0 : Math.round((done / total) * 100)}%` } as CSSProperties
  const Title = LEVEL_ELEMENTS[heading ?? 'h1']
  return (
    <div className={css.facts}>
      <div>
        <p className={css.eyebrow}>
          <TypeTag type={action.actionType} label={actionTypeLabel(t, action.actionType)} />
          <span>{t('action.step', { n: action.sequence })}</span>
          {depth !== null && <span>{t('action.branchTag')}</span>}
          {state !== undefined && <span>{state}</span>}
        </p>
        <Title className={css.title} id={headingId}>{item(action.title)}</Title>
      </div>
      {summary !== '' && <p className={css.summary}>{summary}</p>}
      {tasks.length > 0 && (
        <ul className={css.tasks} aria-label={t('action.tasksHeading')}>
          {tasks.map((task, index) => (
            <li key={index} className={css.task}>
              <span className={css.taskDot} aria-hidden="true" />
              <span>{task}</span>
            </li>
          ))}
        </ul>
      )}
      {standards && <div className={css.criteria} role="group" aria-labelledby={criteriaId}>
        <p className={css.criteriaHead} id={criteriaId}>
          <span className={shared.label}>{t('action.criteriaHeading')}</span>
          <span className={css.count}>{t('step.covered', { done, total })}</span>
        </p>
        <CriteriaList
          criteria={action.successCriteria}
          covered={covered}
          coveredLabel={t('panel.criterionCovered')}
          pendingLabel={t('panel.criterionPending')}
        />
        {/* How far the step is along its standards: one line, told in words beside it.
            With no evidence yet it draws nothing and keeps its room. */}
        <Bar progress={progress} empty={done === 0} />
      </div>}
      <StepMeta step={action} t={t} />
    </div>
  )
}

/** How far a step is along its standards: one thin line; none drawn before the first evidence. */
function Bar({ progress, empty }: { progress: CSSProperties; empty: boolean }): ReactNode {
  return (
    <span className={css.bar} data-empty={empty ? '' : undefined} aria-hidden="true" style={progress}>
      <span />
    </span>
  )
}

/**
 * The difficulty and the time, each a few words set off by a dot; nothing when the step says neither.
 * @param props - the step, where the line sits, and copy.
 * @returns the line.
 */
function StepMeta({ step, className, t }: {
  step: StepMetaText
  className?: string | undefined
  t: LearningT
}): ReactNode {
  const parts = [
    step.difficulty === null ? null : t(DIFFICULTY_KEY[step.difficulty]),
    step.estimatedMinutes === null ? null : t('action.minutes', { n: step.estimatedMinutes }),
  ].filter((part): part is string => part !== null)
  if (parts.length === 0) return null
  return (
    <p className={className ?? css.meta}>
      {parts.map((part, index) => (
        <Fragment key={part}>
          {index > 0 && <span aria-hidden="true">·</span>}
          <span>{part}</span>
        </Fragment>
      ))}
    </p>
  )
}

/** Full props of the sizes a waiting step comes in. */
export interface StepChooserProps {
  /** The step that waits for the learner. */
  action: LearningAction
  /** Depth of the branch the step lies in; null on the mainline. The cards and the rows say it. */
  depth: number | null
  /** Whether a request is in flight. */
  busy: boolean
  /** Start the step at the size the agent recommends. */
  onStart: () => void
  /** Start the step at one of its other sizes. */
  onChoose: (size: LearningStepSize) => void
  /** The namespace translate seat. */
  t: LearningT
}

/**
 * The sizes of the next step as cards, on the Today page: smallest first, each with its title, its one
 * sentence, who it suits, and the way to start it. The recommended size is the one primary action.
 * @param props - the waiting step, the branch it lies in, the starts, and copy.
 * @returns the cards.
 */
export function StepChoices({ action, depth, busy, onStart, onChoose, t }: StepChooserProps): ReactNode {
  const headingId = useId()
  return (
    <section className={css.cards} aria-labelledby={headingId}>
      <p className={css.choicesHead}>
        {depth !== null && <span className={shared.label}>{t('action.branchTag')}</span>}
        <h2 className={css.choicesHeading} id={headingId}>{t('offer.heading')}</h2>
      </p>
      <div className={css.cardList}>
        {choicesOf(action).map(({ step, recommended }) => (
          <article key={step.size ?? 'only'} className={css.card} data-recommended={recommended ? '' : undefined}>
            <div className={css.cardHead}>
              {step.size !== null && (
                <>
                  <span className={css.size}>{t(SIZE_KEY[step.size])}</span>
                  {/* Three marks, one more filled for each larger size: the size reads before its words do. */}
                  <span className={css.bite} aria-hidden="true">
                    {[1, 2, 3].map(mark => <i key={mark} data-on={mark <= sizeRank(step) + 1 ? '' : undefined} />)}
                  </span>
                </>
              )}
              {recommended && <Tag tone="solid">{t('offer.recommended')}</Tag>}
            </div>
            <h3 className={css.cardTitle}>{item(step.title)}</h3>
            {summaryOf(step) !== '' && <p className={css.cardSummary}>{summaryOf(step)}</p>}
            <div className={css.cardFoot}>
              <StepMeta step={step} className={css.cardMeta} t={t} />
              <Button
                variant={recommended ? 'primary' : 'outline'}
                size="sm"
                className={css.cardButton}
                disabled={busy}
                onClick={recommended ? onStart : () => { onChoose(step.size) }}
              >
                {t('offer.start')}
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

/**
 * The sizes of the next step beside each other, under the page's cards: one row a size, with the one
 * sentence that says who it is for — another size by what suits it, the recommended one by the first of its
 * reasons — so that no card carries a sentence it has to cut.
 * @param props - the waiting step and copy.
 * @returns the rows.
 */
export function StepCompare({ action, t }: Pick<StepChooserProps, 'action' | 't'>): ReactNode {
  return (
    <ul className={css.compare} aria-label={t('offer.why')}>
      {choicesOf(action).map(({ step, recommended }) => {
        const reason = recommended ? firstSentence(step.rationale) : suitsOf(step.rationale)
        return (
          <li key={step.size ?? 'only'} className={css.compareRow} data-recommended={recommended ? '' : undefined}>
            <span className={css.compareName}>
              {step.size !== null && t(SIZE_KEY[step.size])}
              {/* A size that carries none of its own is named by the step it comes with. */}
              {step.size === null && recommended && t('offer.recommended')}
            </span>
            <span className={css.compareText} title={reason === '' ? undefined : reason}>{reason}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The sizes of the next step as rows, at the end of the conversation of the step before: one row a size, named by its size and by how
 * long and how hard it is, and the row itself starts its size. Sizes that share their title have the title
 * said once above them and each row says what that size has the learner do.
 * @param props - the waiting step, the starts, and copy.
 * @returns the rows.
 */
export function StepRows({ action, depth, busy, onStart, onChoose, t }: StepChooserProps): ReactNode {
  const headingId = useId()
  const choices = choicesOf(action)
  // Sizes that share their title are told apart by the one sentence of what each has the learner do.
  const sameTitle = new Set(choices.map(({ step }) => item(step.title))).size === 1
  /* v8 ignore next -- a step whose sizes share a title has that title; the fallback only satisfies the indexed access type */
  const sharedTitle = sameTitle ? item(choices[0]?.step.title ?? '') : null
  return (
    <section className={css.cards} data-rows="" aria-labelledby={headingId}>
      <p className={css.choicesHead}>
        {depth !== null && <span className={shared.label}>{t('action.branchTag')}</span>}
        <h2 className={css.choicesHeading} id={headingId}>{t('panel.next')}</h2>
      </p>
      {sharedTitle !== null && <p className={css.rowsTitle}>{sharedTitle}</p>}
      <ul className={css.rows}>
        {choices.map(({ step, recommended }, index) => (
          <li key={index}>
            <button
              type="button"
              className={css.row}
              data-recommended={recommended ? '' : undefined}
              disabled={busy}
              title={summaryOf(step)}
              onClick={recommended ? onStart : () => { onChoose(step.size) }}
            >
              {step.size !== null && <span className={css.rowSize}>{t(SIZE_KEY[step.size])}</span>}
              <span className={css.rowBody}>
                <span className={css.rowTitle} data-sentence={sameTitle && summaryOf(step) !== '' ? '' : undefined}>
                  {sameTitle && summaryOf(step) !== '' ? summaryOf(step) : item(step.title)}
                </span>
                <StepMeta step={step} className={css.rowMeta} t={t} />
              </span>
              {recommended && <Tag tone="solid">{t('offer.recommended')}</Tag>}
              <IconChevronRightOutlineRegular className={css.rowGo} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
