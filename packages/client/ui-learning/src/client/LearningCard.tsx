/**
 * The card one turn of a learning conversation ends with: an explanation, a question the learner answers
 * on the page, code the learner writes and runs there, or a question with replies to click. The page judges
 * a question at once and runs code on the spot, and the agent then answers to what the learner gave.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Button, IconCheckOutlineRegular, IconCloseOutlineRegular, Input, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the tool view seat and the props its owner hands the card.
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { LearningCard, LearningCardAnswer, LearningCodeRun } from '@deepseek-ai/dsh-learning/types'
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

/** How far the Tab key indents code. */
const INDENT = '    '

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

/** What a code card's run printed, under its label. */
interface Printed {
  /** The label: the output, or the errors. */
  readonly label: string
  readonly text: string
}

/** Props of the code cell of a code card: the editor, the way to run the code and to hand it in, and what it printed. */
interface CodeCellProps {
  /** The card. */
  readonly callId: string
  /** The code the card opens with. */
  readonly starter: string
  /** What the learner wrote on the card before it left the screen; undefined when it never did. */
  readonly written: string | undefined
  /** Whether a newer card is on screen; a past card is read-only. */
  readonly past: boolean
  /** Whether the conversation is answering; the agent takes no hand-in meanwhile. */
  readonly answering: boolean
  /** The code handed in with its run, once the learner handed the card in. */
  readonly handed: LearningCardAnswer | undefined
  /** What the last run printed. */
  readonly run: LearningCodeRun | undefined
  /** Whether the code is running. */
  readonly running: boolean
  /** Whether a hand-in is on its way. */
  readonly handingIn: boolean
  readonly keep: CardFace['keep']
  readonly runCode: CardFace['run']
  readonly handIn: CardFace['handIn']
  /** The namespace translate seat. */
  readonly t: LearningT
}

/**
 * What a run ended like, in a word.
 * @param run - the run.
 * @param t - the namespace translate seat.
 * @returns how long it took, why it stopped, or which status it exited with.
 */
function runStatus(run: LearningCodeRun, t: LearningT): string {
  if (run.timedOut) return t('card.runTimedOut')
  if (run.exitCode === null) return t('card.runCouldNot')
  // A run that takes next to no time is not said to take none.
  if (run.exitCode === 0) return t('card.runDone', { seconds: (Math.max(run.durationMs, 100) / 1000).toFixed(1) })
  return t('card.runFailed', { code: String(run.exitCode) })
}

/**
 * What a run printed, each stream under its label; a run that printed nothing says so.
 * @param run - the run.
 * @param t - the namespace translate seat.
 * @returns the output and the errors that are not empty.
 */
function printedParts(run: LearningCodeRun, t: LearningT): Printed[] {
  if (run.stdout === '' && run.stderr === '') return [{ label: t('card.output'), text: t('card.noOutput') }]
  return [
    ...(run.stdout === '' ? [] : [{ label: t('card.output'), text: run.stdout }]),
    ...(run.stderr === '' ? [] : [{ label: t('card.errors'), text: run.stderr }]),
  ]
}

/**
 * The code cell of a code card.
 * @param props - the editor's text and state, its writes, and the copy.
 * @returns the editor, the way to run the code and to hand it in, and what the last run printed.
 */
function CodeCell({
  callId, starter, written, past, answering, handed, run, running, handingIn, keep, runCode, handIn, t,
}: CodeCellProps): ReactNode {
  const editor = useRef<HTMLTextAreaElement>(null)
  const label = useId()
  // What the learner wrote outlives the card's time on screen: it starts from what they wrote there before.
  const [draft, setDraft] = useState(() => written ?? starter)
  // Where the caret goes once new text is in place; null when it stays where it is.
  const [caret, setCaret] = useState<number | null>(null)
  useEffect(() => () => { keep(callId, draft) }, [keep, callId, draft])
  useEffect(() => {
    if (caret === null) return
    editor.current?.setSelectionRange(caret, caret)
    setCaret(null)
  }, [caret])
  const editable = !past && handed === undefined
  // The learner may run while the agent answers elsewhere: a run reaches no model.
  const mayRun = editable && !running && !handingIn && draft.trim() !== ''
  // The agent judges what ran: the code handed in is the code of the last run, and the agent is idle.
  const mayHandIn = mayRun && !answering && run !== undefined && run.code === draft
  const printed = handed === undefined ? run : handed.run
  let status = ''
  if (running) status = t('card.running')
  else if (handingIn) status = t('card.handingIn')
  else if (handed !== undefined) status = t('card.handedIn')
  else if (printed !== undefined) status = runStatus(printed, t)
  const parts = printed === undefined ? [] : printedParts(printed, t)
  return (
    <div className={css.codeCell}>
      <label className={css.codeLabel} htmlFor={label}>{t('card.code')}</label>
      <textarea
        ref={editor}
        id={label}
        className={css.codeEditor}
        value={handed?.answer ?? draft}
        readOnly={!editable}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder={t('card.codePlaceholder')}
        onChange={(event) => { setDraft(event.target.value) }}
        onKeyDown={(event) => {
          // Escape leaves the editor.
          if (event.key === 'Escape') {
            event.currentTarget.blur()
            return
          }
          // Shift+Tab leaves it backwards, as in any field; Tab indents, where the browser would move the focus on.
          if (event.key !== 'Tab' || event.shiftKey || event.currentTarget.readOnly) return
          event.preventDefault()
          const { selectionStart, selectionEnd, value } = event.currentTarget
          setDraft(`${value.slice(0, selectionStart)}${INDENT}${value.slice(selectionEnd)}`)
          setCaret(selectionStart + INDENT.length)
        }}
      />
      <div className={css.codeBar}>
        <Button variant="primary" disabled={!mayRun} onClick={() => { runCode(callId, draft) }}>{t('card.run')}</Button>
        <Button variant="outline" disabled={!mayHandIn} onClick={() => { handIn(callId) }}>{t('card.handIn')}</Button>
        {status !== '' && <span className={css.runStatus} role="status">{status}</span>}
      </div>
      {parts.length > 0 && (
        <div className={css.codeOutput} role="region" aria-label={t('card.output')}>
          {parts.map((part, index) => (
            <div key={index} className={css.outputPart}>
              <span className={css.outputLabel}>{part.label}</span>
              <pre className={css.outputBlock}>{part.text}</pre>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Show the card of one `show_card` call.
 * @param props - the call's arguments as the model sent them, the conversation's cards, and the copy.
 * @returns the card: loading, a line when it cannot be shown, or the card itself.
 */
export function LearningCardView(
  { callId, phase, block, useCards, see, reply, answer, keep, written, run, handIn, useSession, t }: LearningCardViewProps,
): ReactNode {
  const answering = useSession(state => state.running)
  const board = useCards(state => state)
  const seq = phase === 'result' ? block.seq : null
  const refused = phase === 'result' && block.isError
  const argsRaw = phase === 'start' ? block.argsRaw : phase === 'result' ? block.call?.argsRaw : undefined
  // While the call streams its arguments the card is on its way; a call the tool refused shows no card.
  const card = useMemo(() => phase === 'preparing' || refused ? null : cardFrom(argsRaw), [phase, refused, argsRaw])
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
  const code = card.kind === 'code'
  // A card's replies close it: the agent answers to the reply, and the card's question goes with it.
  const sent = board.sent.get(callId)
  // A question is closed by its answer, a code card by its hand-in.
  const kept = sent === undefined && (question || code) ? board.answers.get(callId) : undefined
  const busy = board.busy.has(callId)
  // Only the newest card on screen takes input, and only while the conversation is idle and nothing of it is on its way.
  const past = seq !== null && seq < board.latest
  const open = !past && seq !== null && !answering && !busy && kept === undefined && sent === undefined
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
      {kept !== undefined && !code && (
        <Verdict kept={kept} choice={card.kind === 'choice'} explanation={card.explanation} labels={labels} t={t} />
      )}
      {code && (
        <CodeCell
          callId={callId}
          starter={card.starter}
          written={written(callId)}
          past={past}
          answering={answering}
          handed={kept}
          run={board.runs.get(callId)}
          running={board.running.has(callId)}
          handingIn={busy}
          keep={keep}
          runCode={run}
          handIn={handIn}
          t={t}
        />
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
