/**
 * The open source licenses settings page: the license the product is under, and the notices of the third-party
 * software it depends on, each as the repository keeps it. The notices are Markdown whose links lead to files of
 * the repository, which a running product has no page for: both documents are shown as plain text, verbatim.
 */
import { useId } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the settings shell's `settings.section` slot and its owner share.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import cards from './DataSettings.module.css'
import css from './LicenseSettings.module.css'
import { LICENSE_DOCUMENT, NOTICES_DOCUMENT } from './locales/license-documents.ts'

/** Full props of the open source licenses settings page. */
export type LicenseSettingsProps = PropsRuntime<'settings.section'> & PropsLocale<'learning'>

/**
 * One of the two documents, under its name.
 * @param props.id - the name's id, for the card to be named by.
 * @param props.name - what the document is.
 * @param props.text - the document as the repository keeps it.
 * @returns the card: the document's name, and the document itself.
 */
function DocumentCard({ id, name, text }: { id: string; name: string; text: string }): ReactNode {
  return (
    <section className={cards.card} aria-labelledby={id}>
      <div className={cards.cardHeader}>
        <h3 className={cards.cardTitle} id={id}>{name}</h3>
      </div>
      <pre className={css.document}>{text}</pre>
    </section>
  )
}

/**
 * Render the open source licenses settings page.
 * @param props - the settings runtime share and the copy.
 * @returns the page.
 */
export function LicenseSettings({ t }: LicenseSettingsProps): ReactNode {
  const titleId = useId()
  const licenseId = useId()
  const noticesId = useId()
  return (
    <section className={cards.section} aria-labelledby={titleId}>
      <h2 className={cards.title} id={titleId}>{t('licenses.title')}</h2>
      <p className={cards.intro}>{t('licenses.intro')}</p>
      <DocumentCard id={licenseId} name={t('licenses.ownTitle')} text={LICENSE_DOCUMENT} />
      <DocumentCard id={noticesId} name={t('licenses.noticesTitle')} text={NOTICES_DOCUMENT} />
    </section>
  )
}
