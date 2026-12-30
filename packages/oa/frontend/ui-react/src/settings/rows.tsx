/** A row of a settings page: a name, what is said under it, and the control at its end. */
import type { ReactNode } from 'react'
import { Icon } from '../Icon.tsx'
import css from './SettingsParts.module.css'

interface SettingsRowProps {
  /** A picture before the name, 48 px wide. Such a row stands a little higher. */
  readonly picture?: ReactNode
  readonly name: string
  /** One sentence under the name, there for as long as the row is. */
  readonly description?: ReactNode
  /** Unique on the page. A search leads to the row by it. */
  readonly anchor?: string
  /** How wide the end of the row is: 192 px for a control, or 280 px for a link or a sentence with a button. */
  readonly columns?: 'control' | 'wide'
  /** The whole row goes to the next page. */
  readonly onOpen?: () => void
  /** The control at the end of the row. */
  readonly children?: ReactNode
}

/** The attribute a row's `anchor` is found by. */
export const SETTINGS_ROW_ANCHOR = 'data-oa-settings-item'

export function SettingsRow({ picture, name, description, anchor, columns = 'control', onOpen, children }: SettingsRowProps) {
  return <li className={css.row} data-columns={columns} data-picture={picture === undefined ? undefined : ''} {...{ [SETTINGS_ROW_ANCHOR]: anchor }}>
    {picture}
    <div className={css.words}>
      <div className={css.name}>
        {onOpen ? <button type="button" className={css.open} onClick={onOpen}>{name}</button> : <span>{name}</span>}
      </div>
      {description !== undefined && <p className={css.description}>{description}</p>}
    </div>
    <div className={css.control}>
      {children}
      {onOpen && <Icon name="lucide/chevron-right" size={14} />}
    </div>
  </li>
}
