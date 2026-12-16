/**
 * Pieces every learning surface shares: labels of the stored enumerations, success criteria, the
 * learning path, knowledge, a failed request, and the loading skeleton. Presentation only: every
 * value arrives through props, and nothing here subscribes.
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button, IconCheckOutlineRegular, IconCloseOutlineRegular, MarkdownText, StateDot, Tag, type TagTone, type MarkdownLabels,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  LearningAction, LearningActionStatus, LearningActionType, LearningEvidence, LearningKnowledgeItem, LearningMastery, LearningPathItem,
  LearningSnapshot,
} from '@deepseek-ai/dsh-learning/types'
import type { LearningKey } from './locales.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isRich, item, line } from './present.ts'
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

/** Where each mastery stands in a list of knowledge: the most established first. */
const MASTERY_STANDING: Record<LearningMastery, number> = {
  demonstrated: 0, needs_review: 1, developing: 2, introduced: 3, unknown: 4,
}

/**
 * Order knowledge as a list reads it: what the learner showed first, then what is due for review, what is
 * forming, what was only touched, and what was never assessed; items that stand alike, the one changed last
 * first, so that the knowledge of the step just finished is not the one a short list leaves out.
 * @param items - the goal's knowledge as the store lists it.
 * @returns the items in that order.
 */
export function byStanding(items: readonly LearningKnowledgeItem[]): LearningKnowledgeItem[] {
  return [...items].sort((left, right) =>
    MASTERY_STANDING[left.mastery] - MASTERY_STANDING[right.mastery] || right.updatedAt.localeCompare(left.updatedAt))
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
 * How deep the branch a step lies in is: null on the mainline, and for a branch the goal no longer lists.
 * @param snapshot - the learning state.
 * @param action - the step.
 * @returns the depth of the step's branch, or null.
 */
export function branchDepthOf(snapshot: LearningSnapshot, action: LearningAction): number | null {
  if (action.branchId === null) return null
  return snapshot.branchStack.find(branch => branch.id === action.branchId)?.depth ?? null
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

/**
 * Submit on Enter the way a chat composer does; Shift+Enter breaks the line, and an IME confirm is not Enter.
 * @param submit - what Enter does.
 * @returns the handler a field's keydown takes.
 */
export function submitOnEnter(submit: () => void): (event: KeyboardEvent<HTMLTextAreaElement>) => void {
  return (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }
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

/** Full-width marks that keep their blank half after them, as a comma or a closing bracket does. */
const ROOM_AFTER = /[，。、；：！？）」』》】〉〕］｝・]$/u

/** Full-width marks that keep their blank half before them, as an opening bracket or quotation does. */
const ROOM_BEFORE = /^[（「『《【〈〔［｛・]/u

/**
 * Mark each run of inline code with the full-width mark beside it, for the stylesheet: the mark carries a blank
 * half of its own on that side, so the code's box keeps less there. CSS cannot read a text node, which is why the
 * mark is read here and written to the code element.
 * @param root - the laid-out Markdown.
 */
function markCodeBesideMarks(root: HTMLDivElement | null): void {
  /* v8 ignore next -- the root is mounted before the effect that reads it can run */
  if (root === null) return
  const range = root.ownerDocument.createRange()
  for (const code of root.querySelectorAll('code')) {
    // A code block stands on lines of its own: no mark sits beside it.
    if (code.closest('pre') !== null) continue
    range.selectNodeContents(root)
    range.setEnd(code, 0)
    code.toggleAttribute('data-cjk-before', ROOM_AFTER.test(range.toString()))
    range.setStartAfter(code)
    range.setEnd(root, root.childNodes.length)
    code.toggleAttribute('data-cjk-after', ROOM_BEFORE.test(range.toString()))
  }
}

/**
 * Markdown the model wrote, as a learning surface lays it out. Each run of inline code beside a full-width mark is
 * marked with the side the mark is on.
 * @param props.text - the text as the model wrote it.
 * @param props.labels - the labels of the Markdown: a code block's copy control and its footnotes.
 * @param props.className - the class of the surface it sits on.
 * @param props.id - what a control names the text by, where one does.
 * @returns the text as the learner reads it.
 */
export function LearningMarkdown({ text, labels, className, id }: {
  text: string
  labels: MarkdownLabels
  className?: string | undefined
  id?: string | undefined
}): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  // Before the first paint: the marks change how wide a code box is, and no box is read at one width and then another.
  useLayoutEffect(() => { markCodeBesideMarks(root.current) }, [text])
  return (
    <div ref={root} className={className} id={id} data-learning-prose="">
      <MarkdownText text={text} labels={labels} />
    </div>
  )
}

/**
 * A text the model wrote in more than plain words — a list, emphasis, code, several lines — laid out as
 * it was written; a plain sentence stays one.
 * @param props.text - the text as the model wrote it.
 * @param props.className - the class of the surface it sits on.
 * @param props.t - the namespace translate seat.
 * @returns the text as the learner reads it.
 */
export function Prose({ text, className, t }: { text: string; className?: string | undefined; t: LearningT }): ReactNode {
  const labels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('card.copy'), copiedLabel: t('card.copied') }, footnotes: t('card.footnotes'),
  }), [t])
  return isRich(text)
    ? <LearningMarkdown text={text} labels={labels} className={clsx(css.prose, className)} />
    : <p className={clsx(css.plain, className)}>{line(text)}</p>
}

/**
 * A state the learner cannot work in from here, with the way back.
 * @param props.title - what is wrong.
 * @param props.body - why, and what to do.
 * @param props.retryLabel - name of the retry control.
 * @param props.onRetry - reach the learning state again.
 * @returns the card.
 */
export function UnavailableCard({ title, body, retryLabel, onRetry }: {
  title: string
  body: string
  retryLabel: string
  onRetry: () => void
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
  // A step with no standard lists none: an empty list would say there is one to read.
  if (criteria.length === 0) return null
  return (
    <ul className={css.list}>
      {criteria.map((criterion, index) => {
        const done = covered.has(index)
        return (
          <li key={index} className={css.criterion} data-pending={done ? undefined : ''}>
            <span className={css.mark} aria-hidden="true">{done ? <IconCheckOutlineRegular /> : null}</span>
            <span>
              <span className={css.srOnly}>{done ? coveredLabel : pendingLabel}</span>
              {item(criterion)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The learning path, earliest rows first. Every row begins at one line: the first of the steps that lie one after
 * another in a branch names the branch before its dot. An indentation alone was read as a row out of line.
 * @param props.items - every step of the goal in proposal order.
 * @param props.limit - show only the last rows when the path is longer.
 * @param props.emptyLabel - what to say when no step exists; with none, nothing is shown for it.
 * @param props.t - the namespace translate seat.
 * @returns the path as a list.
 */
export function PathList({ items, limit, emptyLabel, onOpen, t }: {
  items: readonly LearningPathItem[]
  limit?: number
  emptyLabel?: string | undefined
  /** Open the conversation of a step that kept one; the rows are read only where no way to open one is given. */
  onOpen?: ((sessionId: SessionId) => void) | undefined
  t: LearningT
}): ReactNode {
  if (items.length === 0) return emptyLabel === undefined ? null : <p className={css.muted}>{emptyLabel}</p>
  const hidden = limit !== undefined && items.length > limit ? items.length - limit : 0
  const shown = hidden > 0 ? items.slice(hidden) : items
  return (
    <>
      {hidden > 0 && <p className={css.muted}>{t('path.more', { n: hidden })}</p>}
      <ol className={css.path}>
        {shown.map((row, index) => {
          const state = pathStateOf(row)
          // A step whose conversation is kept opens it from its title.
          const conversation = row.sessionId
          const opens = onOpen === undefined || conversation === null ? null : () => { onOpen(conversation) }
          // The step where a branch begins names it; the steps that follow in the same branch are known for its.
          const begins = row.branchId !== null && shown[index - 1]?.branchId !== row.branchId
          return (
            <li
              key={row.actionId}
              className={css.pathItem}
              data-state={state}
              data-open={opens === null ? undefined : ''}
              data-branch={row.branchId === null ? undefined : ''}
            >
              {begins && <span className={css.pathBranch} data-branch-mark="">{t('panel.branchTag')}</span>}
              <span className={css.pathDot} aria-hidden="true" />
              {opens === null
                ? <span className={css.pathTitle}>{item(row.title)}</span>
                : (
                  <button type="button" className={css.pathTitle} title={t('recent.open', { title: item(row.title) })} onClick={opens}>
                    {item(row.title)}
                  </button>
                )}
              <span className={css.pathState}>{t(PATH_STATE_KEY[state])}</span>
            </li>
          )
        })}
      </ol>
    </>
  )
}

/**
 * Knowledge items and how well each is mastered, the most established first.
 * @param props.items - the goal's knowledge.
 * @param props.limit - show only the first items; the surface says how many more there are.
 * @param props.emptyLabel - what to say when nothing is recorded; with none, nothing is shown for it.
 * @param props.describe - show each item's description under its name.
 * @param props.t - the namespace translate seat.
 * @returns the knowledge as a list.
 */
export function KnowledgeList({ items, limit, emptyLabel, describe = false, t }: {
  items: readonly LearningKnowledgeItem[]
  limit?: number | undefined
  emptyLabel?: string | undefined
  describe?: boolean
  t: LearningT
}): ReactNode {
  // The store lists knowledge by name; a learner reads it by how it stands.
  const standing = byStanding(items)
  if (standing.length === 0) return emptyLabel === undefined ? null : <p className={css.muted}>{emptyLabel}</p>
  const shown = limit === undefined ? standing : standing.slice(0, limit)
  return (
    <ul className={css.list}>
      {shown.map(entry => (
        <li key={entry.id} className={css.fact}>
          <div className={css.factName}>
            {line(entry.concept)}
            {describe && entry.description.trim() !== '' && <Prose text={entry.description} className={css.factNote} t={t} />}
          </div>
          <span
            className={css.factValue}
            data-tone={entry.mastery === 'demonstrated' ? 'done' : entry.mastery === 'needs_review' ? 'review' : undefined}
          >
            {entry.mastery === 'demonstrated' && <StateDot state="done" />}
            {entry.mastery === 'needs_review' && <StateDot state="warning" />}
            {masteryLabel(t, entry.mastery)}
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
