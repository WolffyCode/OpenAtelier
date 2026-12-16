/**
 * One card: its frame, header (a title row with one tab, a tab strip with several; spec「对话卡用标题行式卡头」),
 * edges to resize and the content of its shown tab. Dragging moves only the element's style; the record is written
 * once when the pointer is released.
 * @module
 */
import {
  useEffect, useLayoutEffect, useMemo, useRef,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { CardId, ComponentId, ScreenRect } from '../../types.ts'
import type { Attention } from '../../contract.ts'
import type { Point, WorldRect } from '../../layout/world.ts'
import type { DrawnCard, DrawnTab } from '../canvas-model.ts'
import { resizedFields, resizedRect, type ResizeEdge } from '../stage.ts'
import { CANVAS_CARD_MENU_TARGET } from '../../contract.ts'
import { ComponentContent, NewComponentGrid, PlaceholderContent, type CardContext } from './CardContent.tsx'
import css from './Canvas.module.css'
import { followDrag } from './pointer-drag.ts'
import { PINNED_Z_BASE, placementStyle, screenPlacement, type ScreenPlacement } from './screen-placement.ts'
import { clampedIntoArea } from '../screen-rect.ts'
import { revealedScrollLeft } from './tab-strip.ts'
import { useObserved } from './use-observed.ts'

const EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
/** The style property each side of a card's world rectangle is drawn with. */
const STYLE_OF_FIELD: readonly (readonly [keyof WorldRect, 'left' | 'top' | 'width' | 'height'])[] = [
  ['x', 'left'], ['y', 'top'], ['w', 'width'], ['h', 'height'],
]
const NO_TITLE: HostObservable<string | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }
const NO_ATTENTION: HostObservable<Attention | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }

/**
 * @param tab - a drawn tab.
 * @returns its component or placeholder id.
 */
export function tabIdOf(tab: DrawnTab): ComponentId {
  return tab.kind === 'component' ? tab.record.id : tab.placeholder.id
}

// IntelliJ Platform expui icons adapted to JSX and currentColor. See packages/oa/NOTICE.
function CloseIcon({ size }: { readonly size: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
    <path d="M3.5 12.5L12.5 3.5M12.5 12.5L3.5 3.5" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

// OpenIDEA's fullscreen and window-restore glyphs, adapted to JSX and currentColor. See packages/oa/NOTICE.
function MaximizeIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path d="M6 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V6" stroke="currentColor" strokeLinecap="round" />
    <path d="M10 2.5H12.5C13.0523 2.5 13.5 2.94772 13.5 3.5V6" stroke="currentColor" strokeLinecap="round" />
    <path d="M13.5 10V12.5C13.5 13.0523 13.0523 13.5 12.5 13.5H10" stroke="currentColor" strokeLinecap="round" />
    <path d="M6 13.5H3.5C2.94772 13.5 2.5 13.0523 2.5 12.5V10" stroke="currentColor" strokeLinecap="round" />
  </svg>
}

// IntelliJ Platform expui general/pin, adapted to JSX and currentColor. See packages/oa/NOTICE.
function PinIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path fillRule="evenodd" clipRule="evenodd" fill="currentColor" d="M6.48057 5.70711L6.26727 7.20016C6.19763 7.68767 5.90122 8.07205 5.53634 8.29289C4.78518 8.74751 4.39847 9.41436 4.19857 10H11.8015C11.6016 9.41434 11.2149 8.74746 10.4637 8.29284C10.0988 8.07201 9.80236 7.68762 9.73272 7.20009L9.51943 5.70711C9.39072 4.80611 10.0899 4 11 4V3L5 3V4C5.91014 4 6.60928 4.80611 6.48057 5.70711ZM5.27732 7.05873C5.25463 7.2176 5.15585 7.35428 5.01856 7.43737C3.84968 8.14481 3.35768 9.22759 3.15058 10.0138C3.0099 10.5478 3.44776 11 4.00005 11H12C12.5523 11 12.9902 10.5478 12.8495 10.0138C12.6424 9.22757 12.1504 8.14475 10.9814 7.43732C10.8442 7.35423 10.7454 7.21754 10.7227 7.05867L10.5094 5.56569C10.4667 5.26712 10.6984 5 11 5C11.5523 5 12 4.55228 12 4V3C12 2.44772 11.5523 2 11 2H5C4.44772 2 4 2.44772 4 3V4C4 4.55228 4.44772 5 5 5C5.3016 5 5.53327 5.26712 5.49062 5.56569L5.27732 7.05873Z" />
    <path fill="currentColor" d="M7.5 11H8.5V14.5C8.5 14.7761 8.27614 15 8 15C7.72386 15 7.5 14.7761 7.5 14.5V11Z" />
  </svg>
}

function RestoreIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <rect x="3.5" y="5.5" width="7" height="7" rx="1" stroke="currentColor" />
    <path d="M5.5 3.5H11.5C12.0523 3.5 12.5 3.94772 12.5 4.5V10.5" stroke="currentColor" />
  </svg>
}

/**
 * A tab's icon and title, in the header and on the merge chip.
 * @param props - the tab and the card context.
 * @returns the label.
 */
export function TabLabel({ tab, context }: { readonly tab: DrawnTab; readonly context: CardContext }) {
  const { stage, renderSlot, t } = context
  const kind = tab.kind === 'component' ? tab.record.kind : tab.placeholder.type.kind
  const type = stage.registry.effective(kind)
  const record = tab.kind === 'component' ? tab.record : undefined
  const titleSource = useMemo(() => {
    if (record === undefined) return NO_TITLE
    return type?.title({ id: record.id, cardId: record.cardId, hostId: record.hostId }, record.state) ?? NO_TITLE
  }, [type, record])
  const title = useObserved(titleSource)
  const isCreating = tab.kind === 'placeholder' && tab.placeholder.mode === 'init'
  const label = title ?? type?.label() ?? kind
  return <>
    {type !== undefined && <span className={css.icon}>{renderSlot('canvas.component.icon', { size: 16 }, { entryKey: type.implementation })}</span>}
    <span className={css.title}>{isCreating ? t('tab.creating') : label}</span>
  </>
}

/**
 * One card on the canvas.
 * @param props - the drawn card, whether it is focused, where it fills the canvas when maximized, the menu bindings and
 * the card context.
 * @returns the card.
 */
export function CardFrame({ card, isFocused, maximized, menus, context }: {
  readonly card: DrawnCard
  readonly isFocused: boolean
  /** Where the card fills the canvas while it is maximized (spec 4-11). */
  readonly maximized: ScreenPlacement | undefined
  readonly menus: ContextMenuBindings
  readonly context: CardContext
}) {
  const { stage, t } = context
  const frame = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)
  const strip = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const { record, tabs, selected } = card
  const cardId: CardId = record.id
  const rect: WorldRect = { x: record.x, y: record.y, w: record.w, h: record.h }
  const shown = tabs.find(tab => tabIdOf(tab) === selected)
  const addKind = tabs.length > 1 ? stage.creatableKind(cardId) : undefined
  const isMaximized = maximized !== undefined
  const pinned = isMaximized ? undefined : record.pinned
  const placedStyle = { left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: record.z }
  // While a pinned card is dragged on the screen, where it is drawn before the write lands.
  // A pinned card's place is written outside React (below); React leaves those properties alone.
  const cardStyle = maximized === undefined ? (pinned === undefined ? placedStyle : undefined) : placementStyle(maximized)
  const pinnedDrag = useRef<ScreenRect | undefined>(undefined)
  const drawPinned = useRef<() => void>(() => {})
  const shownRecord = shown?.kind === 'component' ? shown.record : undefined
  const shownType = shownRecord === undefined ? undefined : stage.registry.effective(shownRecord.kind)
  // A new state or a new type asks again, as the card content does for availability.
  const attentionSource = useMemo(() => {
    if (shownRecord === undefined) return NO_ATTENTION
    const place = { id: shownRecord.id, cardId: shownRecord.cardId, hostId: shownRecord.hostId }
    return shownType?.attention(place, shownRecord.state) ?? NO_ATTENTION
  }, [shownType, shownRecord])
  const attention = useObserved(attentionSource)
  const merge = useObserved(stage.mergePreview)
  const isMergeSource = merge?.sourceId === cardId
  const isMergeTarget = merge?.targetId === cardId

  // A pinned card stays put on the screen whatever the camera does, so it follows the camera outside React, as the
  // world itself does (CanvasStage), drawn at screen size and kept inside the canvas area.
  useLayoutEffect(() => {
    const element = frame.current
    if (pinned === undefined || element === null) return undefined
    const { camera, area } = stage.viewport
    const draw = (): void => {
      const screen = clampedIntoArea(pinnedDrag.current ?? pinned, area.getSnapshot())
      const placement = screenPlacement(camera.getSnapshot(), screen, PINNED_Z_BASE + record.z)
      element.style.left = `${String(placement.left)}px`
      element.style.top = `${String(placement.top)}px`
      element.style.width = `${String(placement.width)}px`
      element.style.height = `${String(placement.height)}px`
      element.style.transform = `scale(${String(placement.scale)})`
      element.style.transformOrigin = '0 0'
      element.style.zIndex = String(placement.z)
    }
    drawPinned.current = draw
    draw()
    const releaseCamera = camera.subscribe(draw)
    const releaseArea = area.subscribe(draw)
    return () => {
      releaseCamera()
      releaseArea()
      drawPinned.current = () => {}
      element.style.transform = ''
      element.style.transformOrigin = ''
    }
  }, [stage, pinned, record.z])
  const maximizeLabel = isMaximized ? t('card.restore') : t('card.maximize')

  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLElement>(`[data-tab="${String(selected)}"]`)
    if (strip.current === null || tab === null || tab === undefined) return
    strip.current.scrollLeft = revealedScrollLeft({
      scrollLeft: strip.current.scrollLeft, width: strip.current.clientWidth, tabLeft: tab.offsetLeft, tabWidth: tab.offsetWidth,
    })
  }, [selected, tabs.length])

  // A gesture holds only the sides it moves: the preview writes those, and React keeps the others on the card record,
  // so a size or place another window sets meanwhile shows at once and stays after the release (review R4).
  const preview = (moved: Partial<WorldRect>): void => {
    const style = frame.current?.style
    /* v8 ignore next -- a drag only starts on a mounted card */
    if (style === undefined) return
    for (const [field, property] of STYLE_OF_FIELD) {
      const value = moved[field]
      if (value !== undefined) style[property] = `${String(value)}px`
    }
  }
  const zoom = (): number => stage.viewport.camera.getSnapshot().zoom
  // The canvas shows its dot grid only while a card is moved or resized (Canvas.module.css .stage[data-arranging]).
  const markArranging = (isArranging: boolean): void => {
    const canvas = frame.current?.closest<HTMLElement>('[data-oa-canvas]')
    /* v8 ignore next -- a mounted card is always inside the canvas stage */
    if (canvas === null || canvas === undefined) return
    if (isArranging) canvas.dataset.arranging = ''
    else delete canvas.dataset.arranging
  }
  // Ends a header move without writing it: Escape, or the card going away mid-move (another window closed it).
  const cancelMove = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => { cancelMove.current?.() }, [])

  const onHeadPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    const isOnControl = event.target instanceof Element && event.target.closest('button[data-control]') !== null
    // A maximized card cannot be moved or resized (spec 4-11).
    if (event.button !== 0 || isOnControl || isMaximized) return
    // A drag swallows the click that follows it; a fresh press starts clean even if that click never came.
    suppressClick.current = false
    if (pinned !== undefined) {
      followPinnedDrag(event, (dx, dy) => ({ ...pinned, x: pinned.x + dx, y: pinned.y + dy }))
      return
    }
    const canvas = event.currentTarget.closest<HTMLElement>('[data-oa-canvas]')
    /* v8 ignore next -- a card header is always inside the canvas stage */
    if (canvas === null) return
    const areaPointOf = (pointer: { readonly clientX: number; readonly clientY: number }): Point => {
      const bounds = canvas.getBoundingClientRect()
      return { x: pointer.clientX - bounds.left, y: pointer.clientY - bounds.top }
    }
    // The card keeps the world point it was grabbed at under the pointer, so it stays there while the canvas scrolls
    // at an edge (演示页 05-手势.js edgePan) as well as when the pointer moves.
    const grab = stage.worldAt(areaPointOf(event))
    // The topmost card under the pointer apart from this one, when the pointer is on its header (演示页 mergeTargetAt).
    const ownCard = event.currentTarget.closest('[data-oa-card]')
    const headerCardAt = (client: Point): CardId | undefined => {
      const underPointer = canvas.ownerDocument.elementsFromPoint(client.x, client.y)
      const topmost = underPointer.find(element => ownCard?.contains(element) !== true)
      const header = topmost?.closest('[data-oa-card-head]')
      const raw = header?.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
      if (raw === undefined) return undefined
      return stage.cardIdOf(raw)
    }
    let pointer = { at: areaPointOf(event), client: { x: event.clientX, y: event.clientY }, isSnapping: true }
    let place: WorldRect = rect
    let isMoving = false
    let isCancelled = false
    const follow = (): void => {
      const under = stage.worldAt(pointer.at)
      stage.hoverHeader(cardId, headerCardAt(pointer.client), pointer.at)
      // The card snaps to the cards in sight; holding ⌘ moves it freely (spec 4-06), as does a card about to merge.
      const isMerging = stage.mergePreview.getSnapshot()?.sourceId === cardId
      const moved = { ...rect, x: rect.x + under.x - grab.x, y: rect.y + under.y - grab.y }
      place = stage.movedPlace(cardId, moved, pointer.isSnapping && !isMerging)
      preview({ x: place.x, y: place.y })
    }
    const view = canvas.ownerDocument.defaultView
    // Escape puts the card back where the move began; the canvas stays where it scrolled (演示页 cancelDrag).
    const onKeyDown = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || !isMoving) return
      key.preventDefault()
      key.stopPropagation()
      preview({ x: rect.x, y: rect.y })
      cancelMove.current?.()
    }
    const stopFollowing = followDrag(event, {
      move: (_dx, _dy, next) => {
        isMoving = true
        canvas.dataset.arranging = ''
        pointer = { at: areaPointOf(next), client: { x: next.clientX, y: next.clientY }, isSnapping: !next.metaKey }
        follow()
        stage.edgePan(pointer.at, follow)
      },
      // The canvas is the one found at the press: when the card goes away mid-move, the frame is gone already.
      end: (hasMoved) => {
        view?.removeEventListener('keydown', onKeyDown, true)
        cancelMove.current = undefined
        delete canvas.dataset.arranging
        const merge = stage.mergePreview.getSnapshot()
        const mergeTarget = merge?.sourceId === cardId ? merge.targetId : undefined
        stage.endMove()
        suppressClick.current = hasMoved
        if (!hasMoved || isCancelled) return
        if (mergeTarget === undefined) {
          stage.placeCard(cardId, { x: place.x, y: place.y })
          return
        }
        // The card goes with the merge; should the Host refuse it, the card is back where it was.
        preview({ x: rect.x, y: rect.y })
        stage.mergeCard(cardId, mergeTarget)
      },
    })
    view?.addEventListener('keydown', onKeyDown, true)
    cancelMove.current = () => {
      isCancelled = true
      stopFollowing()
    }
  }
  // A pinned card moves and resizes on the screen and does not snap: it lines up with nothing in the world.
  const followPinnedDrag = (event: ReactPointerEvent<HTMLElement>, moved: (dx: number, dy: number) => ScreenRect): void => {
    followDrag(event, {
      move: (dx, dy) => {
        markArranging(true)
        pinnedDrag.current = moved(dx, dy)
        drawPinned.current()
      },
      end: (hasMoved, dx, dy) => {
        markArranging(false)
        pinnedDrag.current = undefined
        suppressClick.current = hasMoved
        if (hasMoved) stage.placePinned(cardId, moved(dx, dy))
        else drawPinned.current()
      },
    })
  }
  const onResizePointerDown = (edge: ResizeEdge) => (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    const min = stage.minSizeOf(card)
    if (pinned !== undefined) {
      followPinnedDrag(event, (dx, dy) => resizedRect(pinned, edge, { x: dx, y: dy }, min))
      return
    }
    const moved = (dx: number, dy: number): Partial<WorldRect> =>
      resizedFields(resizedRect(rect, edge, { x: dx / zoom(), y: dy / zoom() }, min), edge)
    followDrag(event, {
      move: (dx, dy) => {
        markArranging(true)
        preview(moved(dx, dy))
      },
      end: (hasMoved, dx, dy) => {
        markArranging(false)
        if (hasMoved) stage.placeCard(cardId, moved(dx, dy))
      },
    })
  }
  // Escape restores a maximized card that nothing inside handled (spec 4-11). While its run goes on, Escape stays the
  // run's stop sequence (DSH: press it twice), so then only ⇧⌘↩, a double click or the restore button restore it.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    const isRestoreKey = isMaximized && event.key === 'Escape' && !event.defaultPrevented
    if (!isRestoreKey || attention?.state === 'running') return
    event.preventDefault()
    stage.toggleMaximize(cardId)
  }
  const onHeadDoubleClick = (event: ReactMouseEvent<HTMLElement>): void => {
    const isOnControl = event.target instanceof Element && event.target.closest('button[data-control], [role="tab"]') !== null
    if (!isOnControl) stage.toggleMaximize(cardId)
  }
  const onHeadClick = (): void => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    stage.focusCard(cardId, true)
  }
  // The header menu opens below the header, so it never covers the title (spec 4-12): from the pointer across for a
  // right click, from the header's outer corner for ⋮. The keyboard menu keys keep the menu service's own placement.
  const openHeadMenu = (pointerX?: number): void => {
    const header = head.current?.getBoundingClientRect()
    /* v8 ignore next -- the header is mounted while it takes input */
    if (header === undefined) return
    stage.openCardMenu(cardId, { x: pointerX ?? header.right, y: header.bottom })
  }
  const headMenu = menus.getTriggerProps({ kind: CANVAS_CARD_MENU_TARGET, value: { canvasId: stage.canvasId, cardId } }, {
    onContextMenu: (event) => {
      event.preventDefault()
      openHeadMenu(event.clientX)
    },
  })

  return <div
    ref={frame}
    className={css.card}
    data-oa-card={cardId}
    data-focused={isFocused ? '' : undefined}
    data-maximized={isMaximized ? '' : undefined}
    onKeyDown={onKeyDown}
    data-pinned={pinned === undefined ? undefined : ''}
    data-merge-source={isMergeSource ? '' : undefined}
    data-merge-target={isMergeTarget ? '' : undefined}
    style={cardStyle}
  >
    <div
      ref={head}
      className={css.head}
      data-oa-card-head=''
      onPointerDown={onHeadPointerDown}
      onClick={onHeadClick}
      onDoubleClick={onHeadDoubleClick}
      {...headMenu}
    >
      {tabs.length > 1
        ? <div ref={strip} className={css.tabs} role='tablist'>
          {tabs.map(tab => <div
            key={tabIdOf(tab)}
            className={css.tab}
            role='tab'
            aria-selected={tabIdOf(tab) === selected}
            data-tab={tabIdOf(tab)}
            onClick={(event) => {
              event.stopPropagation()
              if (suppressClick.current) {
                suppressClick.current = false
                return
              }
              stage.clickTab(cardId, tabIdOf(tab))
            }}
          >
            <TabLabel tab={tab} context={context} />
            <button
              type='button'
              className={css.tabClose}
              data-control=''
              aria-label={t('tab.close')}
              onClick={(event) => {
                event.stopPropagation()
                stage.closeTab(tabIdOf(tab))
              }}
            ><CloseIcon size={12} /></button>
          </div>)}
        </div>
        : shown !== undefined && <TabLabel tab={shown} context={context} />}
      {isMergeTarget && <span className={css.mergeInsert} data-oa-merge-insert='' />}
      {addKind !== undefined && <button
        type='button'
        className={css.headButton}
        data-control=''
        aria-label={t('card.add')}
        title={t('card.add')}
        onClick={(event) => {
          event.stopPropagation()
          stage.addTab(cardId, addKind)
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
          <path d="M7.5 1.5v12m-6-6h12" stroke="currentColor" strokeLinecap="round" />
        </svg>
      </button>}
      <span className={css.grow} />
      {!isMaximized && <button
        type='button'
        className={css.headButton}
        data-control=''
        data-hover-only={pinned === undefined ? '' : undefined}
        aria-pressed={pinned !== undefined}
        aria-label={pinned === undefined ? t('card.pin') : t('card.unpin')}
        title={pinned === undefined ? t('card.pin') : t('card.unpin')}
        onClick={(event) => {
          event.stopPropagation()
          stage.togglePin(cardId)
        }}
      ><PinIcon /></button>}
      <button
        type='button'
        className={css.headButton}
        data-control=''
        data-hover-only={isMaximized ? undefined : ''}
        aria-label={maximizeLabel}
        title={maximizeLabel}
        onClick={(event) => {
          event.stopPropagation()
          stage.toggleMaximize(cardId)
        }}
      >{isMaximized ? <RestoreIcon /> : <MaximizeIcon />}</button>
      <button
        type='button'
        className={css.headButton}
        data-control=''
        aria-label={t('card.more')}
        title={t('card.more')}
        aria-haspopup='menu'
        onClick={(event) => {
          event.stopPropagation()
          openHeadMenu()
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
          <circle cx="8" cy="3" r="1" />
          <circle cx="8" cy="8" r="1" />
          <circle cx="8" cy="13" r="1" />
        </svg>
      </button>
      <button
        type='button'
        className={css.headButton}
        data-control=''
        aria-label={t('card.close')}
        title={t('card.close')}
        onClick={(event) => {
          event.stopPropagation()
          stage.closeCard(cardId)
        }}
      ><CloseIcon size={16} /></button>
    </div>
    {shown === undefined && <NewComponentGrid cardId={cardId} context={context} />}
    {shown?.kind === 'component' && <ComponentContent key={shown.record.id} record={shown.record} context={context} />}
    {shown?.kind === 'placeholder' && <PlaceholderContent key={shown.placeholder.id} placeholder={shown.placeholder} context={context} />}
    {!isMaximized && EDGES.map(edge => (
      <div key={edge} className={css.resize} data-edge={edge} onPointerDown={onResizePointerDown(edge)} />
    ))}
  </div>
}
