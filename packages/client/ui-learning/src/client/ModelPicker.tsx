/**
 * The Models page's last row: which model every next-step decision and every new learning
 * conversation uses. The list is the live model catalog, one group per provider; a choice is
 * saved as it is made. A provider offers no model until its key is stored, so the row follows
 * credential changes, and the model in use stays selected and named while no provider lists it.
 */
import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
// Type-only: the model catalog's wire types.
import type { ModelCatalog, ModelCatalogModel, ModelProviderGroup } from '@deepseek-ai/dsh-api-session-controller/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the Models page's footer seat.
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningModelInjected } from './face.ts'
import { Working } from './parts.tsx'
import css from './ModelPicker.module.css'

/** Full props of the model row. */
export type ModelPickerProps = PropsRuntime<'settings.models.footer'> & PropsLocale<'learning'> & InjectFace<LearningModelInjected>

/** One choice as an option's value; a provider or a model id may contain any character but a line break. */
const keyOf = (provider: string, model: string): string => JSON.stringify([provider, model])

/**
 * Name a model in the list: by its own name, or followed by its provider when two providers offer a
 * model of that name, so the closed control still says which one is in use.
 * @param catalog - the live catalog.
 * @returns the name of one provider's one model.
 */
function labelerOf(catalog: ModelCatalog): (group: ModelProviderGroup, model: ModelCatalogModel) => string {
  const named = new Set<string>()
  const shared = new Set<string>()
  for (const group of catalog.groups) {
    for (const model of group.models) {
      if (named.has(model.name)) shared.add(model.name)
      named.add(model.name)
    }
  }
  return (group, model) => shared.has(model.name) ? `${model.name} — ${group.name}` : model.name
}

/**
 * Read an option's value back.
 * @param key - the value {@link keyOf} wrote.
 * @returns the provider and the model id.
 */
function choiceOf(key: string): { provider: string; model: string } {
  const [provider, model] = JSON.parse(key) as [string, string]
  return { provider, model }
}

/**
 * Render the row that chooses the learning model.
 * @param props - the catalog read, its change notices, the save, and copy.
 * @returns the row, a reading line, or a failure line.
 */
export function ModelPicker({ modelCatalog, watchCatalog, chooseModel, t }: ModelPickerProps): ReactNode {
  const titleId = useId()
  // `undefined` while the catalog is being read; `null` when it could not be.
  const [catalog, setCatalog] = useState<ModelCatalog | null | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  useEffect(() => {
    let live = true
    const read = (): void => {
      void modelCatalog().then((value) => { if (live) setCatalog(value) })
    }
    read()
    const stop = watchCatalog(read)
    return () => {
      live = false
      stop()
    }
  }, [modelCatalog, watchCatalog])

  if (catalog === undefined) return <div className={css.row}><Working text={t('model.loading')} /></div>
  if (catalog === null) return <p className={css.error}>{t('model.catalogFailed')}</p>

  const label = labelerOf(catalog)
  const inUse = keyOf(catalog.default.provider, catalog.default.model)
  const inUseName = `${catalog.default.provider} / ${catalog.default.model}`
  const listed = catalog.groups.some(group => group.id === catalog.default.provider
    && group.models.some(model => model.id === catalog.default.model))
  const choose = async (key: string): Promise<void> => {
    setSaving(true)
    setSaveFailed(false)
    const saved = await chooseModel(choiceOf(key).provider, choiceOf(key).model)
    if (!saved) setSaveFailed(true)
    setCatalog(await modelCatalog())
    setSaving(false)
  }

  return (
    <section className={css.row} aria-labelledby={titleId}>
      <div className={css.text}>
        <h3 className={css.title} id={titleId}>{t('model.pickerTitle')}</h3>
        <p className={css.body}>{t('model.pickerBody')}</p>
        {!listed && <p className={css.body}>{t('model.unlisted', { model: inUseName })}</p>}
        {saveFailed && <p className={css.error} role="alert">{t('model.saveFailed')}</p>}
      </div>
      <select
        className={css.select}
        aria-labelledby={titleId}
        aria-busy={saving}
        value={inUse}
        disabled={saving}
        onChange={(event) => { void choose(event.target.value) }}
      >
        {!listed && <option value={inUse}>{inUseName}</option>}
        {catalog.groups.map(group => (
          <optgroup key={group.id} label={group.name}>
            {group.models.map(model => (
              <option key={model.id} value={keyOf(group.id, model.id)}>{label(group, model)}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </section>
  )
}
