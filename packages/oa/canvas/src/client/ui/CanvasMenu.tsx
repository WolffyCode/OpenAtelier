/**
 * The canvas button at the start of the top row and the canvas menu under it (S13 一～三). The button is the shown
 * canvas's color square, its name and a chevron; a click or a right click opens the menu, and it flashes once when a
 * key made a canvas or one came back. The menu lists the canvases, the shown one checked; the keys walk it the same
 * whether a click or ⇧⌘J opened it. Both only read the canvas list's model and send it commands.
 * @module
 */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent,
  type PointerEvent as ReactPointerEvent, type ReactElement,
} from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import type {
  CanvasArrival, CanvasMark, CanvasMarkLevel, CanvasMenu as CanvasMenuState, CanvasSummary, DeletedCanvasSummary,
} from '../../canvases-contract.ts'
import type { CanvasId } from '../../types.ts'
import { CANVAS_LIST_COMMAND_ICONS } from '../canvas-commands.ts'
import { MODE_NAMES } from '../canvas-modes.ts'
import { CANVAS_BUTTON_ATTRIBUTE } from '../canvas-removal.ts'
import type { CanvasMenuDrag } from '../canvases-model.ts'
import type { CanvasLocaleKey } from '../locales.ts'
import css from './CanvasMenu.module.css'

type Copy = PropsLocale<'oaCanvas'>

/** The shown canvas as its button draws it. */
export interface CanvasLabel {
  readonly name: string
  readonly color: string
}

/** Effective keycaps of a command; empty while it is not bound. */
export type CommandKeys = HostObservable<readonly string[]>

/** Attribute on the canvas menu. */
const MENU_ATTRIBUTE = 'data-oa-canvas-menu'
/** Attribute on one row of the menu, valued with its canvas id. */
const ROW_ATTRIBUTE = 'data-oa-canvas-row'
/** The row menu opens this far right of the canvas menu, level with the row's top (S13 二, 图 03). */
const ROW_MENU_GAP_PX = 4
/**
 * The shared menu always keeps this far below the point it opens at (ui-primitives Menu.module.css
 * `anchor(bottom) + 4px`); the point is raised by it so the row menu's top meets the row's.
 */
const MENU_ANCHOR_GAP_PX = 4
/** A press on a row becomes a drag past this far (S13 九). */
const DRAG_START_PX = 4
/** The other rows make room for the dropped one over this long (S13 九). */
const REFLOW_MS = 160
/** The open canvases' rows, without the deleted ones of the second page. */
const LIST_ROWS = `[${ROW_ATTRIBUTE}]:not([data-deleted])`

/** A press on a row, until it is let go: where it started, and where on the row it holds it. */
interface RowPress {
  readonly canvasId: CanvasId
  readonly startY: number
  /** How far below the row's top the pointer took it, which the lifted row keeps. */
  readonly holdY: number
  hasDragged: boolean
}

/** The color square: the canvas color as a diagonal gradient, the default canvas icon in white on it. */
function ColorSquare({ color, size }: { readonly color: string; readonly size: 'button' | 'row' }) {
  const style = { '--oa-square-color': projectColorVar(color) } as CSSProperties
  return <span className={size === 'button' ? css.square : css.rowSquare} style={style} aria-hidden='true'>
    <Icon name='canvas-default' size={size === 'button' ? 13 : 14} />
  </span>
}

/** What the canvas button injects: the shown canvas, the menu, the last arrival and what a click does. */
export type CanvasButtonInjected = {
  readonly toggleMenu: () => void
  readonly hooks: {
    readonly canvasLabel: HostObservable<CanvasLabel | undefined>
    readonly canvasMenu: HostObservable<CanvasMenuState | undefined>
    readonly canvasArrival: HostObservable<CanvasArrival | undefined>
    /** The highest level of what is new on the canvases not shown (S13 十). */
    readonly canvasMarkLevel: HostObservable<CanvasMarkLevel | undefined>
  }
}

/**
 * The canvas button (S13 一).
 * @param props - the shown canvas, the menu, the last arrival, the toggle and the copy.
 * @returns the button.
 */
export function CanvasButton({
  toggleMenu, useCanvasLabel, useCanvasMenu, useCanvasArrival, useCanvasMarkLevel, t,
}: InjectFace<CanvasButtonInjected> & Copy) {
  const label = useCanvasLabel(value => value)
  const isOpen = useCanvasMenu(menu => menu !== undefined)
  const arrival = useCanvasArrival(value => value)
  const markLevel = useCanvasMarkLevel(value => value)
  if (label === undefined) return null
  const glow = { '--oa-square-color': projectColorVar(label.color) } as CSSProperties
  const openOnRightClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    if (!isOpen) toggleMenu()
  }
  return <button
    type='button'
    className={css.button}
    style={glow}
    {...{ [CANVAS_BUTTON_ATTRIBUTE]: '' }}
    data-oa-canvas-name=''
    aria-haspopup='listbox'
    aria-expanded={isOpen}
    aria-label={t('canvasMenu.button', { name: label.name })}
    onClick={toggleMenu}
    onContextMenu={openOnRightClick}
  >
    <ColorSquare color={label.color} size='button' />
    <span className={css.name}>{label.name}</span>
    {markLevel !== undefined && <span className={css.buttonDot} data-oa-canvas-mark={markLevel} aria-hidden='true' />}
    <Icon name='general/chevronDown' size={12} className={css.chevron} />
    {/* A new element per arrival plays the flash again (S13 一: made by a key, or brought back). */}
    {arrival !== undefined && <span key={arrival.count} className={css.flash} data-oa-flash='' aria-hidden='true' />}
  </button>
}

/** What the canvas menu injects: the commands it sends and what it reads. */
export type CanvasMenuInjected = {
  readonly actions: {
    readonly pick: (id: CanvasId) => void
    readonly pickNext: () => void
    readonly pickPrevious: () => void
    readonly confirmPick: () => void
    readonly closeMenu: () => void
    /** Open a row's menu at a point: rename and recolor, delete. */
    readonly openRowMenu: (id: CanvasId, point: { readonly x: number; readonly y: number }) => void
    /** 「新建画布…」: the naming card. */
    readonly openCreating: () => void
    readonly showTrash: () => void
    readonly showList: () => void
    /** ⌥↑ / ⌥↓: move the picked canvas one place up or down. */
    readonly movePicked: (step: -1 | 1) => void
    readonly startDragging: (id: CanvasId) => void
    readonly dragTo: (gap: number) => void
    readonly dropDragged: () => void
    readonly cancelDragging: () => void
  }
  readonly hooks: {
    readonly canvasMenu: HostObservable<CanvasMenuState | undefined>
    readonly canvasMenuDrag: HostObservable<CanvasMenuDrag | undefined>
    readonly canvasList: HostObservable<readonly CanvasSummary[]>
    /** What is new on each canvas not shown (S13 十). */
    readonly canvasMarks: HostObservable<ReadonlyMap<CanvasId, CanvasMark>>
    readonly canvasShown: HostObservable<CanvasId>
    readonly canvasTrash: HostObservable<readonly DeletedCanvasSummary[]>
    readonly switchKeys: CommandKeys
    readonly createKeys: CommandKeys
    readonly removeKeys: CommandKeys
  }
  /** The time now, to say how long ago a canvas was deleted. */
  readonly now: () => number
}

type MenuProps = InjectFace<CanvasMenuInjected> & Copy

/**
 * The canvas menu, while it is open (S13 二、三).
 * @param props - the menu, the list, the canvas shown, the keys of the three commands, the commands and the copy.
 * @returns the menu; nothing while it is shut.
 */
export function CanvasMenu(props: MenuProps) {
  const menu = props.useCanvasMenu(value => value)
  if (menu === undefined) return null
  return <OpenMenu {...props} menu={menu} />
}

function OpenMenu({
  menu, actions, now, useCanvasList, useCanvasShown, useCanvasTrash, useCanvasMenuDrag, useCanvasMarks, useSwitchKeys,
  useCreateKeys, useRemoveKeys, t,
}: MenuProps & {
  readonly menu: CanvasMenuState
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvases = useCanvasList(list => list)
  const shown = useCanvasShown(id => id)
  const switchKeys = useSwitchKeys(keys => keys)
  const createKeys = useCreateKeys(keys => keys)
  const removeKeys = useRemoveKeys(keys => keys)
  const trash = useCanvasTrash(list => list)
  const drag = useCanvasMenuDrag(value => value)
  const marks = useCanvasMarks(value => value)
  const press = useRef<RowPress | undefined>(undefined)
  // The click that ends a drag must not switch canvases.
  const isClickSwallowed = useRef(false)
  const [liftTop, setLiftTop] = useState(0)
  const rowTops = useRef(new Map<string, number>())
  const order = canvases.map(canvas => canvas.id).join(' ')

  useEffect(() => {
    // The menu takes the keyboard while it is open and gives it back where it was when it shuts.
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    box.current?.focus({ preventScroll: true })
    return () => { previous?.focus({ preventScroll: true }) }
  }, [])

  useEffect(() => {
    // A press outside the menu, its button and the row menu shuts it without switching (S13 三).
    const shutOutside = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : undefined
      const isInside = target !== undefined
        && target.closest(`[${MENU_ATTRIBUTE}], [${CANVAS_BUTTON_ATTRIBUTE}], [role="menu"]`) !== null
      if (!isInside) actions.closeMenu()
    }
    window.addEventListener('pointerdown', shutOutside, true)
    return () => { window.removeEventListener('pointerdown', shutOutside, true) }
  }, [actions])

  useEffect(() => {
    const follow = (event: PointerEvent) => {
      const current = press.current
      if (current === undefined) return
      if (!current.hasDragged) {
        if (Math.abs(event.clientY - current.startY) <= DRAG_START_PX) return
        current.hasDragged = true
        actions.startDragging(current.canvasId)
      }
      const menuTop = box.current?.getBoundingClientRect().top ?? 0
      setLiftTop(event.clientY - current.holdY - menuTop)
      // The gap is under as many rows as have their middle above the pointer, the dragged one's own counted.
      const rows = [...box.current?.querySelectorAll<HTMLElement>(LIST_ROWS) ?? []]
      actions.dragTo(rows.filter((row) => {
        const rowBox = row.getBoundingClientRect()
        return rowBox.top + rowBox.height / 2 < event.clientY
      }).length)
    }
    const release = () => {
      const current = press.current
      press.current = undefined
      if (current?.hasDragged !== true) return
      isClickSwallowed.current = true
      actions.dropDragged()
    }
    const abandon = () => {
      press.current = undefined
      actions.cancelDragging()
    }
    window.addEventListener('pointermove', follow)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', abandon)
    return () => {
      window.removeEventListener('pointermove', follow)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', abandon)
    }
  }, [actions])

  useLayoutEffect(() => {
    // The rows slide from where they stood to their new places (S13 九: 160ms), however the order changed.
    const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const row of box.current?.querySelectorAll<HTMLElement>(LIST_ROWS) ?? []) {
      const id = row.getAttribute(ROW_ATTRIBUTE) ?? ''
      const top = row.getBoundingClientRect().top
      const before = rowTops.current.get(id)
      rowTops.current.set(id, top)
      const hasMoved = before !== undefined && before !== top
      if (hasMoved && !isReduced) {
        row.animate([{ transform: `translateY(${String(before - top)}px)` }, { transform: 'none' }], { duration: REFLOW_MS, easing: 'ease-out' })
      }
    }
  }, [order, menu.page])

  const startPress = useCallback((canvasId: CanvasId, event: ReactPointerEvent<HTMLDivElement>) => {
    isClickSwallowed.current = false
    const isOnButton = event.target instanceof Element && event.target.closest('button') !== null
    if (event.button !== 0 || isOnButton) return
    // A press on a row may become a drag: it starts no text selection across the menu (the click still comes).
    event.preventDefault()
    const rowTop = event.currentTarget.getBoundingClientRect().top
    press.current = { canvasId, startY: event.clientY, holdY: event.clientY - rowTop, hasDragged: false }
  }, [])
  const choose = useCallback((canvasId: CanvasId) => {
    if (isClickSwallowed.current) {
      isClickSwallowed.current = false
      return
    }
    actions.pick(canvasId)
    actions.confirmPick()
  }, [actions])

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    // A row's menu open over it takes the keys first and marks them handled: Esc there closes only the row menu (S13 二).
    if (event.defaultPrevented) return
    // Esc while dragging puts the row back and keeps the menu (S13 九).
    const isDragCancel = drag !== undefined && event.key === 'Escape'
    const isMoveKey = event.altKey && !event.metaKey && !event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    if (isDragCancel || (isMoveKey && menu.page === 'list')) {
      event.preventDefault()
      event.stopPropagation()
      if (isDragCancel) actions.cancelDragging()
      else actions.movePicked(event.key === 'ArrowUp' ? -1 : 1)
      return
    }
    const handlers: Partial<Record<string, () => void>> = {
      ArrowDown: actions.pickNext,
      ArrowUp: actions.pickPrevious,
      Enter: actions.confirmPick,
      // Esc on the recently deleted page goes back to the list (S13 七).
      Escape: menu.page === 'trash' ? actions.showList : actions.closeMenu,
    }
    const handle = handlers[event.key]
    if (handle === undefined || event.altKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    handle()
  }, [actions, menu.page, drag])

  const openRowMenu = useCallback((id: CanvasId, row: HTMLElement) => {
    const menuBox = box.current?.getBoundingClientRect()
    const rowBox = row.getBoundingClientRect()
    actions.pick(id)
    actions.openRowMenu(id, { x: (menuBox?.right ?? rowBox.right) + ROW_MENU_GAP_PX, y: rowBox.top - MENU_ANCHOR_GAP_PX })
  }, [actions])
  // Opened by ⇧⌘J the bottom line explains the keys; opened by a click, how to use the menu (S13 二、三).
  const keysFoot = <>
    <Keys keys={['↑↓']} />{t('canvasMenu.keysPick')}
    <Keys keys={['↩']} />{t('canvasMenu.keysSwitch')}
    <Keys keys={switchKeys} />{t('canvasMenu.keysNext')}
    <Keys keys={['Esc']} />{t('canvasMenu.keysClose')}
  </>
  const pointerFoot = <>
    {t('canvasMenu.footHow')}
    <br />
    <Keys keys={createKeys} />{t('canvasMenu.footNew')}
    <Keys keys={removeKeys} />{t('canvasMenu.footRemove')}
  </>
  const foot = menu.via === 'keys' ? keysFoot : pointerFoot
  const dragged = canvases.find(canvas => canvas.id === drag?.canvasId)

  return <MenuSurface
    ref={box}
    className={css.menu}
    phase='enter'
    {...{ [MENU_ATTRIBUTE]: '' }}
    role='listbox'
    aria-label={t('canvasMenu.title')}
    aria-activedescendant={menu.selected === undefined ? undefined : `oa-canvas-row-${menu.selected}`}
    tabIndex={-1}
    data-via={menu.via}
    data-row-lifted={dragged === undefined ? undefined : ''}
    onKeyDown={onKeyDown}
  >
    {menu.page === 'list' ? <>
      <div className={css.head}>
        <span>{t('canvasMenu.title')}</span>
        <span className={css.headKeys}>{t('canvas.openSwitcher')} {switchKeys.join('')}</span>
      </div>
      {withDropLine(canvases.map(canvas => <CanvasRow
        key={canvas.id}
        canvas={canvas}
        isShown={canvas.id === shown}
        isPicked={drag === undefined && canvas.id === menu.selected}
        isDragged={canvas.id === drag?.canvasId}
        mark={marks.get(canvas.id)}
        actions={actions}
        openRowMenu={openRowMenu}
        startPress={startPress}
        choose={choose}
        t={t}
      />), drag)}
      {dragged !== undefined && <div className={css.lift} style={{ top: liftTop }} aria-hidden='true'>
        <Icon name='drag-grip' size={14} className={css.grip} />
        <RowBody canvas={dragged} mark={marks.get(dragged.id)} t={t} />
        <span className={css.rowEnd}>
          <RowDot mark={marks.get(dragged.id)} />
          {dragged.id === shown && <Icon name='actions/checked' size={14} className={css.check} />}
        </span>
      </div>}
      <div className={css.separator} role='separator' />
      <div className={css.action} role='option' aria-selected={false} onClick={actions.openCreating}>
        <Icon name={CANVAS_LIST_COMMAND_ICONS.openCreating} size={16} className={css.actionIcon} />
        <span>{t('canvasMenu.new')}</span>
        <span className={css.note}>{t('canvasMenu.newNote')}</span>
      </div>
      {trash.length > 0 && <div className={css.action} role='option' aria-selected={false} onClick={actions.showTrash}>
        <Icon name='general/delete' size={16} className={css.actionIcon} />
        <span>{t('canvasMenu.trash')}</span>
        <span className={css.note}>{trash.length}<Icon name='general/chevronRight' size={12} /></span>
      </div>}
      <div className={css.foot}>{foot}</div>
    </> : <TrashPage trash={trash} menu={menu} actions={actions} now={now} t={t} />}
  </MenuSurface>
}

/** The recently deleted canvases, the second page of the same menu (S13 七, 图 13): the most recent first. */
function TrashPage({ trash, menu, actions, now, t }: {
  readonly trash: readonly DeletedCanvasSummary[]
  readonly menu: CanvasMenuState
  readonly actions: CanvasMenuInjected['actions']
  readonly now: () => number
  readonly t: Copy['t']
}) {
  return <>
    <button type='button' className={css.back} onClick={actions.showList}>
      <Icon name='general/chevronLeft' size={14} />
      <span>{t('canvasTrash.title')}</span>
    </button>
    {trash.length === 0 && <div className={css.empty}>{t('canvasTrash.empty')}</div>}
    {trash.map(canvas => <div
      key={canvas.id}
      id={`oa-canvas-row-${canvas.id}`}
      className={css.row}
      {...{ [ROW_ATTRIBUTE]: canvas.id }}
      data-deleted=''
      role='option'
      aria-selected={canvas.id === menu.selected}
      onPointerMove={() => { actions.pick(canvas.id) }}
      onClick={() => {
        actions.pick(canvas.id)
        actions.confirmPick()
      }}
    >
      <ColorSquare color={canvas.color} size='row' />
      <span className={css.rowText}>
        <span className={css.rowName}><span className={css.rowTitle}>{canvas.name}</span></span>
        <small>{t('canvasTrash.meta', { cards: cardsOf(canvas.cardCount, t), when: deletedWhen(canvas.deletedAt, now(), t) })}</small>
      </span>
      <span className={css.rowEnd}>
        {canvas.id === menu.selected && <span className={css.restore}>{t('canvasTrash.restore')}</span>}
      </span>
    </div>)}
    <div className={css.foot}>
      {t('canvasTrash.foot')}
      <Keys keys={['Esc']} />{t('canvasTrash.footBack')}
    </div>
  </>
}

/** A day, to tell today from yesterday and the days before. */
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * How long ago a canvas was deleted, by calendar days here: today, yesterday, n days ago (S13 七).
 * @param deletedAt - when it was deleted.
 * @param now - the time now.
 * @param t - the canvas's copy.
 * @returns the words.
 */
export function deletedWhen(deletedAt: number, now: number, t: Translate<CanvasLocaleKey>): string {
  const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  const days = Math.round((startOfDay(now) - startOfDay(deletedAt)) / DAY_MS)
  if (days <= 0) return t('canvasTrash.today')
  if (days === 1) return t('canvasTrash.yesterday')
  return t('canvasTrash.daysAgo', { n: String(days) })
}

/** 「n 张卡」, with one card said as one. */
function cardsOf(count: number, t: Copy['t']): string {
  return count === 1 ? t('canvasMenu.oneCard') : t('canvasMenu.cards', { count: String(count) })
}

/** Keycaps in a thin frame, as the menu's bottom lines show them. */
function Keys({ keys }: { readonly keys: readonly string[] }) {
  if (keys.length === 0) return null
  return <span className={css.keys}>{keys.join('')}</span>
}

/** The drop line, between the rows where the dragged one would land (S13 九, 图 05). */
function withDropLine(rows: readonly ReactElement[], drag: CanvasMenuDrag | undefined): readonly ReactElement[] {
  if (drag === undefined) return rows
  const line = <div key='drop-line' className={css.dropLine} data-oa-canvas-drop-line='' aria-hidden='true' />
  return [...rows.slice(0, drag.gap), line, ...rows.slice(drag.gap)]
}

/**
 * A canvas row's square, name, default tag and second line; the list's rows and the lifted one draw it the same. The
 * second line says what is new on it, or else its mode (S13 十, S14).
 */
function RowBody({ canvas, mark, t }: { readonly canvas: CanvasSummary; readonly mark: CanvasMark | undefined; readonly t: Copy['t'] }) {
  const state = mark === undefined ? t(MODE_NAMES[canvas.mode]) : mark.word
  return <>
    <ColorSquare color={canvas.color} size='row' />
    <span className={css.rowText}>
      <span className={css.rowName}>
        <span className={css.rowTitle}>{canvas.name}</span>
        {canvas.isDefault && <span className={css.defaultTag}>{t('canvasMenu.default')}</span>}
      </span>
      <small>{t('canvasMenu.meta', { cards: cardsOf(canvas.cardCount, t), state })}</small>
    </span>
  </>
}

/** The dot of what is new on a canvas, by its level (S13 十). */
function RowDot({ mark }: { readonly mark: CanvasMark | undefined }) {
  if (mark === undefined) return null
  return <span className={css.rowDot} data-oa-canvas-mark={mark.level} aria-hidden='true' />
}

/**
 * One canvas: its square, name, card count and mode or what is new with its dot; the shown one checked; on the pointer,
 * a grip to drag it by and a 「⋯」 for its menu; while it is dragged, a faint shade of it stays in its place (S13 二、九、十).
 */
function CanvasRow({ canvas, isShown, isPicked, isDragged, mark, actions, openRowMenu, startPress, choose, t }: {
  readonly canvas: CanvasSummary
  readonly mark: CanvasMark | undefined
  readonly isShown: boolean
  readonly isPicked: boolean
  readonly isDragged: boolean
  readonly actions: CanvasMenuInjected['actions']
  readonly openRowMenu: (id: CanvasId, row: HTMLElement) => void
  readonly startPress: (id: CanvasId, event: ReactPointerEvent<HTMLDivElement>) => void
  readonly choose: (id: CanvasId) => void
  readonly t: Copy['t']
}) {
  const row = useRef<HTMLDivElement>(null)
  const showRowMenu = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (row.current !== null) openRowMenu(canvas.id, row.current)
  }
  return <div
    ref={row}
    id={`oa-canvas-row-${canvas.id}`}
    className={css.row}
    {...{ [ROW_ATTRIBUTE]: canvas.id }}
    role='option'
    aria-selected={isPicked}
    data-shown={isShown || undefined}
    data-dragged={isDragged || undefined}
    // Only a pointer that moves picks the row under it: after ⌥↑ / ⌥↓ (or a restore) the rows slide, and the browser
    // then reports the row that came under a resting pointer as entered, which would take the pick off the moved one.
    onPointerMove={() => { actions.pick(canvas.id) }}
    onPointerDown={(event) => { startPress(canvas.id, event) }}
    onClick={() => { choose(canvas.id) }}
    onContextMenu={showRowMenu}
  >
    <Icon name='drag-grip' size={14} className={css.grip} />
    <RowBody canvas={canvas} mark={mark} t={t} />
    <span className={css.rowEnd}>
      <RowDot mark={mark} />
      {isShown && <Icon name='actions/checked' size={14} className={css.check} />}
      <button
        type='button'
        className={css.more}
        aria-label={t('canvasMenu.more', { name: canvas.name })}
        onClick={showRowMenu}
      ><Icon name='general/moreHorizontal' size={14} /></button>
    </span>
  </div>
}
