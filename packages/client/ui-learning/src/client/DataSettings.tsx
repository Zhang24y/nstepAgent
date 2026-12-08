/**
 * The learning data settings page: export every learning record to a backup file, replace them
 * with a backup's contents, or clear them. Replacing and clearing ask for an explicit
 * acknowledgement first; the backend keeps a copy of the database beside itself either way.
 */
import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, RiskConfirmation } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the settings shell's `settings.section` slot and its owner share.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the SlotRegistry service merge and the inject face derivation.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the locale plugin's Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LearningExport } from '@deepseek-ai/dsh-learning/types'
import type { LearningInjected } from './face.ts'
import { Notice } from './parts.tsx'
import css from './DataSettings.module.css'

/** Full props of the learning data settings page. */
export type DataSettingsProps = PropsRuntime<'settings.section'> & PropsLocale<'learning'> & InjectFace<LearningInjected>

/** Which destructive action waits for its acknowledgement. */
type Confirmation = 'restore' | 'clear'

/** What the backup file is named after: the date and time the learner's clock shows. */
function stamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * Tell a learning backup from any other JSON.
 * @param value - a parsed file.
 * @returns whether the backend accepts it.
 */
function isBackup(value: unknown): value is LearningExport {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return record.format === 'nstep-learning-backup' && record.version === 1
    && Array.isArray(record.goals) && Array.isArray(record.actions)
}

/**
 * Render the learning data settings page.
 * @param props - the settings runtime share, copy, and the injected learning callbacks.
 * @returns the page.
 */
export function DataSettings(
  { useLearning, t, dismissNotice, exportData, saveBackup, restoreData, clearData }: DataSettingsProps,
): ReactNode {
  const titleId = useId()
  const notice = useLearning(view => view.notice)
  const busy = useLearning(view => view.pending > 0)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<Confirmation | null>(null)
  const [backup, setBackup] = useState<LearningExport | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const report = (ok: boolean, text: string): void => {
    setFileError(null)
    setFeedback(ok ? text : null)
  }
  const onExport = async (): Promise<void> => {
    setFileError(null)
    setFeedback(null)
    const data = await exportData()
    if (data === null) return
    try {
      const outcome = await saveBackup(`nstep-learning-${stamp()}.json`, data)
      // A save the learner dismissed kept nothing: the page says so by saying nothing.
      if (outcome !== 'cancelled') setFeedback(t(outcome === 'saved' ? 'data.saved' : 'data.exported'))
    } catch (_error: unknown) {
      setFileError(t('data.notSaved'))
    }
  }
  const onFile = async (input: HTMLInputElement): Promise<void> => {
    const file = input.files?.[0]
    input.value = ''
    if (file === undefined) return
    setFileError(null)
    setFeedback(null)
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text())
    } catch (_error: unknown) {
      // A file that is not JSON is not a backup either way.
      setFileError(t('data.badFile'))
      return
    }
    if (!isBackup(parsed)) {
      setFileError(t('data.badFile'))
      return
    }
    setBackup(parsed)
    setAcknowledged(false)
    setConfirming('restore')
  }
  const onConfirm = async (): Promise<void> => {
    const which = confirming
    setConfirming(null)
    if (which === 'restore' && backup !== null) report(await restoreData(backup), t('data.restored'))
    if (which === 'clear') report(await clearData(), t('data.cleared'))
  }

  return (
    <section className={css.section} aria-labelledby={titleId}>
      <h2 className={css.title} id={titleId}>{t('data.title')}</h2>
      <p className={css.intro}>{t('data.intro')}</p>
      {notice !== null && (
        <Notice
          message={t('notice.failed')}
          detail={t('notice.detail', { message: notice.message })}
          onDismiss={dismissNotice}
          dismissLabel={t('dialog.close')}
        />
      )}
      {fileError !== null && <p className={css.error} role="alert">{fileError}</p>}
      {feedback !== null && <p className={css.feedback} role="status">{feedback}</p>}
      <section className={css.card} aria-label={t('data.exportTitle')}>
        <div className={css.cardHeader}>
          <h3 className={css.cardTitle}>{t('data.exportTitle')}</h3>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { void onExport() }}>{t('data.export')}</Button>
        </div>
        <p className={css.cardBody}>{t('data.exportBody')}</p>
      </section>
      <section className={css.card} aria-label={t('data.restoreTitle')}>
        <div className={css.cardHeader}>
          <h3 className={css.cardTitle}>{t('data.restoreTitle')}</h3>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { fileInput.current?.click() }}>
            {t('data.restore')}
          </Button>
        </div>
        <p className={css.cardBody}>{t('data.restoreBody')}</p>
        <input
          ref={fileInput}
          className={css.file}
          type="file"
          accept="application/json,.json"
          aria-label={t('data.restore')}
          onChange={(event) => { void onFile(event.currentTarget) }}
        />
      </section>
      <section className={css.card} aria-label={t('data.clearTitle')}>
        <div className={css.cardHeader}>
          <h3 className={css.cardTitle}>{t('data.clearTitle')}</h3>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { setAcknowledged(false); setConfirming('clear') }}>
            {t('data.clear')}
          </Button>
        </div>
        <p className={css.cardBody}>{t('data.clearBody')}</p>
      </section>
      <RiskConfirmation
        open={confirming !== null}
        title={confirming === 'clear' ? t('data.clearConfirmTitle') : t('data.restoreConfirmTitle')}
        description={confirming === 'clear' ? t('data.clearConfirmBody') : t('data.restoreConfirmBody')}
        acknowledgeLabel={confirming === 'clear' ? t('data.clearConfirmAck') : t('data.restoreConfirmAck')}
        cancelLabel={t('dialog.cancel')}
        closeLabel={t('dialog.close')}
        confirmLabel={confirming === 'clear' ? t('data.clearConfirm') : t('data.restoreConfirm')}
        acknowledged={acknowledged}
        disabled={busy}
        onAcknowledgedChange={setAcknowledged}
        onCancel={() => { setConfirming(null) }}
        onConfirm={() => { void onConfirm() }}
      />
    </section>
  )
}
