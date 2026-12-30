/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/Menu.tsx. */
import { useId, useRef, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MenuRow, type MenuEntry } from './MenuRow.tsx'
import { useMenuDismissal } from './use-menu-dismissal.ts'
import { useMenuFocus } from './use-menu-focus.ts'
import css from './Menu.module.css'

export type { MenuEntry } from './MenuRow.tsx'

export interface MenuProps {
  readonly open: boolean
  /** The button that opens it. A menu at a point has none. */
  readonly anchor?: ReactNode
  /** Where the pointer was, for the menu of a right click. */
  readonly anchorPoint?: { readonly x: number; readonly y: number } | undefined
  readonly items: readonly MenuEntry[]
  readonly onSelect: (id: string) => void
  readonly onClose: () => void
  /** Focus the first row on opening. Otherwise the focus stays on the button until an arrow key. */
  readonly autoFocus?: boolean
  /** The side of the button it keeps to. */
  readonly align?: 'start' | 'end'
  readonly minWidthFromAnchor?: boolean
  /** On the element around the button. */
  readonly className?: string | undefined
  readonly listClassName?: string | undefined
}

function classes(...names: readonly (string | false | undefined)[]) {
  return names.filter(Boolean).join(' ')
}

/** A list of actions or choices beside a button or at a point. It is drawn in the page's body, so nothing cuts it off. */
export function Menu({ open, anchor, anchorPoint, items, onSelect, onClose, autoFocus = false, align = 'start',
  minWidthFromAnchor = false, className, listClassName }: MenuProps) {
  const root = useRef<HTMLSpanElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const anchorName = `--oa-menu-${useId().replace(/[^\w-]/gu, '')}`
  const focus = useMenuFocus({ isOpen: open, root, list, isFirstRowFocused: autoFocus, onClose })
  useMenuDismissal({ isOpen: open, root, list, onClose, giveBack: focus.giveBack })

  const isAtPoint = anchorPoint !== undefined
  const place = isAtPoint ? { position: 'fixed', left: anchorPoint.x, top: anchorPoint.y } as const : undefined

  function select(id: string) {
    onSelect(id)
    focus.giveBackIfClosed(false)
  }
  /** React passes a click in the body on to what is around the button. */
  function keepClick(event: MouseEvent) {
    event.stopPropagation()
  }
  function closeOnRightClick(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  const menu = open && <div ref={list} data-oa-menu="" style={{ positionAnchor: anchorName }}
    className={classes(css.list, align === 'end' && css.atEnd, isAtPoint && css.atPoint, minWidthFromAnchor && css.asWide, listClassName)}
    onClick={keepClick} onContextMenu={isAtPoint ? closeOnRightClick : undefined}>
    <div className={css.rows} role="menu">
      {items.map(entry => <MenuRow key={entry.id} entry={entry} onSelect={select} />)}
    </div>
  </div>

  return <span ref={root} className={classes(css.root, className)} style={{ anchorName, ...place }} onKeyDown={focus.onKeyDown}>
    {anchor}
    {menu && createPortal(menu, document.body)}
  </span>
}
