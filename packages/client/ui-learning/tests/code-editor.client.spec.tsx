// @vitest-environment jsdom
/**
 * The code card's editor: how it names itself, how it colors Python, how it hands the card what is written, how it
 * completes, undoes and is left, and how it takes the code the card puts in and the state the card leaves it in.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeEditor, type CodeEditorProps } from '../src/client/code-editor.tsx'
import { de, en } from '../src/client/locales.ts'
import { t } from './bench.client.ts'
import {
  codeOf, editorGeometry, isReadOnly, placeholderOf, selectionOf, typeLikeThePage, write,
} from './editor.client.ts'

editorGeometry()

afterEach(() => { cleanup() })

/** The props of an editor on a card the learner may write on. */
function props(patch: Partial<CodeEditorProps> = {}): CodeEditorProps {
  return {
    label: en['card.code'], labelClassName: '', className: '', value: 'print("hello")', readOnly: false,
    placeholder: en['card.codePlaceholder'], t, onChange: () => {}, ...patch,
  }
}

/** Wait longer than the editor waits, after a keystroke, before it looks for completions. */
async function completions(): Promise<void> {
  await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 200) }) })
}

/** The completion list the editor shows, when it shows one. */
function listbox(): HTMLElement {
  const list = document.querySelector<HTMLElement>('[role="listbox"]')
  if (list === null) throw new Error('no completion list')
  return list
}

describe('the code editor', () => {
  it('names itself for assistive technology, and the name puts the focus in the editor', () => {
    const view = render(<CodeEditor {...props()} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    expect(editor.getAttribute('aria-multiline')).toBe('true')
    expect(view.getByLabelText(en['card.code'])).toBe(editor)
    fireEvent.click(view.getByText(en['card.code']))
    expect(document.activeElement).toBe(editor)
  })

  it('colors Python in the palette of the Markdown code blocks, which follows the theme', () => {
    const value = 'import math\n# a comment\ndef greet(name):\n    return f"{name}" + 1.5\n    print(True, None, math.pi)\n'
    const view = render(<CodeEditor {...props({ value })} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    const spans = [...editor.querySelectorAll<HTMLSpanElement>('.cm-line span')]
    const colorOf = (text: string): string => {
      const span = spans.find(candidate => candidate.textContent === text)
      if (span === undefined) throw new Error(`no token "${text}"`)
      return getComputedStyle(span).color
    }
    expect(colorOf('import')).toBe('var(--shiki-token-keyword)')
    // Operators read as keywords do, as in the Markdown code blocks.
    expect(colorOf('+')).toBe('var(--shiki-token-keyword)')
    expect(colorOf('greet')).toBe('var(--shiki-token-function)')
    expect(colorOf('# a comment')).toBe('var(--shiki-token-comment)')
    expect(colorOf('f"')).toBe('var(--shiki-token-string-expression)')
    expect(colorOf('1.5')).toBe('var(--shiki-token-constant)')
    expect(colorOf('True')).toBe('var(--shiki-token-constant)')
    expect(colorOf('(')).toBe('var(--shiki-token-punctuation)')
    // A name, and the dot before a property, read in the editor's own color.
    expect(spans.some(span => span.textContent === 'math' || span.textContent === 'name')).toBe(false)
    expect(colorOf('.')).not.toBe('var(--shiki-token-keyword)')
  })

  it('hands the card each change at once', () => {
    const onChange = vi.fn()
    const view = render(<CodeEditor {...props({ onChange })} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    editor.focus()
    write(editor, 'print("bye")')
    expect(codeOf(editor)).toBe('print("bye")')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('print("bye")')
    expect(selectionOf(editor)).toEqual([12, 12])
  })

  it('reads what the page shows of a keystroke, as it does when the learner types', async () => {
    const onChange = vi.fn()
    const view = render(<CodeEditor {...props({ value: 'name = 1', onChange })} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    editor.focus()
    await typeLikeThePage(editor, ' + 2')
    expect(codeOf(editor)).toBe('name = 1 + 2')
    expect(onChange).toHaveBeenLastCalledWith('name = 1 + 2')
  })

  it('completes the words of the card as the learner writes, names the list in the reader\'s language, and closes it on Escape', async () => {
    // The editor's own phrases follow the reader's language, as the card's copy does.
    const german = makeTranslate(de, commonEn)
    const view = render(<CodeEditor {...props({ value: 'print(name)\n', t: german })} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    editor.focus()
    write(editor, 'print(name)\npri')
    await completions()
    const list = listbox()
    expect(list.getAttribute('aria-label')).toBe(de['card.completions'])
    const labels = [...list.querySelectorAll('.cm-completionLabel')].map(label => label.textContent)
    expect(labels).toContain('print')
    expect(labels.some(label => label?.startsWith('pri'))).toBe(true)
    fireEvent.keyDown(editor, { key: 'Escape' })
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(editor)
  })

  it('leaves the editor on Escape while a completion is still on its way, and nothing opens after it', async () => {
    const view = render(<CodeEditor {...props({ value: 'print(name)\n' })} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    editor.focus()
    write(editor, 'print(name)\npri')
    fireEvent.keyDown(editor, { key: 'Escape' })
    expect(document.activeElement).not.toBe(editor)
    await completions()
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })

  it('undoes and redoes what was written', () => {
    const view = render(<CodeEditor {...props()} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    editor.focus()
    write(editor, 'print("bye")')
    fireEvent.keyDown(editor, { key: 'z', ctrlKey: true })
    expect(codeOf(editor)).toBe('print("hello")')
    fireEvent.keyDown(editor, { key: 'y', ctrlKey: true })
    expect(codeOf(editor)).toBe('print("bye")')
  })

  it('takes the code the card puts in, and the state the card leaves it in', async () => {
    const view = render(<CodeEditor {...props()} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    expect(isReadOnly(editor)).toBe(false)
    expect(editor.getAttribute('aria-readonly')).toBeNull()
    view.rerender(<CodeEditor {...props({ value: 'print("handed in")', readOnly: true })} />)
    expect(codeOf(editor)).toBe('print("handed in")')
    expect(isReadOnly(editor)).toBe(true)
    expect(editor.getAttribute('aria-readonly')).toBe('true')
    // A read-only editor takes nothing the page puts into it.
    await typeLikeThePage(editor, ' and more')
    expect(codeOf(editor)).toBe('print("handed in")')
    fireEvent.keyDown(editor, { key: 'Escape' })
    expect(document.activeElement).not.toBe(editor)
    // The card opens the editor again with nothing in it: what it says where the code goes follows the card.
    view.rerender(<CodeEditor {...props({ value: '', readOnly: true, placeholder: 'Write here' })} />)
    expect(codeOf(editor)).toBe('')
    expect(placeholderOf(editor)).toBe('Write here')
    expect(editor.getAttribute('aria-placeholder')).toBe('Write here')
  })

  it('says where the code goes while it holds none', () => {
    const view = render(<CodeEditor {...props({ value: '' })} />)
    const editor = view.getByRole('textbox', { name: en['card.code'] })
    expect(placeholderOf(editor)).toBe(en['card.codePlaceholder'])
    expect(editor.getAttribute('aria-placeholder')).toBe(en['card.codePlaceholder'])
    write(editor, 'x = 1')
    expect(placeholderOf(editor)).toBe('')
  })
})
