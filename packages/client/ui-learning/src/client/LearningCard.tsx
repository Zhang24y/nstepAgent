/**
 * The card one turn of a learning conversation ends with: an explanation, a question the learner answers
 * on the page, code the learner writes and runs there, or a question with replies to click. The page judges
 * a question at once and runs code on the spot, and the agent then answers to what the learner gave.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Button, IconCheckOutlineRegular, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the tool view seat and the props its owner hands the card.
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { LearningCard, LearningCardAnswer, LearningCodeRun } from '@deepseek-ai/dsh-learning/types'
import { cardFrom, type CardFace } from './card-board.ts'
import { CodeEditor } from './code-editor.tsx'
import { item, line, says } from './present.ts'
import { LearningMarkdown, submitOnEnter, type LearningT } from './parts.tsx'
import css from './LearningCard.module.css'
import shared from './shared.module.css'

/** The letters that mark the options of a choice. */
const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const

/** The words a reply is made of when it does no more than ask to complete the step. */
const ASKING_TO_COMPLETE = /[好嗯行那这就现在来去点把标记为一步可以已经了吧，,。！!\s]/g

/** What a reply may name before it says the work is done or that the learner remembers: a few words, the thing done. */
const SUBJECT = '[^，,。.!！\\s]{0,6}'

/** What a reply may add after that: the doubt that it was done right, or a request to be told. */
const DOUBT = '(?:但|只是|就是)?(?:(?:理由|为什么|原因)?(?:说|讲|写|表达)(?:不|得)(?:清|出来|出|好)|(?:不|没)(?:太)?(?:确定|知道)(?:对不对|对吗|是不是对的|正不正确)?)'

/** A reply that reports work as done without giving what a question or a code card waits for. */
const REPORTS_DONE = new RegExp(`^${SUBJECT}(?:我)?(?:写|填|画|数|做|跑|练|改|算|背|试|想)(?:好|完|出来)(?:了)?(?:[，,。.!！\\s]*(?:说结果|告诉你|请看|请判断|交给智能体|${DOUBT}))*[，,。.!！\\s]*$`, 'u')

/** A reply to a question that says the learner is ready to answer, or remembers, and answers nothing. */
const READY_TO_ANSWER = new RegExp(`^${SUBJECT}(?:我)?(?:记得|想起来|想好|知道|明白)(?:了)?(?:[，,。.!！\\s]*(?:先答|来答|直接答|现在答|可以答|试试|回答|${DOUBT}))*[，,。.!！\\s]*$`, 'u')

/**
 * A reply that hands over what the learner did without giving it: a count of the work, then a request that the agent
 * look at it. One that goes on to say what was written keeps its place.
 */
const HANDS_OVER = new RegExp(
  `^${SUBJECT}(?:我)?(?:写|填|画|做|改|算|背|试)(?:了|好)(?:了)?(?:[一二两三四五六七八九十\\d]+(?:句|行|个|点|遍|段|题|字)[上下左右]*)?`
  + '(?:[，,。.!！\\s]*(?:(?:你|我|请|麻烦|劳驾)?(?:帮我|给你)?(?:看看|瞧瞧|看一眼|评评|评判|指正|判断)|对不对|行不行|怎么样|对吗|行吗|'
  + `${DOUBT}))*`
  + '[，,。.!！\\s]*$',
  'u',
)

/**
 * Whether a card's reply only asks for what the page does itself: completing the step is the page's own button,
 * and such a reply would send the agent words that end nothing.
 * @param chip - the reply as the model wrote it.
 * @returns whether the reply asks to complete the step.
 */
function asksToComplete(chip: string): boolean {
  return chip.replace(ASKING_TO_COMPLETE, '') === '完成'
}

/**
 * Whether a reply is no answer. A question's answer is written on the card and code is handed in there: a
 * reply that only says the work is done, or that the learner is ready to answer, closes the card with nothing
 * in its place.
 * @param chip - the reply as the model wrote it.
 * @returns whether the reply gives nothing the card waits for.
 */
function saysNoAnswer(chip: string): boolean {
  return REPORTS_DONE.test(chip) || READY_TO_ANSWER.test(chip) || HANDS_OVER.test(chip)
}

/**
 * Keep a field as tall as what is written in it, above a least height the stylesheet sets: what the learner
 * wrote stays in view.
 * @param field - the field.
 * @param value - what it holds; it is sized again whenever that changes.
 */
function useGrowsWithContent(field: RefObject<HTMLTextAreaElement | null>, value: string): void {
  useLayoutEffect(() => {
    const element = field.current
    /* v8 ignore next -- the field is mounted before the effect that sizes it can run */
    if (element === null) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [field, value])
}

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
  // The page tells a fill's answer by its words alone, and the agent may judge the meaning right: such an answer
  // is said to miss the reference answers, and gets no cross. An option picked wrong is the agent's own marking.
  const label = kept.correct === null ? 'card.judged' : right ? 'card.correct' : choice ? 'card.wrong' : 'card.mismatch'
  return (
    <div className={css.verdict} data-correct={kept.correct === null ? undefined : right ? 'true' : 'false'}>
      <p className={css.verdictLine}>
        {/* A fill's input is gone once it is answered, so its verdict line keeps what was written; a choice's
            options stay on the card with the one picked marked, so its verdict says the judgment alone. */}
        {!choice && t('card.yourAnswer', { answer: line(kept.answer) })}
        <span className={css.verdictLabel}>
          {right && <IconCheckOutlineRegular />}
          {kept.correct === false && choice && <IconCloseOutlineRegular />}
          {t(label)}
        </span>
      </p>
      {/* The explanation names code in the model's own notation: it is Markdown, as the body is. */}
      {explanation !== '' && <LearningMarkdown className={css.explanation} text={explanation} labels={labels} />}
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
 * @returns how long it took, why it stopped, or that it ended with an error. The status it exited with is
 *   not said: the errors a run printed say what went wrong, and the number alone says nothing to a learner.
 */
function runStatus(run: LearningCodeRun, t: LearningT): string {
  if (run.timedOut) return t('card.runTimedOut')
  if (run.exitCode === null) return t('card.runCouldNot')
  // A run that takes next to no time is not said to take none.
  if (run.exitCode === 0) return t('card.runDone', { seconds: (Math.max(run.durationMs, 100) / 1000).toFixed(1) })
  return t('card.runFailed')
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
  // What the learner wrote outlives the card's time on screen and the page: it starts from what they wrote there
  // before, and each change is kept as it is made.
  const [draft, setDraft] = useState(() => written ?? starter)
  const write = (code: string): void => {
    setDraft(code)
    keep(callId, code)
  }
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
      {/* The editor grows with its code, to a height the stylesheet caps: what the learner wrote stays in view. */}
      <CodeEditor
        label={t('card.code')}
        /* v8 ignore next -- the stylesheet declares the class; the fallback only satisfies the indexed class type */
        labelClassName={css.codeLabel ?? ''}
        /* v8 ignore next -- the stylesheet declares the class; the fallback only satisfies the indexed class type */
        className={css.codeEditor ?? ''}
        value={handed?.answer ?? draft}
        readOnly={!editable}
        placeholder={t('card.codePlaceholder')}
        t={t}
        onChange={write}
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
  const fillField = useRef<HTMLTextAreaElement>(null)
  const questionId = useId()
  // The answer field grows with what is written in it, to a height the stylesheet caps.
  useGrowsWithContent(fillField, draft)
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
  // A question the title already carries is not asked again apart; the options then take it as their name.
  const askedApart = question && card.question !== '' && !says(card.title, card.question)
  const code = card.kind === 'code'
  // A card's replies close it: the agent answers to the reply, and the card's question goes with it.
  const sent = board.sent.get(callId)
  // A question is closed by its answer, a code card by its hand-in.
  const kept = sent === undefined && (question || code) ? board.answers.get(callId) : undefined
  const busy = board.busy.has(callId)
  const past = seq !== null && seq < board.latest
  // Only the newest card on screen takes input, and only while the conversation is idle, nothing of it is on its
  // way, and the step it belongs to is still on hand.
  const live = !past && !board.closed
  const open = live && seq !== null && !answering && !busy && kept === undefined && sent === undefined
  // The replies the learner may send: those that only ask to complete the step are not shown, nor, on a
  // question or a code card, those that give no answer. A question shown while a verification waits is one the
  // verification asks: it has no replies, as each would be the agent's own answer to it. While a change of the
  // goal waits for the learner's decision, a card of any kind has none either: the decision is taken on the card
  // at the end of the conversation or on the Today page's, and a reply would only send the agent words that settle nothing.
  // An explanation ends with the page's own two replies, to be told more deeply or told the mechanism itself;
  // the agent's replies come first, and one that repeats either of the two is not shown twice.
  const deeper = card.kind === 'explain' ? [t('card.goDeeper'), t('card.coreMechanism')] : []
  const own = card.chips.map(line)
    .filter(chip => !deeper.includes(chip) && !asksToComplete(chip) && !((question || code) && saysNoAnswer(chip)))
  const chips = board.deciding || (question && board.verifying) ? [] : [...own, ...deeper]
  return (
    <section
      className={css.card}
      data-nstep-card={card.kind}
      data-open={open ? '' : undefined}
      data-busy={busy ? '' : undefined}
    >
      {/* A title, an option, and a reply each take one line of plain words: what marks the model wrote around them are not shown. */}
      {card.title !== '' && <p className={css.title}>{item(card.title)}</p>}
      {card.body !== '' && <LearningMarkdown className={css.body} text={card.body} labels={labels} />}
      {/* A question may carry code to read; it is Markdown, as the body is. A card whose title already
          asks its question asks it once: the options then take the question as their name. */}
      {askedApart && (
        <LearningMarkdown className={css.question} id={questionId} text={card.question} labels={labels} />
      )}
      {card.kind === 'choice' && (
        <ul
          className={css.options}
          aria-labelledby={askedApart ? questionId : undefined}
          aria-label={askedApart ? undefined : line(card.question)}
        >
          {card.options.map((option, index) => {
            // Once answered: whether the learner picked this option, and whether it is the right one. The
            // answer is the line the learner read.
            const chosen = kept?.answer === line(option.text)
            const right = kept !== undefined && option.correct
            return (
              <li key={index}>
                <button
                  type="button"
                  className={css.option}
                  data-option=""
                  data-picked={chosen ? '' : undefined}
                  data-right={right ? '' : undefined}
                  disabled={!open}
                  onClick={() => { answer(callId, line(option.text)) }}
                >
                  <span className={css.marker} aria-hidden="true">
                    {right ? <IconCheckOutlineRegular /> : chosen ? <IconCloseOutlineRegular /> : LETTERS[index]}
                  </span>
                  {line(option.text)}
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
          {/* An answer is often a sentence or more: the field grows with it, to a height the stylesheet caps. */}
          <textarea
            /* v8 ignore next -- the stylesheet declares the class; the fallback only satisfies the indexed class type */
            className={`${shared.field} ${shared.fieldSm} ${css.fillInput ?? ''}`}
            ref={fillField}
            rows={2}
            value={draft}
            onChange={(event) => { setDraft(event.target.value) }}
            onKeyDown={submitOnEnter(() => { if (draft.trim() !== '') answer(callId, draft) })}
            placeholder={t('card.fillPlaceholder')}
            aria-label={line(card.question)}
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
          past={!live}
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
      {chips.length > 0 && (
        <div className={css.chips} data-count={chips.length} role="group" aria-label={t('card.chipsLabel')}>
          {chips.map((chip, index) => (
            <Button
              key={index}
              className={css.chip}
              data-chip=""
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
