/** Compact, read-only fields and lists for recorded Tool results. */
import { CodeBlock } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { codeToolbarLabels } from '../models/primitive-labels.ts'
import css from './ToolDetails.module.css'

/** One recorded entity or receipt. */
export interface ToolDetailItem {
  title: string
  subtitle?: string
  description?: string
  badge: { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'error' }
  fields: readonly { label: string; value: string }[]
  code?: { text: string; language?: string }
}

/** Localized display data shared by the built-in detail cards. */
export interface ToolDetailsModel {
  items: readonly ToolDetailItem[]
  summary: string
  /** Header text while expanded, omitting a receipt status shown in the body. */
  expandedSummary?: string
  empty: string
  caption: string
}

interface DetailContentProps {
  t: TranslateNS<'conversation'>
}

function DetailItem({ item, t }: { item: ToolDetailItem } & DetailContentProps) {
  return (
    <li className={css.item}>
      <div className={css.heading}>
        <span className={css.text}>{item.title}</span>
        <span className={css.badge} data-tone={item.badge.tone}>{item.badge.label}</span>
      </div>
      {item.subtitle !== undefined && <div className={css.subtitle}>{item.subtitle}</div>}
      {item.description !== undefined && <p className={css.description}>{item.description}</p>}
      {item.fields.length > 0 && (
        <dl className={css.fields}>
          {item.fields.map(field => (
            <div key={field.label} className={css.field}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {item.code !== undefined && (
        <CodeBlock
          toolbarLabels={codeToolbarLabels(t)}
          className={css.code} code={item.code.text} lang={item.code.language}
          copyLabel={t('copy')} copiedLabel={t('copied')}
        />
      )}
    </li>
  )
}

/**
 * Render recorded values with copy controls.
 * @param props.model - Localized fields or list items; an empty list uses its empty label.
 * @param props.t - Conversation dictionary for shared code controls.
 * @returns The expanded detail body.
 */
export function ToolDetails({ model, t }: {
  model: ToolDetailsModel
} & DetailContentProps) {
  return (
    <div className={css.root} data-caption>
      <div className={css.caption}>{model.caption}</div>
      {model.items.length === 0 ? <p className={css.empty}>{model.empty}</p> : (
        <ul className={css.list}>
          {model.items.map((item, index) => <DetailItem key={index} item={item} t={t} />)}
        </ul>
      )}
    </div>
  )
}
