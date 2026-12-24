/** A row of a settings page: a name, what is said under it, and the control at its end. */
import { useCallback, useState, type MouseEvent, type ReactNode } from 'react'
import { Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './SettingsParts.module.css'

/** Marks an element with `data-*` attributes, for its page to find it again. */
export type DataMarks = Readonly<Record<`data-${string}`, string | undefined>>

/** A line that comes and goes under the name of a row of its own width (`columns: 'own'`), which stays as high as it was. */
export interface SettingsRowNote {
  readonly text: string
  /** Plain help, something to look at, or something that went wrong. */
  readonly tone: 'hint' | 'warn' | 'bad'
  /** What can be done about it, after the text. */
  readonly action?: ReactNode
}

/** Gives the default back; `label` says what that is. */
export interface SettingsRestore {
  readonly label: string
  readonly run: () => void
  /** Offered only by the menu of the row, whose description has a button of its own for it. */
  readonly isInMenuOnly?: boolean
}

/** One setting. */
export interface SettingsRowProps {
  /** A picture before the name, 48 px wide; such a row stands a little higher. */
  readonly picture?: ReactNode
  readonly name: string
  /** One sentence under the name, there for as long as the row is; buttons in it are `SettingsTextButton`s. */
  readonly description?: ReactNode
  /** A smaller line under the description. */
  readonly detail?: ReactNode
  readonly note?: SettingsRowNote | undefined
  /** Unique on the page: `ctx.settingsPanel.open(page, anchor)` scrolls to the row and lights it up. */
  readonly anchor?: string | undefined
  /** The control shows a value that comes from elsewhere, and is drawn one shade lighter. */
  readonly isInherited?: boolean
  /** Given while the setting differs from its default. */
  readonly restore?: SettingsRestore | undefined
  /** `active` while the row takes what the user does now, `asked` while another row asks for something of it. */
  readonly state?: 'active' | 'asked' | undefined
  /**
   * How wide the end of the row is: one width for every control (192 px, the default), `wide` for a link or a sentence
   * with a button (280 px), or `own`, as wide as what stands there.
   */
  readonly columns?: 'control' | 'wide' | 'own'
  /** The whole row goes to the next page; the control is then only read, before an arrow. */
  readonly onOpen?: (() => void) | undefined
  /** The control at the end of the row. */
  readonly children?: ReactNode
  readonly marks?: DataMarks
}

/** The attribute a row's `anchor` is found by. */
export const SETTINGS_ROW_ANCHOR = 'data-oa-settings-item'

interface Point {
  readonly x: number
  readonly y: number
}

/** The menu of a row that differs from its default. */
function RestoreMenu({ restore, at, onClose }: { readonly restore: SettingsRestore; readonly at: Point; readonly onClose: () => void }) {
  const pick = useCallback((): void => {
    onClose()
    restore.run()
  }, [restore, onClose])
  return <Menu open portal contextual autoFocus anchor={null} anchorPoint={at} listClassName={css.menu}
    items={[{ id: 'restore', label: restore.label }]} onSelect={pick} onClose={onClose} />
}

/**
 * Draw a row.
 * @param props - what the row says, its control and what a press on it does.
 * @returns the row.
 */
export function SettingsRow({ picture, name, description, detail, anchor, isInherited = false, note, restore, state, columns = 'control', onOpen, children, marks }: SettingsRowProps) {
  const [menuAt, setMenuAt] = useState<Point>()
  const closeMenu = useCallback((): void => { setMenuAt(undefined) }, [])
  const openMenu = (event: MouseEvent): void => {
    if (restore === undefined) return
    event.preventDefault()
    setMenuAt({ x: event.clientX, y: event.clientY })
  }
  return <li className={css.row} data-columns={columns} data-modified={restore === undefined || restore.isInMenuOnly === true ? undefined : ''} data-state={state}
    data-picture={picture === undefined ? undefined : ''} data-inherited={isInherited ? '' : undefined}
    {...{ [SETTINGS_ROW_ANCHOR]: anchor }} onContextMenu={openMenu} {...marks}>
    {picture}
    <div className={css.words}>
      <div className={css.name}>
        {onOpen === undefined ? <span>{name}</span> : <button type="button" className={css.open} onClick={onOpen}>{name}</button>}
        {restore !== undefined && restore.isInMenuOnly !== true && <Tooltip label={restore.label}>
          <button type="button" className={css.restore} aria-label={restore.label} onClick={restore.run}>
            <Icon name="general/undo" size={14} />
          </button>
        </Tooltip>}
      </div>
      {description !== undefined && <p className={css.description}>{description}</p>}
      {detail !== undefined && <p className={css.detail}>{detail}</p>}
      {note !== undefined && <p className={css.note} data-tone={note.tone} role="status">{note.text}{note.action}</p>}
    </div>
    <div className={css.control}>
      {children}
      {onOpen !== undefined && <Icon name="lucide/chevron-right" size={14} />}
    </div>
    {restore !== undefined && menuAt !== undefined && <RestoreMenu restore={restore} at={menuAt} onClose={closeMenu} />}
  </li>
}
