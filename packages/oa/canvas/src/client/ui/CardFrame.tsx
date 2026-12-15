/**
 * One card: its frame, header (a title row with one tab, a tab strip with several; spec「对话卡用标题行式卡头」),
 * edges to resize and the content of its shown tab. Dragging moves only the element's style; the record is written
 * once when the pointer is released.
 * @module
 */
import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { CardId, ComponentId } from '../../types.ts'
import type { WorldRect } from '../../layout/world.ts'
import type { DrawnCard, DrawnTab } from '../canvas-model.ts'
import { DRAG_THRESHOLD_PX, resizedRect, type ResizeEdge } from '../stage.ts'
import { CANVAS_CARD_MENU_TARGET } from '../../contract.ts'
import { ComponentContent, NewComponentGrid, PlaceholderContent, type CardContext } from './CardContent.tsx'
import css from './Canvas.module.css'
import { useObserved } from './use-observed.ts'

const EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const NO_TITLE: HostObservable<string | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }

/** Follow one pointer from a press: `move` gets the screen distance from the press, `end` whether it moved at all. */
function trackPointer(
  event: ReactPointerEvent<HTMLElement>,
  move: (dx: number, dy: number) => void,
  end: (hasMoved: boolean, dx: number, dy: number) => void,
): void {
  const element = event.currentTarget
  const { pointerId, clientX: startX, clientY: startY } = event
  element.setPointerCapture(pointerId)
  let hasMoved = false
  let last = { dx: 0, dy: 0 }
  const onMove = (next: PointerEvent): void => {
    last = { dx: next.clientX - startX, dy: next.clientY - startY }
    hasMoved ||= Math.hypot(last.dx, last.dy) >= DRAG_THRESHOLD_PX
    if (hasMoved) move(last.dx, last.dy)
  }
  const onUp = (): void => {
    element.removeEventListener('pointermove', onMove)
    element.removeEventListener('pointerup', onUp)
    element.removeEventListener('pointercancel', onUp)
    end(hasMoved, last.dx, last.dy)
  }
  element.addEventListener('pointermove', onMove)
  element.addEventListener('pointerup', onUp)
  element.addEventListener('pointercancel', onUp)
}

function tabIdOf(tab: DrawnTab): ComponentId {
  return tab.kind === 'component' ? tab.record.id : tab.placeholder.id
}

function TabLabel({ tab, context }: { readonly tab: DrawnTab; readonly context: CardContext }) {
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
    {type !== undefined && <span className={css.icon}>{renderSlot('canvas.component.icon', { size: 14 }, { entryKey: type.implementation })}</span>}
    <span className={css.title}>{isCreating ? t('tab.creating') : label}</span>
  </>
}

/**
 * One card on the canvas.
 * @param props - the drawn card, whether it is focused, the menu bindings and the card context.
 * @returns the card.
 */
export function CardFrame({ card, isFocused, menus, context }: {
  readonly card: DrawnCard
  readonly isFocused: boolean
  readonly menus: ContextMenuBindings
  readonly context: CardContext
}) {
  const { stage, t } = context
  const frame = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)
  const { record, tabs, selected } = card
  const cardId: CardId = record.id
  const rect: WorldRect = { x: record.x, y: record.y, w: record.w, h: record.h }
  const shown = tabs.find(tab => tabIdOf(tab) === selected)
  const addKind = shown?.kind === 'component' ? shown.record.kind : shown?.placeholder.type.kind
  const canAdd = addKind !== undefined && stage.registry.effective(addKind)?.create !== undefined

  const applyRect = (next: WorldRect): void => {
    const style = frame.current?.style
    /* v8 ignore next -- a drag only starts on a mounted card */
    if (style === undefined) return
    style.left = `${String(next.x)}px`
    style.top = `${String(next.y)}px`
    style.width = `${String(next.w)}px`
    style.height = `${String(next.h)}px`
  }
  const zoom = (): number => stage.viewport.camera.getSnapshot().zoom

  const onHeadPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    const isPlainPress = event.button === 0 && !event.metaKey
    const isOnControl = event.target instanceof Element && event.target.closest('button[data-control]') !== null
    if (!isPlainPress || isOnControl) return
    trackPointer(event, (dx, dy) => {
      applyRect({ ...rect, x: rect.x + dx / zoom(), y: rect.y + dy / zoom() })
    }, (hasMoved, dx, dy) => {
      suppressClick.current = hasMoved
      if (hasMoved) stage.placeCard(cardId, { ...rect, x: rect.x + dx / zoom(), y: rect.y + dy / zoom() })
    })
  }
  const onResizePointerDown = (edge: ResizeEdge) => (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    const min = stage.minSizeOf(card)
    const resized = (dx: number, dy: number): WorldRect => resizedRect(rect, edge, { x: dx / zoom(), y: dy / zoom() }, min)
    trackPointer(event, (dx, dy) => { applyRect(resized(dx, dy)) }, (hasMoved, dx, dy) => {
      if (hasMoved) stage.placeCard(cardId, resized(dx, dy))
    })
  }
  const onHeadClick = (): void => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    stage.focusCard(cardId, true)
  }
  const headMenu = menus.getTriggerProps({ kind: CANVAS_CARD_MENU_TARGET, value: { canvasId: stage.canvasId, cardId } })

  return <div
    ref={frame}
    className={css.card}
    data-oa-card={cardId}
    data-focused={isFocused ? '' : undefined}
    style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: record.z }}
  >
    <div className={css.head} data-oa-card-head='' onPointerDown={onHeadPointerDown} onClick={onHeadClick} {...headMenu}>
      {tabs.length > 1
        ? <div className={css.tabs} role='tablist'>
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
            >×</button>
          </div>)}
        </div>
        : shown !== undefined && <TabLabel tab={shown} context={context} />}
      <span className={css.grow} />
      {canAdd && <button
        type='button'
        className={css.headButton}
        data-control=''
        aria-label={t('card.add')}
        title={t('card.add')}
        onClick={(event) => {
          event.stopPropagation()
          stage.addTab(cardId, addKind)
        }}
      >+</button>}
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
      >×</button>
    </div>
    {shown === undefined && <NewComponentGrid cardId={cardId} context={context} />}
    {shown?.kind === 'component' && <ComponentContent key={shown.record.id} record={shown.record} context={context} />}
    {shown?.kind === 'placeholder' && <PlaceholderContent key={shown.placeholder.id} placeholder={shown.placeholder} context={context} />}
    {EDGES.map(edge => <div key={edge} className={css.resize} data-edge={edge} onPointerDown={onResizePointerDown(edge)} />)}
  </div>
}
