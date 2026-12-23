import type { ReactNode } from 'react'
import css from './FlowDivider.module.css'

/** One line across the transcript that says what changed from here on. */
export interface FlowDividerProps {
  readonly icon: ReactNode
  readonly label: string
  /** What can be done about it, a button beside the words. */
  readonly action?: ReactNode
}

/**
 * Render a hairline split by a centered caption.
 * @param props - the caption and its optional action.
 * @returns the divider; a group instead of a separator when it holds an action.
 */
export function FlowDivider({ icon, label, action }: FlowDividerProps) {
  const hasAction = action !== undefined && action !== null
  return (
    <div className={css.row} role={hasAction ? 'group' : 'separator'} aria-label={label} data-flow-divider="">
      <span className={css.line} aria-hidden />
      <span className={css.caption}>
        <span className={css.icon} aria-hidden>{icon}</span>
        <span className={css.label}>{label}</span>
        {hasAction && <span className={css.action}>{action}</span>}
      </span>
      <span className={css.line} aria-hidden />
    </div>
  )
}
