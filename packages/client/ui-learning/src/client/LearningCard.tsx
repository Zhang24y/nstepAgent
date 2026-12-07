/**
 * The card one turn of a learning conversation ends with: an explanation, a question the learner answers
 * on the page, or a question with replies to click. The page judges a question at once, and the agent
 * then answers to what the learner gave.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Button, IconCheckOutlineRegular, IconCloseOutlineRegular, Input, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the tool view seat and the props its owner hands the card.
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { LearningCard, LearningCardAnswer } from '@deepseek-ai/dsh-learning/types'
import { cardFrom, type CardFace } from './card-board.ts'
import css from './LearningCard.module.css'
import type { LearningT } from './parts.tsx'

/** The letters that mark the options of a choice. */
const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const

/** Props of the verdict of one answer. */
interface VerdictProps {
  /** The answer as the backend kept it, with its verdict. */
  readonly kept: LearningCardAnswer
  /** Whether the card was a choice, whose answer names an option the learner picked. */
  readonly choice: boolean
  /** What the card says about the answer; empty when it says nothing. */
  readonly explanation: string
  /** The labels of the Markdown the explanation carries: a code block's copy control and its footnotes. */
  readonly labels: MarkdownLabels
  /** The namespace translate seat. */
  readonly t: LearningT
}

/** Full props of the card view: what the Tool call carries, the conversation's cards, and the copy. */
export type LearningCardViewProps = ToolCallViewProps & InjectFace<CardFace> & { readonly t: LearningT }

/** Whether a card asks for an answer the page judges. */
function isQuestion(card: LearningCard): boolean {
  return card.kind === 'choice' || card.kind === 'fill'
}

/** What the answer to a question card shows: the answer, and how it was judged. */
function Verdict({ kept, choice, explanation, labels, t }: VerdictProps): ReactNode {
  const right = kept.correct === true
  return (
    <div className={css.verdict} data-correct={kept.correct === null ? undefined : right ? 'true' : 'false'}>
      <p className={css.verdictLine}>
        {t(choice ? 'card.picked' : 'card.yourAnswer', { answer: kept.answer })}
        <span className={css.verdictLabel}>
          {right && <IconCheckOutlineRegular />}
          {kept.correct === false && <IconCloseOutlineRegular />}
          {t(kept.correct === null ? 'card.judged' : right ? 'card.correct' : 'card.wrong')}
        </span>
      </p>
      {/* The explanation names code in the model's own notation: it is Markdown, as the body is. */}
      {explanation !== '' && <div className={css.explanation}><MarkdownText text={explanation} labels={labels} /></div>}
    </div>
  )
}

/**
 * Show the card of one `show_card` call.
 * @param props - the call's arguments as the model sent them, the conversation's cards, and the copy.
 * @returns the card: loading, a line when it cannot be shown, or the card itself.
 */
export function LearningCardView({ callId, phase, block, useCards, see, reply, answer, useSession, t }: LearningCardViewProps): ReactNode {
  const running = useSession(state => state.running)
  const board = useCards(state => state)
  const seq = phase === 'result' ? block.seq : null
  // While the call streams its arguments the card is on its way; a call the tool refused shows no card.
  const card = phase === 'preparing' || (phase === 'result' && block.isError)
    ? null
    : cardFrom(phase === 'start' ? block.argsRaw : block.call?.argsRaw)
  const shown = card !== null
  useEffect(() => { if (seq !== null) see(seq, shown) }, [see, seq, shown])
  const labels = useMemo(() => ({
    code: { copyLabel: t('card.copy'), copiedLabel: t('card.copied') }, footnotes: t('card.footnotes'),
  }), [t])
  const [draft, setDraft] = useState('')
  if (card === null) {
    // A refusal shows a line only when no later call of the conversation left a card: the agent is told why and
    // corrects the card in the same turn. Until the board notes the call, there is nothing to show yet.
    if (seq !== null && (seq < board.shown || seq > board.latest)) return null
    return (
      <section
        className={css.card}
        data-nstep-card="none"
        role={phase === 'preparing' ? 'status' : undefined}
        aria-busy={phase === 'preparing' ? true : undefined}
        aria-label={phase === 'preparing' ? t('card.loading') : undefined}
      >
        {phase === 'preparing' ? <span className={css.loading} /> : <p className={css.note}>{t('card.unavailable')}</p>}
      </section>
    )
  }
  const question = isQuestion(card)
  // A card's replies close it: the agent answers to the reply, and the card's question goes with it.
  const sent = board.sent.get(callId)
  const kept = question && sent === undefined ? board.answers.get(callId) : undefined
  const busy = board.busy.has(callId)
  // Only the newest card on screen takes input, and only while the conversation is idle and nothing of it is on its way.
  const past = seq !== null && seq < board.latest
  const open = !past && seq !== null && !running && !busy && kept === undefined && sent === undefined
  return (
    <section
      className={css.card}
      data-nstep-card={card.kind}
      data-open={open ? '' : undefined}
      data-busy={busy ? '' : undefined}
    >
      {card.title !== '' && <p className={css.title}>{card.title}</p>}
      {card.body !== '' && <div className={css.body}><MarkdownText text={card.body} labels={labels} /></div>}
      {/* A question may carry code to read; it is Markdown, as the body is. */}
      {question && card.question !== '' && <div className={css.question}><MarkdownText text={card.question} labels={labels} /></div>}
      {card.kind === 'choice' && (
        <ul className={css.options}>
          {card.options.map((option, index) => {
            // Once answered: whether the learner picked this option, and whether it is the right one.
            const chosen = kept?.answer === option.text
            const right = kept !== undefined && option.correct
            return (
              <li key={index}>
                <button
                  type="button"
                  className={css.option}
                  data-picked={chosen ? '' : undefined}
                  data-right={right ? '' : undefined}
                  disabled={!open}
                  onClick={() => { answer(callId, option.text) }}
                >
                  <span className={css.marker} aria-hidden="true">
                    {right ? <IconCheckOutlineRegular /> : chosen ? <IconCloseOutlineRegular /> : LETTERS[index]}
                  </span>
                  {option.text}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {card.kind === 'fill' && kept === undefined && sent === undefined && !past && (
        <form
          className={css.fill}
          onSubmit={(event) => {
            event.preventDefault()
            if (draft.trim() !== '') answer(callId, draft)
          }}
        >
          <Input
            /* v8 ignore next -- the stylesheet declares the class; the fallback only satisfies the indexed class type */
            className={css.fillInput ?? ''}
            value={draft}
            onChange={(event) => { setDraft(event.target.value) }}
            placeholder={t('card.fillPlaceholder')}
            aria-label={card.question}
            autoComplete="off"
            disabled={!open}
          />
          <Button type="submit" variant="primary" disabled={!open || draft.trim() === ''}>{t('card.submit')}</Button>
        </form>
      )}
      {kept !== undefined && (
        <Verdict kept={kept} choice={card.kind === 'choice'} explanation={card.explanation} labels={labels} t={t} />
      )}
      {card.chips.length > 0 && (
        <div className={css.chips} role="group" aria-label={t('card.chipsLabel')}>
          {card.chips.map((chip, index) => (
            <Button
              key={index}
              className={css.chip}
              variant={sent === chip ? 'primary' : 'outline'}
              disabled={!open}
              onClick={() => { reply(callId, chip) }}
            >
              {chip}
            </Button>
          ))}
        </div>
      )}
      {board.failed.has(callId) && <p className={css.note} role="alert">{t('card.failed')}</p>}
    </section>
  )
}
