/**
 * The product's mark and name in the sidebar's brand row. The mark is the product's own artwork
 * (see `docs/nstep/DESIGN.md`): an ink tile with a paper `n` whose right leg is amber.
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
      {/* The mark is drawn, not typed: it is the product's artwork, not copy. Its three colors are the
          brand's own and do not follow the theme. */}
      <svg className={css.markGlyph} viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
        <rect width="1024" height="1024" rx="233.472" fill="#1C2230" />
        <path d="M292 682V407Q292 332 367 332H582V482H442V682Z" fill="#F5F3EC" />
        <path d="M582 332H657Q732 332 732 407V682H582Z" fill="#F5B544" />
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
