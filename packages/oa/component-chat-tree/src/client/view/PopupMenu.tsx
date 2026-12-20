/**
 * v1's popup menu (v1's packages/ui/src/popup-menu.tsx), the menu every row's right click and 「⋯」
 * open (对话规格 3.5): at least 230 wide, an item 27 high, on the right a value, the keys, a letter and a submenu's ›.
 * While open it holds the keyboard: ↑↓ walk, → opens a submenu and ← leaves it, ↩ picks, an item's letter picks it,
 * Esc closes one level; a press outside closes it. Each panel is a manual popover, so it draws in the top layer,
 * placed in the window and unscaled by the card's zoom, and still takes the v1 colour table from the tree around it.
 * @module
 */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject,
} from 'react'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './popup-menu.module.css'

/** One entry of a menu: an item, or the line parting two groups. */
export type PopupMenuEntry =
  | { readonly kind: 'legacy'; readonly id: string; readonly content: ReactNode }
  | { readonly kind: 'separator'; readonly id: string }
  | PopupMenuItem

export interface PopupMenuItem {
  readonly kind: 'item'
  readonly plugin?: boolean
  readonly id: string
  readonly label: string
  /** A value on the right: what 「拷贝 ▸」 would copy, how many there are. */
  readonly hint?: string | undefined
  /** The effective keys, already written for display (⌘⌫). */
  readonly keys?: string | undefined
  /** Pressed while the menu is open, it picks this item. */
  readonly letter?: string | undefined
  readonly isDisabled?: boolean | undefined
  /** A checkable item: given, it says whether it is checked. */
  readonly isChecked?: boolean | undefined
  /** Given, picking the item opens it. */
  readonly submenu?: readonly PopupMenuEntry[] | undefined
  readonly preference?: 'group' | 'sort' | undefined
}

interface Point {
  readonly x: number
  readonly y: number
}

/** One panel: the root menu, or a submenu an item opened beside the panel it is in. */
interface Panel {
  readonly minWidth?: number
  readonly label: string
  readonly entries: readonly PopupMenuEntry[]
  readonly anchor: Point
  readonly beside?: DOMRect | undefined
}

const SUBMENU_ARROW = '›'
const CHECK_MARK = '✓'
/** Kept clear of the window's edges (v1 EDGE_MARGIN). */
const EDGE_MARGIN_PX = 6
/** A submenu overlaps the panel it opens from by this much (v1 SUBMENU_OVERLAP). */
const SUBMENU_OVERLAP_PX = 4
/** Minimum widths and horizontal separation in 对话树目录 05, 14, 17 and 17b. */
const MENU_WIDTH_PX = { row: 230, display: 200, search: 250, sort: 180, group: 160 } as const
const DISPLAY_SUBMENU_GAP_PX = 6

type KeyAction = 'previous' | 'next' | 'back' | 'pick' | 'enterSubmenu' | 'leaveSubmenu'

const KEY_ACTIONS: Readonly<Record<string, KeyAction>> = {
  ArrowUp: 'previous',
  ArrowDown: 'next',
  Escape: 'back',
  Enter: 'pick',
  ArrowRight: 'enterSubmenu',
  ArrowLeft: 'leaveSubmenu',
}

interface PanelActions {
  readonly onPick: (item: PopupMenuItem, element: HTMLElement) => void
  readonly onHover: (item: PopupMenuItem, element: HTMLElement) => void
  readonly onBack: () => void
  readonly canGoLeft: boolean
}

function isSelectable(entry: PopupMenuEntry): entry is PopupMenuItem {
  return entry.kind === 'item' && entry.isDisabled !== true
}

/** A panel's top-left in the window: on its anchor, moved back inside; a submenu without room on the right goes left. */
function placeOf(panel: Panel, menu: HTMLElement): { readonly left: number; readonly top: number } {
  const maxLeft = window.innerWidth - menu.offsetWidth - EDGE_MARGIN_PX
  const maxTop = window.innerHeight - menu.offsetHeight - EDGE_MARGIN_PX
  const { beside } = panel
  const left = beside !== undefined && panel.anchor.x > maxLeft
    ? beside.left - menu.offsetWidth + SUBMENU_OVERLAP_PX
    : Math.min(panel.anchor.x, maxLeft)
  return {
    left: Math.max(EDGE_MARGIN_PX, left),
    top: Math.max(EDGE_MARGIN_PX, Math.min(panel.anchor.y, maxTop)),
  }
}

function itemElementIn(menu: HTMLElement, item: PopupMenuItem | undefined): HTMLElement | null {
  if (item === undefined) return null
  return menu.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(item.id)}"]`)
}

/** A letter pressed with the menu open: one visible character, no ⌘, Ctrl or ⌥, either case. */
function letterOf(event: KeyboardEvent<HTMLElement>): string | undefined {
  const isSingleCharacter = event.key.length === 1 && event.key.trim() !== ''
  const hasModifier = event.metaKey || event.ctrlKey || event.altKey
  return !hasModifier && isSingleCharacter ? event.key.toUpperCase() : undefined
}

/** A right click on an open menu brings up no other menu. */
function keepSystemMenuAway(event: MouseEvent): void {
  event.preventDefault()
}

/** A panel's keys: none of them goes on to the tree under it. */
function panelKeyHandler(
  items: readonly PopupMenuItem[],
  hot: { readonly id: string | undefined; readonly set: (id: string | undefined) => void },
  actions: PanelActions,
): (event: KeyboardEvent<HTMLElement>) => void {
  return (event) => {
    event.preventDefault()
    event.stopPropagation()
    const menu = event.currentTarget
    const pick = (item: PopupMenuItem | undefined): void => {
      const element = itemElementIn(menu, item)
      if (item === undefined || element === null) return
      hot.set(item.id)
      actions.onPick(item, element)
    }
    const hotIndex = items.findIndex(item => item.id === hot.id)
    const hotItem = items[hotIndex]
    const step = (delta: number): void => {
      const next = items[(hotIndex + delta + items.length) % items.length]
      hot.set(next?.id)
      itemElementIn(menu, next)?.scrollIntoView({ block: 'nearest' })
    }
    const runs: Readonly<Record<KeyAction, () => void>> = {
      previous: () => { step(-1) },
      next: () => { step(1) },
      back: actions.onBack,
      pick: () => { pick(hotItem) },
      enterSubmenu: () => { pick(hotItem?.submenu === undefined ? undefined : hotItem) },
      leaveSubmenu: () => { if (actions.canGoLeft) actions.onBack() },
    }
    const action = KEY_ACTIONS[event.key]
    if (action !== undefined) {
      runs[action]()
      return
    }
    const letter = letterOf(event)
    if (letter !== undefined) pick(items.find(item => item.letter?.toUpperCase() === letter))
  }
}

/** Whether any item takes the check column: then every item keeps it, so the words line up. */
function hasChecks(entries: readonly PopupMenuEntry[]): boolean {
  return entries.some(entry => entry.kind === 'item' && entry.isChecked !== undefined)
}

function ItemButton({ item, isHot, isChecks, isOpen, onHover, onPick }: {
  readonly item: PopupMenuItem
  readonly isHot: boolean
  readonly isChecks: boolean
  readonly isOpen: boolean
  readonly onHover: (item: PopupMenuItem, element: HTMLElement) => void
  readonly onPick: (item: PopupMenuItem, element: HTMLElement) => void
}) {
  const hasSubmenu = item.submenu !== undefined
  const checkMark = item.isChecked === true ? CHECK_MARK : null
  return (
    <button
      type="button"
      role={item.isChecked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={item.isChecked}
      aria-disabled={item.isDisabled === true}
      aria-haspopup={hasSubmenu ? 'menu' : undefined}
      aria-expanded={hasSubmenu ? isOpen : undefined}
      className={css.item}
      data-item-id={item.id}
      data-plugin={item.plugin}
      data-hot={isHot}
      tabIndex={-1}
      onPointerEnter={(event) => { onHover(item, event.currentTarget) }}
      onClick={(event) => { onPick(item, event.currentTarget) }}
    >
      {isChecks ? <span className={css.check} aria-hidden>{checkMark}</span> : null}
      <span className={css.label}>{item.label}</span>
      {item.hint === undefined ? null : <span className={css.hint}>{item.hint}</span>}
      {item.keys === undefined ? null : <span className={css.keys}>{item.keys}</span>}
      {item.letter === undefined ? null : <span className={css.letter}>{item.letter}</span>}
      {hasSubmenu ? <span className={css.arrow} aria-hidden>{SUBMENU_ARROW}</span> : null}
    </button>
  )
}

function MenuPanel({ panel, isTopmost, openItemId, actions }: {
  readonly panel: Panel
  readonly isTopmost: boolean
  readonly openItemId: string | undefined
  readonly actions: PanelActions
}) {
  const ref = useRef<HTMLDivElement>(null)
  const items = panel.entries.filter(isSelectable)
  const [hotId, setHotId] = useState(items[0]?.id)
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number }>()
  useLayoutEffect(() => {
    const menu = ref.current
    if (menu === null) return
    if (!menu.matches(':popover-open')) menu.showPopover()
    setPosition(placeOf(panel, menu))
  }, [panel])
  const ready = position !== undefined
  useLayoutEffect(() => {
    if (ready && isTopmost) ref.current?.focus({ preventScroll: true })
  }, [isTopmost, ready])
  const isChecks = hasChecks(panel.entries)
  const hover = useCallback((item: PopupMenuItem, element: HTMLElement): void => {
    setHotId(current => item.isDisabled === true ? current : item.id)
    actions.onHover(item, element)
  }, [actions])
  return (
    <MenuSurface
      ref={ref}
      role="menu"
      aria-label={panel.label}
      tabIndex={-1}
      popover="manual"
      className={`${V1_TOKENS_CLASS} ${css.menu}`}
      style={{ minWidth: panel.minWidth, ...(position ?? { visibility: 'hidden' }) }}
      onKeyDown={panelKeyHandler(items, { id: hotId, set: setHotId }, actions)}
      onContextMenu={keepSystemMenuAway}
    >
      {panel.entries.map((entry) => {
        if (entry.kind === 'legacy') return <div className={css.legacy} key={entry.id}>{entry.content}</div>
        return entry.kind === 'separator'
          ? <div key={entry.id} role="separator" className={css.separator} />
          : (
            <ItemButton
              key={entry.id}
              item={entry}
              isHot={entry.id === hotId}
              isChecks={isChecks}
              isOpen={entry.id === openItemId}
              onHover={hover}
              onPick={actions.onPick}
            />
          )
      })}
    </MenuSurface>
  )
}

/** A press outside the menu closes it; one on the button that opened it is the button's own to handle. */
function useCloseOnOutsidePointer(ref: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null
      if (ref.current?.contains(target) !== true) onClose()
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => { document.removeEventListener('pointerdown', handlePointerDown, true) }
  }, [ref, onClose])
}

/** Closed with the keyboard still in it, the menu gives the keyboard back to where it was before it opened. */
function useReturnFocus(layerRef: RefObject<HTMLElement | null>): void {
  const [focusedBefore] = useState(() => document.activeElement)
  useLayoutEffect(() => {
    const layer = layerRef.current
    return () => {
      const focused = document.activeElement
      const isFocusInMenu = focused === null || focused === document.body || layer?.contains(focused) === true
      if (isFocusInMenu && focusedBefore instanceof HTMLElement && focusedBefore.isConnected) {
        focusedBefore.focus({ preventScroll: true })
      }
    }
  }, [layerRef, focusedBefore])
}

interface OpenSubmenu {
  readonly item: PopupMenuItem
  readonly panel: Panel
}

function submenuOf(item: PopupMenuItem, element: HTMLElement): OpenSubmenu | undefined {
  if (item.submenu === undefined || item.isDisabled === true) return undefined
  const menu = element.closest<HTMLElement>('[role="menu"]')
  if (item.preference && menu) {
    // The fixed popover may still be scaling in when the pointer arrives. Anchor to its final layout.
    const beside = new DOMRect(menu.offsetLeft, menu.offsetTop, menu.offsetWidth, menu.offsetHeight)
    // Group aligns with the panel (17b), sort with its own row (14).
    const top = item.preference === 'sort' ? element.offsetTop - menu.scrollTop : 0
    const anchor = { x: beside.right + DISPLAY_SUBMENU_GAP_PX, y: beside.top + top }
    return { item, panel: { label: item.label, entries: item.submenu, anchor, beside, minWidth: MENU_WIDTH_PX[item.preference] } }
  }
  const itemBox = element.getBoundingClientRect()
  const beside = menu?.getBoundingClientRect() ?? itemBox
  const anchor = { x: beside.right - SUBMENU_OVERLAP_PX, y: itemBox.top - EDGE_MARGIN_PX }
  return { item, panel: { label: item.label, entries: item.submenu, anchor, beside } }
}

/**
 * A popup menu at a point in the window.
 * @param props.label - its accessible name.
 * @param props.entries - what it lists.
 * @param props.anchor - where its top-left goes, moved back inside the window.
 * @param props.onChoose - an item was picked; whether the menu closes is the caller's.
 * @param props.onClose - it should close.
 * @returns the menu's panels.
 */
export function PopupMenu({ label, entries, anchor, onChoose, onClose, display, search }: {
  readonly display?: boolean
  readonly search?: boolean
  readonly label: string
  readonly entries: readonly PopupMenuEntry[]
  readonly anchor: Point
  readonly onChoose: (id: string) => void
  readonly onClose: () => void
}): ReactNode {
  const layerRef = useRef<HTMLDivElement>(null)
  const [submenus, setSubmenus] = useState<readonly OpenSubmenu[]>([])
  useCloseOnOutsidePointer(layerRef, onClose)
  useReturnFocus(layerRef)
  let minWidth: number = MENU_WIDTH_PX.row
  if (display) minWidth = MENU_WIDTH_PX.display
  else if (search) minWidth = MENU_WIDTH_PX.search
  const panels: Panel[] = [{ label, entries, anchor, minWidth }]
  for (const open of submenus) {
    const item = panels.at(-1)?.entries.find(entry => entry.kind === 'item' && entry.id === open.item.id)
    if (item?.kind !== 'item' || !item.submenu) break
    panels.push({ ...open.panel, label: item.label, entries: item.submenu })
  }
  const actionsAt = (depth: number): PanelActions => {
    const openAt = (item: PopupMenuItem, element: HTMLElement): boolean => {
      const submenu = submenuOf(item, element)
      setSubmenus(open => [...open.slice(0, depth), ...(submenu === undefined ? [] : [submenu])])
      return submenu !== undefined
    }
    return {
      canGoLeft: depth > 0,
      onHover: openAt,
      onPick: (item, element) => {
        const isOpeningSubmenu = openAt(item, element)
        if (!isOpeningSubmenu && item.isDisabled !== true) onChoose(item.id)
      },
      onBack: depth === 0 ? onClose : () => { setSubmenus(open => open.slice(0, depth - 1)) },
    }
  }
  return (
    <div ref={layerRef} className={css.layer}>
      {panels.map((panel, depth) => (
        <MenuPanel
          key={depth}
          panel={panel}
          isTopmost={depth === panels.length - 1}
          openItemId={submenus[depth]?.item.id}
          actions={actionsAt(depth)}
        />
      ))}
    </div>
  )
}
