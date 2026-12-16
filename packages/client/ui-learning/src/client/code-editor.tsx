/**
 * The code editor of a code card: a CodeMirror editor for Python. Its syntax takes the palette of the Markdown code
 * blocks, which follows the light and dark theme; the words written in the card and Python's own names complete as
 * the learner writes; Tab and Shift+Tab move a line's indentation by Python's four spaces; undo and redo are the
 * editor's usual keys; Escape leaves the editor. The editor holds the code while the learner writes and hands the
 * card each change at once. `value` is what the editor opens with, and what it shows again when the card changes
 * the code from outside, as when the backend's answer to a hand-in arrives.
 */
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { autocompletion, closeCompletion, completionKeymap, completionStatus } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { python } from '@codemirror/lang-python'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { LearningT } from './parts.tsx'

/** How far Tab indents a line and what Shift+Tab takes off: Python's four spaces. */
const INDENT = '    '

/**
 * Python's parts in the token palette of the Markdown code blocks (`--shiki-token-*` of ui-theme): keywords and
 * operators, strings and f-strings, comments, numbers and the two constants, function names, and punctuation. A
 * name, and the dot before a property, read in the editor's own color. A rule later in the list wins on a token
 * both match.
 */
const HIGHLIGHT = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--shiki-token-keyword)' },
  { tag: tags.operator, color: 'var(--shiki-token-keyword)' },
  { tag: tags.derefOperator, color: 'inherit' },
  { tag: tags.string, color: 'var(--shiki-token-string)' },
  { tag: tags.special(tags.string), color: 'var(--shiki-token-string-expression)' },
  { tag: tags.comment, color: 'var(--shiki-token-comment)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--shiki-token-constant)' },
  { tag: tags.function(tags.variableName), color: 'var(--shiki-token-function)' },
  { tag: tags.punctuation, color: 'var(--shiki-token-punctuation)' },
])

/**
 * The editor's own surfaces in the product's tokens, over the literals of the editor's base theme: the scroller
 * that grows with the code and scrolls past the card's cap, the padding around the code, the selection, the
 * placeholder, and the completion list, in the material of the product's menus.
 */
const THEME = EditorView.theme({
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', font: 'var(--dsw-font-markdown-code-block)', lineHeight: '20px' },
  '.cm-content': { padding: '12px 0', caretColor: 'var(--dsw-alias-label-primary)' },
  '.cm-content ::selection': { backgroundColor: 'var(--dsw-alias-bg-document-selection)' },
  '.cm-line': { padding: '0 12px' },
  '.cm-placeholder': { color: 'var(--dsw-alias-label-secondary)' },
  '.cm-specialChar': { color: 'var(--dsw-alias-state-error-primary)' },
  '.cm-tooltip-autocomplete': {
    color: 'var(--dsw-alias-label-primary)',
    backgroundColor: 'var(--dsw-menu-surface-fill)',
    backdropFilter: 'var(--dsw-menu-backdrop-filter)',
    border: '0',
    borderRadius: 'var(--dsw-radius-md)',
    boxShadow: 'var(--dsw-elevation-prominent)',
    '--dsw-elevation-stroke-color': 'light-dark(var(--dsw-alias-border-l1), var(--dsw-alias-border-l3))',
    '--dsh-scrollbar-thumb': 'var(--dsw-alias-scrollbar-bg-l2)',
    '--dsh-scrollbar-thumb-hover': 'var(--dsw-alias-scrollbar-hover-l2)',
  },
  '.cm-tooltip-autocomplete > ul': { font: 'var(--dsw-font-markdown-code-block)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    color: 'var(--dsw-alias-label-primary)',
    backgroundColor: 'var(--dsw-alias-interactive-bg-hover)',
  },
})

/**
 * Escape leaves the editor. A completion list that is shown closes first and the editor keeps the focus; a query
 * still on its way shows nothing, so it is dropped and the editor is left.
 * @param view - the editor.
 * @returns whether the key was taken.
 */
function leave(view: EditorView): boolean {
  if (completionStatus(view.state) === 'active') return closeCompletion(view)
  closeCompletion(view)
  view.contentDOM.blur()
  return true
}

/**
 * The editor's keys: Escape first, then the completion's own, the editor's usual ones, undo and redo, and Tab and
 * Shift+Tab for the indentation. The completion's keymap is placed here, below Escape, rather than left to the
 * completion itself, which puts its own Escape above every other key.
 */
const KEYS = keymap.of([
  { key: 'Escape', run: leave },
  ...completionKeymap,
  ...defaultKeymap,
  ...historyKeymap,
  indentWithTab,
])

/** What stays the same on every card: the language with its highlighting, the completion, the indentation, and the keys. */
const SETUP: Extension[] = [
  python(), syntaxHighlighting(HIGHLIGHT), autocompletion({ defaultKeymap: false }), history(), indentUnit.of(INDENT), THEME, KEYS,
]

/**
 * What changes with the card: whether the learner may write, what the editor says while it holds no code, and the
 * phrases the editor says to a screen reader, in the reader's language.
 * @param readOnly - whether the learner may write in the editor.
 * @param empty - what the editor says while it holds no code.
 * @param t - the namespace translate seat.
 * @returns the extensions.
 */
function varying(readOnly: boolean, empty: string, t: LearningT): Extension[] {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    placeholder(empty),
    EditorState.phrases.of({
      Completions: t('card.completions'),
      'Selection deleted': t('card.selectionDeleted'),
      'Control character': t('card.controlCharacter'),
    }),
  ]
}

/** Props of the code editor. */
export interface CodeEditorProps {
  /**
   * The name shown above the editor. A screen reader reads it as the editor's name, and a click on it puts the focus
   * in the editor.
   */
  readonly label: string
  /** The stylesheet class of the name. */
  readonly labelClassName: string
  /** The stylesheet class of the editor's box: its border, background, and height bounds. */
  readonly className: string
  /** The code the editor opens with, and what the card puts in it from outside. */
  readonly value: string
  /** Whether the learner may write in the editor. */
  readonly readOnly: boolean
  /** What the editor says where the code goes while it holds none. */
  readonly placeholder: string
  /** The namespace translate seat. */
  readonly t: LearningT
  /** Receives the code as the learner wrote it, on every change. */
  readonly onChange: (code: string) => void
}

/**
 * The code editor of a code card.
 * @param props - the editor's name, code, state, and writes.
 * @returns the name and the editor.
 */
export function CodeEditor(
  { label, labelClassName, className, value, readOnly, placeholder, t, onChange }: CodeEditorProps,
): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const labelId = useId()
  // The parts the card changes are replaced in place; the editor itself stays.
  const [parts] = useState(() => new Compartment())
  const [view, setView] = useState<EditorView | null>(null)
  // The editor is told of a change by a listener made once, which reads the card's latest way to write.
  const write = useRef(onChange)
  useLayoutEffect(() => { write.current = onChange }, [onChange])
  useLayoutEffect(() => {
    const element = host.current
    /* v8 ignore next -- the host is mounted before the effect that fills it can run */
    if (element === null) return
    const created = new EditorView({
      parent: element,
      state: EditorState.create({
        doc: value,
        extensions: [
          ...SETUP,
          parts.of(varying(readOnly, placeholder, t)),
          EditorView.editorAttributes.of({ class: className }),
          EditorView.contentAttributes.of({ 'aria-labelledby': labelId }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) write.current(update.state.doc.toString())
          }),
        ],
      }),
    })
    setView(created)
    return () => { created.destroy() }
  }, [])
  useLayoutEffect(() => {
    if (view === null) return
    const doc = view.state.doc.toString()
    // What the card puts in from outside replaces the code; the learner's own changes come back as they are.
    if (doc !== value) view.dispatch({ changes: { from: 0, to: doc.length, insert: value } })
  }, [view, value])
  useLayoutEffect(() => {
    if (view === null) return
    view.dispatch({ effects: parts.reconfigure(varying(readOnly, placeholder, t)) })
  }, [parts, placeholder, readOnly, t, view])
  const focus = (): void => {
    /* v8 ignore next -- the editor exists before a click can reach the name */
    if (view === null) return
    view.focus()
  }
  return (
    <>
      <label className={labelClassName} id={labelId} onClick={focus}>{label}</label>
      <div ref={host} />
    </>
  )
}
