/**
 * The cards where the learner decides something an agent proposed: the understanding of the goal,
 * a prerequisite gap, a suggested pause, and leaving a branch. Presentation only; each card owns
 * nothing but its own open-or-closed state.
 */
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LearningGapFlag, LearningGoalProposal } from '@deepseek-ai/dsh-learning/types'
import { Prose, type LearningT } from './parts.tsx'
import { item, line, points } from './present.ts'
import css from './shared.module.css'

/** `page` is the Today card; `panel` fits the status column. */
export type CardSize = 'page' | 'panel'

const SIZE: Record<CardSize, string | undefined> = { page: undefined, panel: 'compact' }

/**
 * The goal understanding or change that waits for the learner: the goal in one line, what the agent
 * understood, the few facts it goes by, and what the goal covers and leaves out.
 * @param props.proposal - what the agent submitted.
 * @param props.size - which surface the card sits in.
 * @param props.busy - a request is in flight.
 * @param props.onConfirm - accept it.
 * @param props.onDecline - reject it, with the learner's note.
 * @param props.t - the namespace translate seat.
 * @returns the proposal as a card.
 */
export function GoalProposalCard({ proposal, size, busy, onConfirm, onDecline, t }: {
  proposal: LearningGoalProposal
  size: CardSize
  busy: boolean
  onConfirm: () => void
  onDecline: (note: string) => void
  t: LearningT
}): ReactNode {
  const headingId = useId()
  const [declining, setDeclining] = useState(false)
  const [note, setNote] = useState('')
  const revise = proposal.kind === 'revise'
  const scope = proposal.scope.map(item).filter(point => point !== '')
  const limits = proposal.limits.map(item).filter(point => point !== '')
  // A proposal written before it listed its scope says what it covers in its description.
  const covers = scope.length > 0 || limits.length > 0
    ? [
      ...(scope.length === 0 ? [] : [{ label: t('proposal.scopeLabel'), points: scope }]),
      ...(limits.length === 0 ? [] : [{ label: t('proposal.limitsLabel'), points: limits }]),
    ]
    : [{ label: t('proposal.scopeFallback'), points: points(proposal.description) }]
  return (
    <section className={css.card} data-size={SIZE[size]} aria-labelledby={headingId}>
      <div className={css.stack}>
        <div className={css.stackSm}>
          <h1 className={css.title} id={headingId}>{t(revise ? 'proposal.reviseHeading' : 'proposal.createHeading')}</h1>
          <p className={css.proposalTitle}>{item(proposal.title)}</p>
          {proposal.aiUnderstanding.trim() !== '' && (
            <Prose text={proposal.aiUnderstanding} className={css.proposalUnderstanding} t={t} />
          )}
        </div>
        {(proposal.baseline.trim() !== '' || proposal.expectations.trim() !== '' || proposal.timeConstraint.trim() !== '') && (
          <dl className={css.factsGrid}>
            {proposal.baseline.trim() !== '' && (
              <div className={css.factGroup}>
                <dt>{t('proposal.baselineLabel')}</dt>
                <dd><Prose text={proposal.baseline} className={css.factText} t={t} /></dd>
              </div>
            )}
            {proposal.timeConstraint.trim() !== '' && (
              <div className={css.factGroup}>
                <dt>{t('proposal.timeLabel')}</dt>
                <dd><Prose text={proposal.timeConstraint} className={css.factText} t={t} /></dd>
              </div>
            )}
            {proposal.expectations.trim() !== '' && (
              <div className={`${css.factGroup} ${css.factWide}`}>
                <dt>{t('proposal.expectationsLabel')}</dt>
                <dd><Prose text={proposal.expectations} className={css.factText} t={t} /></dd>
              </div>
            )}
          </dl>
        )}
        <dl className={css.factsGrid}>
          {covers.map(group => (
            <div key={group.label} className={css.factGroup}>
              <dt>{group.label}</dt>
              <dd>
                <ul className={css.points}>
                  {group.points.map((point, index) => (
                    <li key={index} className={css.point}>
                      <span className={css.pointDot} aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
        {revise && proposal.changeReason.trim() !== '' && (
          <div className={css.factGroup}>
            <p className={css.label}>{t('proposal.reasonLabel')}</p>
            <Prose text={proposal.changeReason} className={css.factText} t={t} />
          </div>
        )}
        <div className={css.actions}>
          <Button variant="primary" disabled={busy} onClick={onConfirm}>
            {t(revise ? 'proposal.confirmRevise' : 'proposal.confirmCreate')}
          </Button>
          <Button variant="outline" disabled={busy} aria-expanded={declining} onClick={() => { setDeclining(open => !open) }}>
            {t('proposal.decline')}
          </Button>
        </div>
        {declining && (
          <div className={css.stackSm}>
            <textarea
              className={`${css.field} ${css.fieldSm}`}
              aria-label={t('proposal.declinePlaceholder')}
              value={note}
              placeholder={t('proposal.declinePlaceholder')}
              onChange={(event) => { setNote(event.target.value) }}
            />
            <div className={css.actions}>
              <Button variant="primary" size="sm" disabled={busy} onClick={() => { onDecline(note) }}>
                {t('proposal.declineSend')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * The frame of a decision the learner answers with one of two buttons: one heading, the lines that
 * explain the decision, and the buttons.
 * @param props.size - which surface the card sits in.
 * @param props.title - the decision's name.
 * @param props.actions - the buttons that answer it.
 * @param props.children - the lines that explain it.
 * @returns the card.
 */
function DecisionCard({ size, title, actions, children }: {
  size: CardSize
  title: string
  actions: ReactNode
  children: ReactNode
}): ReactNode {
  const headingId = useId()
  return (
    <section className={css.card} data-size={SIZE[size]} aria-labelledby={headingId}>
      <div className={css.stack}>
        <div className={css.stackSm}>
          <h2 className={css.title} id={headingId}>{title}</h2>
          {children}
        </div>
        <div className={css.actions}>{actions}</div>
      </div>
    </section>
  )
}

/**
 * A prerequisite gap the tutoring agent reported.
 * @param props.flag - the report.
 * @param props.size - which surface the card sits in.
 * @param props.busy - a request is in flight.
 * @param props.onAccept - fill the gap first; the next-step decision decides how.
 * @param props.onDismiss - go on without it.
 * @param props.t - the namespace translate seat.
 * @returns the gap as a card.
 */
export function GapCard({ flag, size, busy, onAccept, onDismiss, t }: {
  flag: LearningGapFlag
  size: CardSize
  busy: boolean
  onAccept: () => void
  onDismiss: () => void
  t: LearningT
}): ReactNode {
  return (
    <DecisionCard
      size={size}
      title={t('gap.heading')}
      actions={<>
        <Button variant="primary" disabled={busy} onClick={onAccept}>{t('gap.accept')}</Button>
        <Button variant="outline" disabled={busy} onClick={onDismiss}>{t('gap.dismiss')}</Button>
      </>}
    >
      <dl className={css.factsGrid}>
        <div className={css.factGroup}>
          <dt>{t('gap.gapLabel')}</dt>
          <dd><Prose text={line(flag.gap)} className={css.factText} t={t} /></dd>
        </div>
        <div className={css.factGroup}>
          <dt>{t('gap.whyLabel')}</dt>
          <dd><Prose text={flag.whyItBlocks} className={css.factText} t={t} /></dd>
        </div>
        <div className={css.factGroup}>
          <dt>{t('gap.neededLabel')}</dt>
          <dd><Prose text={flag.minimumNeeded} className={css.factText} t={t} /></dd>
        </div>
      </dl>
    </DecisionCard>
  )
}

/**
 * The next-step decision's suggestion to pause the goal.
 * @param props.reason - why it suggests pausing.
 * @param props.size - which surface the card sits in.
 * @param props.busy - a request is in flight.
 * @param props.onPause - accept the pause.
 * @param props.onContinue - keep going.
 * @param props.t - the namespace translate seat.
 * @returns the suggestion as a card.
 */
export function PauseProposalCard({ reason, size, busy, onPause, onContinue, t }: {
  reason: string
  size: CardSize
  busy: boolean
  onPause: () => void
  onContinue: () => void
  t: LearningT
}): ReactNode {
  return (
    <DecisionCard
      size={size}
      title={t('pauseProposal.heading')}
      actions={<>
        <Button variant="primary" disabled={busy} onClick={onPause}>{t('pauseProposal.confirm')}</Button>
        <Button variant="outline" disabled={busy} onClick={onContinue}>{t('pauseProposal.decline')}</Button>
      </>}
    >
      {reason.trim() !== '' && <Prose text={reason} className={css.body} t={t} />}
    </DecisionCard>
  )
}

/**
 * Leave the innermost branch; the step it paused comes back as the next step.
 * @param props.busy - a request is in flight.
 * @param props.onConfirm - leave the branch.
 * @param props.t - the namespace translate seat.
 * @returns the control and the confirmation it opens.
 */
export function ReturnMainlineButton({ busy, onConfirm, t }: {
  busy: boolean
  onConfirm: () => void
  t: LearningT
}): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => { setOpen(true) }}>
        {t('panel.returnMainline')}
      </Button>
      <Modal
        open={open}
        title={t('panel.returnConfirmTitle')}
        tone="warning"
        closeLabel={t('dialog.close')}
        onClose={() => { setOpen(false) }}
        footer={(
          <>
            <Button variant="outline" onClick={() => { setOpen(false) }}>{t('dialog.cancel')}</Button>
            <Button variant="primary" disabled={busy} onClick={() => { setOpen(false); onConfirm() }}>
              {t('panel.returnConfirm')}
            </Button>
          </>
        )}
      >
        <p className={css.body}>{t('panel.returnConfirmBody')}</p>
      </Modal>
    </>
  )
}
