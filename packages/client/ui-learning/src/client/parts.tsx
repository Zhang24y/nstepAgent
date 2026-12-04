/**
 * Pieces every learning surface shares: labels of the stored enumerations, success criteria, the
 * learning path, knowledge, a failed request, and the loading skeleton. Presentation only: every
 * value arrives through props, and nothing here subscribes.
 */
import type { CSSProperties, ReactNode } from 'react'
import { Button, IconCheckOutlineRegular, IconCloseOutlineRegular, StateDot, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  LearningActionStatus, LearningActionType, LearningEvidence, LearningKnowledgeItem, LearningMastery, LearningPathItem,
} from '@deepseek-ai/dsh-learning/types'
import type { LearningKey } from './locales.ts'
import css from './shared.module.css'

/** The translate seat of the `learning` namespace. */
export type LearningT = Translate<LearningKey>

/** Tag palette of each action kind: work that produces something reads as information, the rest as plain facts. */
const TYPE_TONE: Record<LearningActionType, TagTone> = {
  // Every kind reads in the neutral tone: it is the only tag tone whose text reaches 4.5:1.
  learn: 'neutral', practice: 'neutral', read: 'neutral', build: 'neutral', review: 'neutral', explore: 'neutral', clarify: 'neutral',
}

const TYPE_KEY: Record<LearningActionType, LearningKey> = {
  learn: 'type.learn', practice: 'type.practice', read: 'type.read', build: 'type.build', review: 'type.review',
  explore: 'type.explore', clarify: 'type.clarify',
}

const STATUS_KEY: Record<LearningActionStatus, LearningKey> = {
  in_progress: 'status.in_progress', awaiting_verification: 'status.awaiting_verification', completed: 'status.completed',
  paused: 'status.paused', replaced: 'status.replaced', recommended: 'status.recommended',
}

const MASTERY_KEY: Record<LearningMastery, LearningKey> = {
  unknown: 'mastery.unknown', introduced: 'mastery.introduced', developing: 'mastery.developing',
  demonstrated: 'mastery.demonstrated', needs_review: 'mastery.needs_review',
}

/** How one row of the learning path reads. */
export type PathState = 'done' | 'current' | 'verifying' | 'next' | 'paused' | 'skipped'

const PATH_STATE_KEY: Record<PathState, LearningKey> = {
  done: 'path.done', current: 'path.current', verifying: 'path.verifying', next: 'path.next', paused: 'path.paused',
  skipped: 'path.skipped',
}

/**
 * Name an action kind.
 * @param t - the namespace translate seat.
 * @param type - the stored kind.
 * @returns the localized label.
 */
export function actionTypeLabel(t: LearningT, type: LearningActionType): string {
  return t(TYPE_KEY[type])
}

/**
 * Name an action status.
 * @param t - the namespace translate seat.
 * @param status - the stored status.
 * @returns the localized label.
 */
export function actionStatusLabel(t: LearningT, status: LearningActionStatus): string {
  return t(STATUS_KEY[status])
}

/**
 * Name a mastery level.
 * @param t - the namespace translate seat.
 * @param mastery - the stored level.
 * @returns the localized label.
 */
export function masteryLabel(t: LearningT, mastery: LearningMastery): string {
  return t(MASTERY_KEY[mastery])
}

/**
 * Map a path row's status to how it reads.
 * @param item - one row of the path.
 * @returns the row's reading state.
 */
export function pathStateOf(item: LearningPathItem): PathState {
  switch (item.status) {
    case 'completed': return 'done'
    case 'in_progress': return 'current'
    case 'awaiting_verification': return 'verifying'
    case 'recommended': return 'next'
    case 'paused': return 'paused'
    case 'replaced': return 'skipped'
  }
}

/**
 * List the criteria that passing evidence already covers.
 * @param evidence - the evidence of one action.
 * @returns indexes into that action's success criteria.
 */
export function coveredIndexes(evidence: readonly LearningEvidence[]): ReadonlySet<number> {
  const covered = new Set<number>()
  for (const record of evidence) {
    if (record.outcome !== 'pass') continue
    for (const index of record.criterionIndexes) covered.add(index)
  }
  return covered
}

/**
 * What a surface says about the stream before its content: the request that failed last, what to
 * show while the first snapshot is on its way, or the reason the state is unreachable with a retry.
 * Nothing while the stream is live.
 * @param props.notice - the request that failed last, or null.
 * @param props.connection - whether the surface follows the backend.
 * @param props.dismissNotice - clear the failure.
 * @param props.reconnect - open a new generation of the stream.
 * @param props.connecting - what to show while the first snapshot is on its way.
 * @param props.t - the namespace translate seat.
 * @returns the status lines.
 */
export function StreamStatus({ notice, connection, dismissNotice, reconnect, connecting, t }: {
  notice: { readonly message: string } | null
  connection: 'connecting' | 'live' | 'offline'
  dismissNotice: () => void
  reconnect: () => void
  connecting: ReactNode
  t: LearningT
}): ReactNode {
  return (
    <>
      {notice !== null && (
        <Notice
          message={t('notice.failed')}
          detail={t('notice.detail', { message: notice.message })}
          onDismiss={dismissNotice}
          dismissLabel={t('dialog.close')}
        />
      )}
      {connection === 'connecting' && connecting}
      {connection === 'offline' && (
        <UnavailableCard
          title={t('status.offline')}
          body={t('status.offlineBody')}
          retryLabel={t('status.retry')}
          onRetry={reconnect}
        />
      )}
    </>
  )
}

/**
 * Name an action kind.
 * @param props.type - the stored kind.
 * @param props.label - its localized name.
 * @returns the tag.
 */
export function TypeTag({ type, label }: { type: LearningActionType; label: string }): ReactNode {
  return <Tag tone={TYPE_TONE[type]}>{label}</Tag>
}

/**
 * Show a failed request.
 * @param props.message - what went wrong, in the learner's words.
 * @param props.detail - the backend's own words, when it sent any.
 * @param props.onDismiss - clear the request's failure.
 * @param props.dismissLabel - accessible name of the clear control.
 * @returns the notice.
 */
export function Notice({ message, detail, onDismiss, dismissLabel }: {
  message: string
  detail?: string
  onDismiss: () => void
  dismissLabel: string
}): ReactNode {
  return (
    <div className={css.notice} role="alert">
      <p className={css.noticeText}>
        {message}
        {detail !== undefined && <span className={css.noticeDetail}>{detail}</span>}
      </p>
      <button type="button" className={css.noticeClose} aria-label={dismissLabel} onClick={onDismiss}>
        <IconCloseOutlineRegular />
      </button>
    </div>
  )
}

/** @param props.text - the sentence that names the work in progress. @returns that sentence with a spinner. */
export function Working({ text }: { text: string }): ReactNode {
  return (
    <p className={css.working} role="status">
      <StateDot state="ongoing" />
      <span>{text}</span>
    </p>
  )
}

/**
 * A state the learner cannot work in from here, with the ways out.
 * @param props.title - what is wrong.
 * @param props.body - why, and what to do.
 * @param props.retryLabel - name of the retry control.
 * @param props.onRetry - run the failed request again.
 * @param props.settingsLabel - name of the control that opens model settings.
 * @param props.onSettings - open model settings.
 * @returns the card.
 */
export function UnavailableCard({ title, body, retryLabel, settingsLabel, onRetry, onSettings }: {
  title: string
  body: string
  retryLabel: string
  settingsLabel?: string
  onRetry: () => void
  onSettings?: () => void
}): ReactNode {
  return (
    <section className={css.card}>
      <div className={css.stack}>
        <div className={css.stackSm}>
          <h1 className={css.title}>{title}</h1>
          <p className={css.body}>{body}</p>
        </div>
        <div className={css.actions}>
          <Button variant="primary" onClick={onRetry}>{retryLabel}</Button>
          {settingsLabel !== undefined && onSettings !== undefined && (
            <Button variant="outline" onClick={onSettings}>{settingsLabel}</Button>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * Success criteria with the evidence that covers each.
 * @param props.criteria - the action's verifiable conditions.
 * @param props.covered - indexes with passing evidence.
 * @param props.coveredLabel - accessible name of a covered criterion.
 * @param props.pendingLabel - accessible name of a criterion without evidence.
 * @returns the criteria as a list.
 */
export function CriteriaList({ criteria, covered, coveredLabel, pendingLabel }: {
  criteria: readonly string[]
  covered: ReadonlySet<number>
  coveredLabel: string
  pendingLabel: string
}): ReactNode {
  return (
    <ul className={css.list}>
      {criteria.map((criterion, index) => {
        const done = covered.has(index)
        return (
          <li key={index} className={css.criterion} data-pending={done ? undefined : ''}>
            <span className={css.mark} aria-hidden="true">{done ? <IconCheckOutlineRegular /> : null}</span>
            <span>
              <span className={css.srOnly}>{done ? coveredLabel : pendingLabel}</span>
              {criterion}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The learning path, earliest rows first, indented by branch depth.
 * @param props.items - every step of the goal in proposal order.
 * @param props.limit - show only the last rows when the path is longer.
 * @param props.emptyLabel - what to say when no step exists.
 * @param props.t - the namespace translate seat.
 * @returns the path as a list.
 */
export function PathList({ items, limit, emptyLabel, t }: {
  items: readonly LearningPathItem[]
  limit?: number
  emptyLabel: string
  t: LearningT
}): ReactNode {
  if (items.length === 0) return <p className={css.muted}>{emptyLabel}</p>
  const hidden = limit !== undefined && items.length > limit ? items.length - limit : 0
  const shown = hidden > 0 ? items.slice(hidden) : items
  return (
    <>
      {hidden > 0 && <p className={css.muted}>{t('path.more', { n: hidden })}</p>}
      <ol className={css.path}>
        {shown.map((item) => {
          const state = pathStateOf(item)
          return (
            <li
              key={item.actionId}
              className={css.pathItem}
              data-state={state}
              style={{ '--path-depth': item.depth } as CSSProperties}
            >
              <span className={css.pathDot} aria-hidden="true" />
              <span className={css.pathTitle}>{item.title}</span>
              <span className={css.pathState}>{t(PATH_STATE_KEY[state])}</span>
            </li>
          )
        })}
      </ol>
    </>
  )
}

/**
 * Knowledge items and how well each is mastered.
 * @param props.items - the goal's knowledge.
 * @param props.emptyLabel - what to say when nothing is recorded.
 * @param props.describe - show each item's description under its name.
 * @param props.t - the namespace translate seat.
 * @returns the knowledge as a list.
 */
export function KnowledgeList({ items, emptyLabel, describe = false, t }: {
  items: readonly LearningKnowledgeItem[]
  emptyLabel: string
  describe?: boolean
  t: LearningT
}): ReactNode {
  if (items.length === 0) return <p className={css.muted}>{emptyLabel}</p>
  return (
    <ul className={css.list}>
      {items.map(item => (
        <li key={item.id} className={css.fact}>
          <span className={css.factName}>
            {item.concept}
            {describe && item.description.trim() !== '' && <span className={css.factNote}>{item.description}</span>}
          </span>
          <span
            className={css.factValue}
            data-tone={item.mastery === 'demonstrated' ? 'done' : item.mastery === 'needs_review' ? 'review' : undefined}
          >
            {item.mastery === 'demonstrated' && <StateDot state="done" />}
            {item.mastery === 'needs_review' && <StateDot state="warning" />}
            {masteryLabel(t, item.mastery)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/**
 * Format a stored timestamp for the reader.
 * @param iso - an ISO 8601 timestamp.
 * @param withTime - include the time of day.
 * @returns the date in the reader's locale.
 */
export function formatDate(iso: string, withTime = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return withTime
    ? date.toLocaleString(undefined, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

/**
 * Stand in for content that has not arrived.
 * @param props.label - accessible name of the wait.
 * @returns a blank card that announces it is busy.
 */
export function Skeleton({ label }: { label: string }): ReactNode {
  return <div className={css.skeletonCard} role="status" aria-busy="true" aria-label={label} />
}
