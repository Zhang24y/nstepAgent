/**
 * The code editor of a code card as the specs drive it. The editor is a CodeMirror editor: its code lives in its
 * state, which the page reaches through the editor behind its editable area. The editor lays its text out through
 * the rectangles of a selection, which jsdom does not measure: a spec that shows a code card calls
 * {@link editorGeometry} once at the top, and for that spec the editor measures no rectangles, as a page does
 * before its first layout.
 */
import { EditorView } from '@codemirror/view'
import { act } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import { en } from '../src/client/locales.ts'

/**
 * Let the editor measure no text for the specs of one file: jsdom's ranges have no rectangles.
 */
export function editorGeometry(): void {
  beforeEach(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  })
  afterEach(() => { Reflect.deleteProperty(Range.prototype, 'getClientRects') })
}

/**
 * The name of the editor, as the page shows it.
 */
export function codeName(): string {
  return en['card.code']
}

/**
 * The editor behind its editable area.
 * @param editor - the editable area, or anything holding it.
 * @returns the editor view.
 */
export function editorView(editor: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(editor)
  if (view === null) throw new Error('no editor behind the code area')
  return view
}

/**
 * What the editor holds.
 * @param editor - the editable area.
 * @returns the code, line by line.
 */
export function codeOf(editor: HTMLElement): string {
  return editorView(editor).state.doc.toString()
}

/**
 * Whether the editor takes no input, as a card handed in or a card a newer card passed leaves it.
 * @param editor - the editable area.
 * @returns whether the page makes the area read-only.
 */
export function isReadOnly(editor: HTMLElement): boolean {
  return editor.getAttribute('contenteditable') !== 'true'
}

/**
 * What the editor says where the code goes while it holds none.
 * @param editor - the editable area.
 * @returns the placeholder, or nothing when the editor holds code.
 */
export function placeholderOf(editor: HTMLElement): string {
  return editor.querySelector('.cm-placeholder')?.textContent ?? ''
}

/**
 * Where the editor's selection starts and ends.
 * @param editor - the editable area.
 * @returns the two positions, from first to last.
 */
export function selectionOf(editor: HTMLElement): [number, number] {
  const { from, to } = editorView(editor).state.selection.main
  return [from, to]
}

/**
 * Put the caret, or a selection, in the editor, as a click or the arrow keys do.
 * @param editor - the editable area.
 * @param from - where the selection starts.
 * @param to - where the selection ends; the start when left out, for a caret.
 */
export function select(editor: HTMLElement, from: number, to = from): void {
  act(() => { editorView(editor).dispatch({ selection: { anchor: from, head: to }, scrollIntoView: false }) })
}

/**
 * Replace the code with what the learner writes, as typing it out does: the change reaches the card at once and the
 * caret ends after the code.
 * @param editor - the editable area.
 * @param code - what the learner wrote.
 */
export function write(editor: HTMLElement, code: string): void {
  act(() => {
    const view = editorView(editor)
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: code },
      selection: { anchor: code.length },
      scrollIntoView: true,
      userEvent: 'input.type',
    })
  })
}

/**
 * The editor's next frame.
 * @returns a promise that resolves when the page has drawn once more.
 */
function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => { requestAnimationFrame(() => { resolve() }) })
}

/**
 * Type at the caret through the page itself, as a keyboard does: the browser puts the text at the end of the last
 * line, and the editor reads the change from the page. The editor reads the page from its first frame with the
 * focus on, so the change waits for that frame, and for the frame in which the editor reads it.
 * @param editor - the editable area.
 * @param text - what is typed.
 */
export async function typeLikeThePage(editor: HTMLElement, text: string): Promise<void> {
  await act(async () => { await nextFrame() })
  await act(async () => {
    const lines = editor.querySelectorAll('.cm-line')
    lines.item(lines.length - 1).append(document.createTextNode(text))
    await nextFrame()
  })
}
