/**
 * The product's mark and name in the sidebar's brand row. A plain letter on the brand color: the
 * learning product carries no artwork of its own.
 */
import type { CSSProperties, ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar shell's brand slots and their owner share.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import css from './Brand.module.css'

/** Full props of the brand mark: the size the sidebar asks for, and copy. */
export type LearningBrandMarkProps = { size: number } & PropsLocale<'learning'>

/**
 * Render the mark at the size the sidebar asks for.
 * @param props.size - requested square edge in pixels.
 * @param props.t - the namespace translate seat.
 * @returns the mark.
 */
export function LearningBrandMark({ size, t }: LearningBrandMarkProps): ReactNode {
  return (
    <span
      className={css.mark}
      style={{ '--mark-size': `${size}px` } as CSSProperties}
      role="img"
      aria-label={t('brand.name')}
    >
      {/* The mark is drawn, not typed: it is the product's glyph, not copy. */}
      <svg className={css.markGlyph} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M4 12.5V3.5l8 9V3.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

/**
 * Render the product's name beside its mark.
 * @param props.t - the namespace translate seat.
 * @returns the name.
 */
export function LearningBrandName({ t }: PropsLocale<'learning'>): ReactNode {
  return <span className={css.name}>{t('brand.name')}</span>
}
