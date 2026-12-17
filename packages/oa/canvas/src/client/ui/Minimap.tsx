/**
 * The minimap (C4, S11 1.7, S6 6): every card on the canvas shown and the view, fitted by their shape into 220 × 140
 * with 8 around, in the corner of the canvas nearest the zoom control. It is drawn in world coordinates: while the
 * camera moves only the view box and the view's frame are written, outside React, as the world follows the camera.
 * @module
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import { boundsOf, viewportOf, type WorldRect } from '../../layout/world.ts'
import type { StageController } from '../stage.ts'
import css from './Minimap.module.css'
import { useObserved } from './use-observed.ts'

/** The box the map is fitted into, and the room around it, in screen pixels (S11 1.7). */
const BOX = { width: 220, height: 140, pad: 8 } as const
/** How round a card's block is, in screen pixels. */
const CARD_RADIUS_PX = 1.5
/** The minimap keeps this far from the canvas's edges and from the zoom control (S11 1.7). */
const INSET_PX = 12

/**
 * The corner of the canvas nearest the zoom control (S11 1.7): 12 in from the bars on that side, and 12 past the
 * control itself when it lies on the canvas in that corner rather than in a bar.
 * @param stage - the canvas element.
 * @returns where the minimap goes.
 */
function cornerNearZoom(stage: HTMLElement): CSSProperties {
  // The zoom control, on the canvas or on a bar (乙 C2), is the one element marked so.
  const control = stage.ownerDocument.querySelector('[data-oa-zoom-chip]')
  const area = stage.getBoundingClientRect()
  const zoom = control?.getBoundingClientRect()
  const isRight = zoom === undefined || zoom.left + zoom.width / 2 >= area.left + area.width / 2
  const isBottom = zoom !== undefined && zoom.top + zoom.height / 2 >= area.top + area.height / 2
  const across: CSSProperties = isRight
    ? { right: `calc(${String(INSET_PX)}px + var(--oa-bar-right, 0px))` }
    : { left: `calc(${String(INSET_PX)}px + var(--oa-bar-left, 0px))` }
  // A control drawn on the canvas holds that corner: the minimap goes just past it, on the side away from the edge.
  if (zoom !== undefined && control !== null && stage.contains(control)) {
    const past = isBottom ? area.bottom - zoom.top : zoom.bottom - area.top
    return { ...across, ...isBottom ? { bottom: past + INSET_PX } : { top: past + INSET_PX } }
  }
  const down: CSSProperties = isBottom
    ? { bottom: `calc(${String(INSET_PX)}px + var(--oa-bar-bottom, 0px))` }
    : { top: `calc(${String(INSET_PX)}px + var(--oa-bar-top, 0px))` }
  return { ...across, ...down }
}

/**
 * The minimap of the canvas shown, while it or a card moves.
 * @param props - the stage.
 * @returns the minimap; nothing while it is not up.
 */
export function Minimap({ stage }: { readonly stage: StageController }) {
  const { minimap } = stage
  const phase = useObserved(minimap.phase)
  const cards = useObserved(minimap.cards)
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const view = useRef<SVGRectElement>(null)
  const [corner, setCorner] = useState<CSSProperties | undefined>(undefined)
  const isUp = phase !== 'hidden'
  // The corner is found each time the minimap comes up: the zoom control may have moved since.
  useLayoutEffect(() => {
    const element = box.current?.closest<HTMLElement>('[data-oa-canvas]')
    if (!isUp || element === null || element === undefined) return
    setCorner(cornerNearZoom(element))
  }, [isUp])
  useLayoutEffect(() => {
    const element = box.current
    const map = svg.current
    const frame = view.current
    if (!isUp || element === null || map === null || frame === null) return undefined
    const { camera, area } = stage.camera
    const rects: WorldRect[] = cards.map(card => card.rect)
    const draw = (): void => {
      const seen = viewportOf(camera.getSnapshot(), area.getSnapshot())
      const content = boundsOf([...rects, seen]) ?? seen
      const scale = Math.min(BOX.width / content.w, BOX.height / content.h)
      const pad = BOX.pad / scale
      element.style.width = `${String(Math.round(content.w * scale) + 2 * BOX.pad)}px`
      element.style.height = `${String(Math.round(content.h * scale) + 2 * BOX.pad)}px`
      map.setAttribute('viewBox', [content.x - pad, content.y - pad, content.w + 2 * pad, content.h + 2 * pad].join(' '))
      map.style.setProperty('--oa-minimap-radius', String(CARD_RADIUS_PX / scale))
      frame.setAttribute('x', String(seen.x))
      frame.setAttribute('y', String(seen.y))
      frame.setAttribute('width', String(seen.w))
      frame.setAttribute('height', String(seen.h))
    }
    draw()
    const releaseCamera = camera.subscribe(draw)
    const releaseArea = area.subscribe(draw)
    return () => {
      releaseCamera()
      releaseArea()
    }
  }, [stage, cards, isUp])
  if (!isUp) return null
  return <div ref={box} className={css.minimap} data-oa-minimap={phase} style={corner} aria-hidden='true'>
    <svg ref={svg} className={css.map}>
      {cards.map(card => <rect
        key={card.id}
        className={css.card}
        data-oa-minimap-card={card.isFocused ? 'focused' : ''}
        x={card.rect.x}
        y={card.rect.y}
        width={card.rect.w}
        height={card.rect.h}
        style={card.color === undefined ? undefined : { fill: paletteVar(card.color) }}
        vectorEffect='non-scaling-stroke'
      />)}
      <rect ref={view} className={css.view} data-oa-minimap-view='' vectorEffect='non-scaling-stroke' />
    </svg>
  </div>
}
