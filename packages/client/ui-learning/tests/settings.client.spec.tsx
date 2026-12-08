// @vitest-environment jsdom
/** The learning data settings page and the Models page's learning row: the records taken out and put back, and the model in use. */
import { cleanup, fireEvent } from '@testing-library/react'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type { DesktopFileActions, FileSaveResult } from '@deepseek-ai/dsh-client-ui-file-actions/types'
import type { LearningExport } from '@deepseek-ai/dsh-learning/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataSettings } from '../src/client/DataSettings.tsx'
import { ModelPicker } from '../src/client/ModelPicker.tsx'
import type { Answer } from './bench.client.ts'
import { EMPTY_EXPORT, GOAL, bench, common, ok, refused, settle, show, t } from './bench.client.ts'

let created: Blob[]
let revoked: string[]
let saved: string[]

/** Stand in for the browser's file saving, which jsdom does not implement. */
function saving(): void {
  created = []
  revoked = []
  saved = []
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true, writable: true,
    value: vi.fn((blob: Blob) => { created.push(blob); return 'blob:nstep-backup' }),
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true, writable: true,
    value: vi.fn((url: string) => { revoked.push(url) }),
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download) })
}

beforeEach(saving)
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
  vi.restoreAllMocks()
})

/** A JSON file the learner picked. */
function fileOf(text: string, name = 'nstep-learning-20260601-090000.json'): File {
  return new File([text], name, { type: 'application/json' })
}

describe('the learning data settings page', () => {
  /** The page over a scripted backend. */
  function page() {
    const b = bench()
    const view = show(DataSettings, { ...common(b) })
    return { ...b, view, input: view.getByLabelText(t('data.restore')) as HTMLInputElement }
  }

  it('in a browser, hands every learning record to a download', async () => {
    const { view, learning } = page()
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe(t('data.title'))
    fireEvent.click(view.getByRole('button', { name: t('data.export') }))
    await settle()
    expect(learning.exportData).toHaveBeenCalledOnce()
    expect(await created[0]!.text()).toBe(JSON.stringify(EMPTY_EXPORT, null, 2))
    expect(saved).toEqual([expect.stringMatching(/^nstep-learning-\d{8}-\d{6}\.json$/u)])
    expect(view.getByRole('status').textContent).toBe(t('data.exported'))
  })

  it('on Desktop, asks where to keep the backup, and says it was kept', async () => {
    const save = vi.fn(async (_request: Parameters<DesktopFileActions['save']>[0]): Promise<FileSaveResult> =>
      ({ status: 'saved', path: '/Users/learner/Downloads/nstep-learning-20260601-090000.json' }))
    const b = bench({ save })
    const view = show(DataSettings, { ...common(b) })
    fireEvent.click(view.getByRole('button', { name: t('data.export') }))
    await settle()
    expect(save).toHaveBeenCalledOnce()
    const request = save.mock.calls[0]![0]
    expect(request.mode).toBe('saveAs')
    expect(request.mediaType).toBe('application/json')
    expect(request.name).toMatch(/^nstep-learning-\d{8}-\d{6}\.json$/u)
    expect(await created[0]!.text()).toBe(JSON.stringify(EMPTY_EXPORT, null, 2))
    expect(saved).toEqual([])
    expect(view.getByRole('status').textContent).toBe(t('data.saved'))
    // The address the shell read the backup from is released once it has answered.
    expect(revoked).toEqual(['blob:nstep-backup'])
  })

  it('on Desktop, says nothing when the learner puts the save away', async () => {
    const b = bench({ save: vi.fn(async (): Promise<FileSaveResult> => ({ status: 'cancelled' })) })
    const view = show(DataSettings, { ...common(b) })
    fireEvent.click(view.getByRole('button', { name: t('data.export') }))
    await settle()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('says the backup was not saved when keeping it fails', async () => {
    const b = bench({ save: vi.fn(async (): Promise<FileSaveResult> => { throw new Error('disk full') }) })
    const view = show(DataSettings, { ...common(b) })
    fireEvent.click(view.getByRole('button', { name: t('data.export') }))
    await settle()
    expect(view.queryByRole('status')).toBeNull()
    expect(view.getByRole('alert').textContent).toBe(t('data.notSaved'))
  })

  it('says nothing was saved when the records cannot be read', async () => {
    const { view, learning } = page()
    learning.exportData.mockRejectedValueOnce(new Error('读不出来'))
    fireEvent.click(view.getByRole('button', { name: t('data.export') }))
    await settle()
    expect(created).toEqual([])
    expect(view.queryByRole('status')).toBeNull()
    // The request's failure is shown until it is dismissed.
    expect(view.getByRole('alert').textContent).toContain('读不出来')
    fireEvent.click(view.getByRole('button', { name: t('dialog.close') }))
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('refuses a file that is not a learning backup', async () => {
    const { view, input, learning } = page()
    // The Restore control is the file picker's way in; choosing nothing is no request.
    fireEvent.click(view.getByRole('button', { name: t('data.restore') }))
    fireEvent.change(input)
    await settle()
    expect(view.queryByRole('alert')).toBeNull()
    expect(learning.restoreData).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { files: [fileOf('这不是 JSON', 'notes.txt')] } })
    await settle()
    expect(view.getByRole('alert').textContent).toBe(t('data.badFile'))
    for (const parsed of ['null', '[]', '{"format":"nstep-learning-backup","version":2,"goals":[]}', '{"format":"other","version":1,"goals":[],"actions":[]}']) {
      fireEvent.change(input, { target: { files: [fileOf(parsed)] } })
      await settle()
    }
    expect(learning.restoreData).not.toHaveBeenCalled()
    expect(view.getAllByRole('alert')).toHaveLength(1)
    // The control is ready for the same file again.
    expect(input.value).toBe('')
  })

  it('replaces the records with a backup’s after the learner acknowledges it', async () => {
    const { view, input, learning } = page()
    const backup = { ...EMPTY_EXPORT, goals: [GOAL] }
    // The file is read before anything is asked.
    fireEvent.change(input, { target: { files: [fileOf(JSON.stringify(backup))] } })
    expect(view.queryByText(t('data.restoreConfirmTitle'))).toBeNull()
    await settle()
    expect(view.getByText(t('data.restoreConfirmTitle'))).toBeTruthy()
    // A confirmation that is not acknowledged offers nothing to confirm.
    expect((view.getByRole('button', { name: t('data.restoreConfirm') }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(view.getByRole('button', { name: t('dialog.cancel') }))
    expect(view.queryByText(t('data.restoreConfirmTitle'))).toBeNull()
    expect(learning.restoreData).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { files: [fileOf(JSON.stringify(backup))] } })
    await settle()
    fireEvent.click(view.getByLabelText(t('data.restoreConfirmAck')))
    fireEvent.click(view.getByRole('button', { name: t('data.restoreConfirm') }))
    await settle()
    expect(learning.restoreData).toHaveBeenCalledExactlyOnceWith(backup)
    expect(view.getByRole('status').textContent).toBe(t('data.restored'))
    // A refused restore says nothing was restored.
    fireEvent.change(input, { target: { files: [fileOf(JSON.stringify(backup))] } })
    await settle()
    fireEvent.click(view.getByLabelText(t('data.restoreConfirmAck')))
    learning.restoreData.mockResolvedValueOnce(refused('learning/bad-backup', 'This file is not a learning backup this build understands.'))
    fireEvent.click(view.getByRole('button', { name: t('data.restoreConfirm') }))
    await settle()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('clears every record after the learner acknowledges it', async () => {
    const { view, learning } = page()
    fireEvent.click(view.getByRole('button', { name: t('data.clear') }))
    expect(view.getByText(t('data.clearConfirmTitle'))).toBeTruthy()
    expect(view.getByText(t('data.clearConfirmBody'))).toBeTruthy()
    fireEvent.click(view.getByLabelText(t('data.clearConfirmAck')))
    fireEvent.click(view.getByRole('button', { name: t('data.clearConfirm') }))
    await settle()
    expect(learning.clearData).toHaveBeenCalledOnce()
    expect(view.getByRole('status').textContent).toBe(t('data.cleared'))
    // A refused request leaves no success message.
    fireEvent.click(view.getByRole('button', { name: t('data.clear') }))
    fireEvent.click(view.getByLabelText(t('data.clearConfirmAck')))
    learning.clearData.mockResolvedValueOnce(refused('learning/refused', 'The backend refused.'))
    fireEvent.click(view.getByRole('button', { name: t('data.clearConfirm') }))
    await settle()
    expect(view.queryByRole('status')).toBeNull()
    // The confirmation closes from its corner too.
    fireEvent.click(view.getByRole('button', { name: t('data.clear') }))
    // The request that failed above left a notice with a close control of its own; the confirmation's comes last.
    fireEvent.click(view.getAllByRole('button', { name: t('dialog.close') }).at(-1)!)
    expect(view.queryByText(t('data.clearConfirmTitle'))).toBeNull()
  })

  it('takes no request while one is in flight', async () => {
    const { view, learning } = page()
    const held = Promise.withResolvers<Answer<LearningExport>>()
    learning.exportData.mockImplementationOnce(() => held.promise)
    fireEvent.click(view.getByRole('button', { name: t('data.export') }))
    await settle()
    for (const label of ['data.export', 'data.restore', 'data.clear']) {
      expect((view.getByRole('button', { name: t(label) }) as HTMLButtonElement).disabled, label).toBe(true)
    }
    held.resolve(ok(EMPTY_EXPORT))
    await settle()
    expect((view.getByRole('button', { name: t('data.clear') }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('the Models page’s learning row', () => {
  /** A catalog with the given default and provider groups: provider id, provider name, and models by id and name. */
  type Group = readonly [string, string, readonly (readonly [string, string])[]]
  const catalog = (defaultSelection: { provider: string; model: string }, ...groups: readonly Group[]): ModelCatalog => ({
    default: defaultSelection, routableProviders: groups.map(([id]) => id), failures: [],
    groups: groups.map(([id, name, models]) => ({ id, name, models: models.map(([model, label]) => ({ id: model, name: label })) })),
  })

  /** Render the row over scripted catalog reads, change notices, and saves. */
  function picker(first: ModelCatalog | null) {
    let heard: (() => void) | null = null
    const modelCatalog = vi.fn(async (): Promise<ModelCatalog | null> => first)
    const stop = vi.fn()
    const watchCatalog = vi.fn((listener: () => void) => { heard = listener; return stop })
    const chooseModel = vi.fn(async () => true)
    const view = show(ModelPicker, { modelCatalog, watchCatalog, chooseModel, t })
    const notice = (): void => { heard?.() }
    return { view, modelCatalog, watchCatalog, chooseModel, stop, notice }
  }

  const GLM = { provider: 'zai', model: 'glm' }
  const CATALOG = catalog(GLM, ['zai', 'Z.ai', [['glm', 'GLM'], ['glm-flash', 'GLM Flash']]], ['magpie', 'Magpie gateway', [['group', 'GLM'], ['kimi', 'Kimi']]])

  it('says the catalog is loading until it is read, then lists each provider’s models with the one in use selected', async () => {
    const { view, watchCatalog } = picker(CATALOG)
    expect(view.getByRole('status').textContent).toBe(t('model.loading'))
    await settle()
    expect(view.getByRole('heading', { level: 3 }).textContent).toBe(t('model.pickerTitle'))
    const select = view.getByRole('combobox') as HTMLSelectElement
    expect(Array.from(select.querySelectorAll('optgroup')).map(group => group.label)).toEqual(['Z.ai', 'Magpie gateway'])
    // Two providers offer a model named GLM: each says which one it is.
    expect(Array.from(select.querySelectorAll('option')).map(option => option.textContent)).toEqual(['GLM — Z.ai', 'GLM Flash', 'GLM — Magpie gateway', 'Kimi'])
    expect(select.value).toBe(JSON.stringify(['zai', 'glm']))
    expect(watchCatalog).toHaveBeenCalledOnce()
  })

  it('says the catalog could not be read', async () => {
    const { view } = picker(null)
    await settle()
    expect(view.getByText(t('model.catalogFailed'))).toBeTruthy()
    expect(view.queryByRole('combobox')).toBeNull()
  })

  it('keeps the model in use selected and named while no provider lists it', async () => {
    const { view } = picker(catalog({ provider: 'learn', model: 'learn-model' }, ['zai', 'Z.ai', [['glm', 'GLM']]]))
    await settle()
    expect(view.getByText(t('model.unlisted', { model: 'learn / learn-model' }))).toBeTruthy()
    const select = view.getByRole('combobox') as HTMLSelectElement
    expect(Array.from(select.querySelectorAll('option')).map(option => option.textContent)).toEqual(['learn / learn-model', 'GLM'])
    expect(select.value).toBe(JSON.stringify(['learn', 'learn-model']))
  })

  it('saves a choice as it is made, and reads the catalog again', async () => {
    const { view, chooseModel, modelCatalog } = picker(CATALOG)
    await settle()
    const reads = modelCatalog.mock.calls.length
    fireEvent.change(view.getByRole('combobox'), { target: { value: JSON.stringify(['magpie', 'kimi']) } })
    await settle()
    expect(chooseModel).toHaveBeenCalledExactlyOnceWith('magpie', 'kimi')
    expect(modelCatalog).toHaveBeenCalledTimes(reads + 1)
  })

  it('says when the choice could not be saved', async () => {
    const { view, chooseModel } = picker(CATALOG)
    await settle()
    chooseModel.mockResolvedValueOnce(false)
    fireEvent.change(view.getByRole('combobox'), { target: { value: JSON.stringify(['magpie', 'kimi']) } })
    await settle()
    expect(view.getByRole('alert').textContent).toBe(t('model.saveFailed'))
    // The next choice clears the failure.
    fireEvent.change(view.getByRole('combobox'), { target: { value: JSON.stringify(['magpie', 'group']) } })
    await settle()
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('reads the catalog again whenever it may have changed, until the row leaves', async () => {
    const { view, modelCatalog, notice, stop } = picker(CATALOG)
    await settle()
    const reads = modelCatalog.mock.calls.length
    notice()
    notice()
    await settle()
    expect(modelCatalog).toHaveBeenCalledTimes(reads + 2)
    view.unmount()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('takes no notice of a read that lands after the row left', async () => {
    const entered = Promise.withResolvers<undefined>()
    const held = Promise.withResolvers<ModelCatalog>()
    const modelCatalog = vi.fn((): Promise<ModelCatalog | null> => { entered.resolve(undefined); return held.promise })
    const stop = vi.fn()
    const view = show(ModelPicker, { modelCatalog, watchCatalog: vi.fn(() => stop), chooseModel: vi.fn(async () => true), t })
    await entered.promise
    view.unmount()
    held.resolve(CATALOG)
    await settle()
    expect(stop).toHaveBeenCalledOnce()
  })
})
