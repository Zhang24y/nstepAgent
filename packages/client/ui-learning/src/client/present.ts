/**
 * How a learning surface shows what a model wrote. A model puts Markdown marks, list markers, and line
 * breaks into fields the page shows on one line, and lists what it wrote on one line: these read such
 * a text as the learner should see it. Presentation only: nothing here changes what is stored.
 */
import type { LearningAction, LearningCompletion, LearningSnapshot, LearningStepOffer, LearningStepSize } from '@deepseek-ai/dsh-learning/types'

/** Characters that take room and show nothing. */
const INVISIBLE = /[\u200B-\u200F\u2060\uFEFF]/g
/** Any run of white space, on one line or across lines. */
const SPACE = /\s+/g

/** A list marker, an ordinal, or a heading mark in front of what belongs on one line. */
const MARKER = /^(?:(?:#{1,6}|[-*+>]|[•·▪◦■●►▶›»])\s+|[•·▪◦■●►▶›»①-⑳㉑-㉟ⅠⅡⅢ]|[（(]\d{1,2}[)）]|\d{1,2}[.、)）](?!\d))/

/** How many marks one line may carry in front of it, as a numbered item of a bold label is written. */
const MARKS = 3

/** The punctuation a title or a list item does not end with. A question keeps its mark. */
const CLOSING = /[\s。．.,，;；:：]+$/

/** What marks a text as more than one paragraph of plain words: the page lays it out as Markdown. */
const RICH = /\n|\*\*|`|~~|^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d{1,2}[.)]\s|\[[^\]]*\]:)|\]\(|\[\^[^\]]+\]/m

/** The end of the first sentence of a text. */
const SENTENCE_END = /[。！？!?\n]/

/**
 * Take the Markdown marks off a text, keeping every word and every letter of its code. Code the model wrote
 * between backticks is set aside while the marks come off, so `**` and `*` inside it stay; a `**` with a
 * word or a number on both sides is arithmetic (`2**10`), and stays too.
 * @param text - the text as the model wrote it, without its invisible characters.
 * @returns the words without emphasis, code, link, and footnote marks.
 */
function unmark(text: string): string {
  const code: string[] = []
  // A code span is parked behind two private characters no model writes, out of the way of the rules below.
  const park = (body: string): string => `\uE000${code.push(body) - 1}\uE001`
  const words = text
    .replace(/```[^\n`]*\n?([\s\S]*?)```/g, (_block, body: string) => park(body))
    .replace(/`([^`\n]+)`/g, (_span, body: string) => park(body))
    // A double star emphasizes only where no word or number closes around it: `2**10 和 x**2` is arithmetic.
    .replace(/(?<!\w)\*\*(?=\S)([^*\n]+?\S)\*\*/g, '$1')
    .replace(/~~(?=\S)([^~\n]+?\S)~~/g, '$1')
    // A single star emphasizes only where no word or number touches it: `2*3*4` and `a*b` are arithmetic.
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]\n]*\]/g, '$1')
    .replace(/\[\^[^\]\n]*\]/g, '')
    .replace(/<br\s*\/?>\s*/gi, ' ')
    // A double star left over is an emphasis that lost its other half, unless a word or a number touches it
    // on both sides: that one is arithmetic, as `2**10` and `x**2` are.
    .replace(/(?<!\w)\*\*|\*\*(?!\w)/g, '')
  /* v8 ignore next -- every parked span has its code; the fallback only satisfies the indexed access type */
  return words.replace(/\uE000(\d+)\uE001/g, (_parked, index: string) => code[Number(index)] ?? '')
}

/**
 * Read a model-written text as the one line the page shows: no line breaks, no Markdown marks, and no
 * list marker or ordinal in front.
 * @param text - the text as the model wrote it.
 * @returns the line the learner reads.
 */
export function line(text: string): string {
  // The marks come off before the line breaks do: a fenced block is told by the lines around it.
  let shown = unmark(text.replace(INVISIBLE, '')).replace(SPACE, ' ').trim()
  for (let marks = 0; marks < MARKS && MARKER.test(shown); marks += 1) shown = shown.replace(MARKER, '').trim()
  return shown.replace(SPACE, ' ')
}

/**
 * Read a model-written text as a title or as one item of a list: {@link line}, without the punctuation
 * a sentence ends with.
 * @param text - the text as the model wrote it.
 * @returns the title or the item.
 */
export function item(text: string): string {
  return line(text).replace(CLOSING, '')
}

/**
 * The points of a text the model wrote as a list, or on one line with ordinals or semicolons.
 * @param text - the text as the model wrote it.
 * @returns its points, in order, each as one item; empty when the text says nothing.
 */
export function points(text: string): string[] {
  const rows = text.replace(INVISIBLE, '').split(/\r?\n/).map(row => row.trim()).filter(row => row !== '')
  /* v8 ignore next -- a list of one row holds that row; the fallback only satisfies the indexed access type */
  const clauses = rows.length === 1 ? (rows[0] ?? '').split(/[；;]|(?<=[。！？!?])(?=\S)/u) : rows
  return clauses.map(item).filter(point => point !== '')
}

/**
 * Whether a text carries more than one paragraph of plain words.
 * @param text - the text as the model wrote it.
 * @returns whether the page lays it out as Markdown.
 */
export function isRich(text: string): boolean {
  return RICH.test(text)
}

/**
 * Whether a text already says another one, so that a surface need not say it twice: a card whose title
 * carries its question shows the question once. The comparison is of lines without marks, and a question
 * loses its own punctuation first.
 * @param text - the text that may already say it.
 * @param other - what it may say.
 * @returns whether the first text contains the second, as one line without its final punctuation.
 */
export function says(text: string, other: string): boolean {
  // A question is known by words of its own: two of its characters, or three letters, not by a lone "A？".
  const asked = line(other).replace(/[？?！!。．]+$/, '')
  return /[\u3400-\u9fff]{2,}|[A-Za-z]{3,}/.test(asked) && line(text).includes(asked)
}

/**
 * The first sentence of a text.
 * @param text - the text as the model wrote it.
 * @returns the sentence as one line; empty when the text says nothing.
 */
export function firstSentence(text: string): string {
  const body = text.replace(INVISIBLE, '').trim()
  const end = body.search(SENTENCE_END)
  return end < 0 ? line(body) : line(body.slice(0, end))
}

/** What a size's reason opens with when it says whom the size suits: the page says that word itself. */
const SUITS = /^(?:适合(?:于)?|suits?|it suits you(?: if| when)?)\s*[：:，,]?\s*/i

/** The learner as a reason that suits a size names them in the third person; the page speaks to them. */
const NAMED_LEANER = /^(?:用户|您)(?!画像|反馈|调研)/

/**
 * The sentence that says whom a size of a step suits, as the page shows it beside the size's name: without
 * the word that says it suits, speaking to the learner, and without the mark a sentence ends with, as the
 * recommended size's reason is shown.
 * @param text - the reason as the model wrote it.
 * @returns the sentence; empty when it says nothing.
 */
export function suitsOf(text: string): string {
  let said = line(text)
  // The model writes the word the page says, now and then twice over.
  for (let times = 0; times < 2 && SUITS.test(said); times += 1) said = said.replace(SUITS, '')
  return said.replace(NAMED_LEANER, '你').trim().replace(CLOSING, '')
}

/** A sentence shorter than this says how a description is laid out (「分两小段。」), not what the step has the learner do. */
const LEAD_CHARS = 12

/**
 * The first sentence of a text's first line that says something; the first sentence when none is that long.
 * @param text - the text.
 * @returns the sentence without its end mark; empty when the text's first line is.
 */
function leadSentence(text: string): string {
  /* v8 ignore next -- a split text holds its first line; the fallback only satisfies the indexed access type */
  const sentences = (text.replace(INVISIBLE, '').split('\n')[0] ?? '').split(/(?<=[。！？!?])/)
  const said = sentences.map(sentence => sentence.trim()).filter(sentence => sentence !== '')
  return line((said.find(sentence => sentence.length >= LEAD_CHARS) ?? said[0] ?? '').replace(/[。！？!?]$/, ''))
}

/**
 * The one sentence a step is shown by. A step decided before steps carried one is shown by the first
 * sentence of what its tutor reads that says what the step does.
 * @param step - the step.
 * @returns the sentence; empty when the step says nothing.
 */
export function summaryOf(step: Pick<LearningAction, 'summary' | 'description'>): string {
  // A step is shown by one sentence, and a sentence a list or a card is shown by ends with no mark.
  return step.summary.trim() === '' ? leadSentence(step.description) : line(step.summary).replace(CLOSING, '')
}

/**
 * A stored timestamp as a list row shows it: the time today, else the date.
 * @param iso - an ISO 8601 timestamp.
 * @param now - the moment to compare with.
 * @returns the time or the date in the reader's locale.
 */
export function when(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear() ? { month: 'numeric', day: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric' })
}

/** One size a waiting step comes in: the size the agent recommends, or one of its other sizes. */
export type StepChoice =
  | { readonly recommended: true; readonly step: LearningAction }
  | { readonly recommended: false; readonly step: LearningStepOffer }

/** The sizes of a step, smallest first: the order the page lists them in. */
const SIZE_ORDER: readonly LearningStepSize[] = ['small', 'standard', 'large']

/**
 * The sizes a waiting step comes in, smallest first.
 * @param recommended - the step that waits for the learner, or null when none does.
 * @returns the recommended size and each other size it came with; empty when no step waits.
 */
export function choicesOf(recommended: LearningAction | null): StepChoice[] {
  if (recommended === null) return []
  const choices: StepChoice[] = [
    { recommended: true, step: recommended },
    ...recommended.alternatives.map((step): StepChoice => ({ recommended: false, step })),
  ]
  return choices.sort((left, right) => sizeRank(left.step) - sizeRank(right.step))
}

/**
 * Where a size comes in the order of sizes, smallest first; a step that carries no size of its own takes the
 * middle.
 * @param step - the step in the size it comes in.
 * @returns 0 for the smallest size, 1 for the middle one, 2 for the largest.
 */
export function sizeRank(step: { size: LearningStepSize | null }): number {
  return SIZE_ORDER.indexOf(step.size ?? 'standard')
}

/**
 * The step finished last when the page names it above the step it shows: only a step on the way to that
 * step — one of the mainline, or of a branch still open. A step of a branch that has closed (the learner
 * went back to the mainline, or the agent ended it) was proposed after the step shown now, so as "the
 * last step" it would read as what that step follows. The path keeps each step's branch.
 * @param snapshot - the learning state: the completion, the path, and the branches still open.
 * @returns the completion to name, or null when the page names none.
 */
export function lastDoneToName(snapshot: Pick<LearningSnapshot, 'lastCompleted' | 'path' | 'branchStack'>): LearningCompletion | null {
  const done = snapshot.lastCompleted
  if (done === null) return null
  const branchId = snapshot.path.find(step => step.actionId === done.actionId)?.branchId
  // The path lists every step of the goal; a step it does not list is not known to lie on the way.
  if (branchId === undefined) return null
  return branchId === null || snapshot.branchStack.some(branch => branch.id === branchId) ? done : null
}
