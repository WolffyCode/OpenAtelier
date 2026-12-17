/**
 * The canvas button at the start of the top row and the canvas menu under it (S13 一～三). The button is the shown
 * canvas's color square, its name and a chevron; a click or a right click opens the menu, and it flashes once when a
 * key made a canvas or one came back. The menu lists the canvases, the shown one checked; the keys walk it the same
 * whether a click or ⇧⌘J opened it. Both only read the canvas list's model and send it commands.
 * @module
 */
import { useCallback, useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import type { CanvasArrival, CanvasMenu as CanvasMenuState, CanvasSummary, DeletedCanvasSummary } from '../../canvases-contract.ts'
import type { CanvasId } from '../../types.ts'
import { CANVAS_BUTTON_ATTRIBUTE } from '../canvas-removal.ts'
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
  }
}

/**
 * The canvas button (S13 一).
 * @param props - the shown canvas, the menu, the last arrival, the toggle and the copy.
 * @returns the button.
 */
export function CanvasButton({ toggleMenu, useCanvasLabel, useCanvasMenu, useCanvasArrival, t }: InjectFace<CanvasButtonInjected> & Copy) {
  const label = useCanvasLabel(value => value)
  const isOpen = useCanvasMenu(menu => menu !== undefined)
  const arrival = useCanvasArrival(value => value)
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
  }
  readonly hooks: {
    readonly canvasMenu: HostObservable<CanvasMenuState | undefined>
    readonly canvasList: HostObservable<readonly CanvasSummary[]>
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
  menu, actions, now, useCanvasList, useCanvasShown, useCanvasTrash, useSwitchKeys, useCreateKeys, useRemoveKeys, t,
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

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const handlers: Partial<Record<string, () => void>> = {
      ArrowDown: actions.pickNext,
      ArrowUp: actions.pickPrevious,
      Enter: actions.confirmPick,
      // Esc on the recently deleted page goes back to the list (S13 七).
      Escape: menu.page === 'trash' ? actions.showList : actions.closeMenu,
    }
    const handle = handlers[event.key]
    // A row's menu open over it takes the keys first and marks them handled: Esc there closes only the row menu (S13 二).
    const isTaken = event.defaultPrevented
    if (handle === undefined || isTaken || event.altKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    handle()
  }, [actions, menu.page])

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
    onKeyDown={onKeyDown}
  >
    {menu.page === 'list' ? <>
      <div className={css.head}>
        <span>{t('canvasMenu.title')}</span>
        <span className={css.headKeys}>{t('canvas.openSwitcher')} {switchKeys.join('')}</span>
      </div>
      {canvases.map(canvas => <CanvasRow
        key={canvas.id}
        canvas={canvas}
        isShown={canvas.id === shown}
        isPicked={canvas.id === menu.selected}
        actions={actions}
        openRowMenu={openRowMenu}
        t={t}
      />)}
      <div className={css.separator} role='separator' />
      <div className={css.action} role='option' aria-selected={false} onClick={actions.openCreating}>
        <Icon name='general/add' size={16} className={css.actionIcon} />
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
      onPointerEnter={() => { actions.pick(canvas.id) }}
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

/** One canvas: its square, name and card count; the shown one checked; on the pointer, a 「⋯」 for its menu. */
function CanvasRow({ canvas, isShown, isPicked, actions, openRowMenu, t }: {
  readonly canvas: CanvasSummary
  readonly isShown: boolean
  readonly isPicked: boolean
  readonly actions: CanvasMenuInjected['actions']
  readonly openRowMenu: (id: CanvasId, row: HTMLElement) => void
  readonly t: Copy['t']
}) {
  const row = useRef<HTMLDivElement>(null)
  const cards = cardsOf(canvas.cardCount, t)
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
    onPointerEnter={() => { actions.pick(canvas.id) }}
    onClick={() => {
      actions.pick(canvas.id)
      actions.confirmPick()
    }}
    onContextMenu={showRowMenu}
  >
    <ColorSquare color={canvas.color} size='row' />
    <span className={css.rowText}>
      <span className={css.rowName}>
        <span className={css.rowTitle}>{canvas.name}</span>
        {canvas.isDefault && <span className={css.defaultTag}>{t('canvasMenu.default')}</span>}
      </span>
      <small>{cards}</small>
    </span>
    <span className={css.rowEnd}>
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
