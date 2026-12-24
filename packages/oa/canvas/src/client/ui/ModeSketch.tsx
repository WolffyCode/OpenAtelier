/**
 * The sketch in the question before a mode switch moves cards in (S14 三, 图 08): now, and after. Now shows the
 * window and the new range dashed, the cards outside it framed in the primary tone; after darkens what is outside the
 * range and shows those cards where they go, a dashed outline left where they were and an arrow between.
 * @module
 */
import { useId, type ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CanvasBounds } from '../../extent.ts'
import { rangeInFrame, rectPath, sketchFrameOf } from '../../layout/sketch-frame.ts'
import { CARD_HEAD_HEIGHT, type WorldRect } from '../../layout/world.ts'
import css from './ModeSketch.module.css'

/** Each sketch is 168 wide (S14 三) at the window's shape. */
const SKETCH_WIDTH_PX = 168
const SKETCH_ASPECT = 1.6
/** A card's corner in world pixels. */
const CARD_RADIUS = 10

/** A card the switch moves in: where it is and where it goes. */
export interface SketchMove {
  readonly from: WorldRect
  readonly to: WorldRect
}

/** What the sketches draw, and how they are read out. */
export interface ModeSketchesProps {
  /** The window at 100%, in world pixels. */
  readonly window: WorldRect
  readonly range: CanvasBounds
  /** The cards that stay. */
  readonly staying: readonly WorldRect[]
  readonly moves: readonly SketchMove[]
  readonly nowLabel: string
  readonly afterLabel: string
}

/**
 * Now, an arrow, and after, side by side.
 * @param props - the window, the range, the cards and the labels.
 * @returns the two sketches.
 */
export function ModeSketches({ window, range, staying, moves, nowLabel, afterLabel }: ModeSketchesProps) {
  const frame = sketchFrameOf([window, ...staying, ...moves.flatMap(move => [move.from, move.to])], SKETCH_ASPECT)
  const rangeRect = rangeInFrame(range, frame)
  const arrowId = useId()
  const viewBox = `${String(frame.x)} ${String(frame.y)} ${String(frame.w)} ${String(frame.h)}`
  const size = { width: SKETCH_WIDTH_PX, height: SKETCH_WIDTH_PX / SKETCH_ASPECT }
  return <div className={css.sketches} data-oa-mode-sketch=''>
    <Sketch label={nowLabel}>
      <svg {...size} viewBox={viewBox} className={css.sketch}>
        <Rect rect={rangeRect} className={css.range} />
        <Rect rect={window} className={css.window} radius={CARD_RADIUS * 2} />
        {staying.map((card, index) => <Card key={index} rect={card} />)}
        {moves.map((move, index) => <Card key={index} rect={move.from} isMoved />)}
      </svg>
    </Sketch>
    <Icon name='arrow-right' size={14} className={css.arrow} />
    <Sketch label={afterLabel}>
      <svg {...size} viewBox={viewBox} className={css.sketch}>
        <defs>
          <marker id={arrowId} viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto'>
            <path d='M0 0L10 5L0 10z' className={css.arrowHead} />
          </marker>
        </defs>
        <path className={css.outside} fillRule='evenodd' d={`${rectPath(frame)}${rectPath(rangeRect)}`} />
        <Rect rect={rangeRect} className={css.edge} />
        {staying.map((card, index) => <Card key={index} rect={card} />)}
        {moves.map((move, index) => <Rect key={index} rect={move.from} className={css.ghost} radius={CARD_RADIUS} />)}
        {moves.map((move, index) => <Card key={index} rect={move.to} isMoved />)}
        {moves.map((move, index) => <line
          key={index}
          className={css.path}
          x1={move.from.x + move.from.w / 2}
          y1={move.from.y + move.from.h / 2}
          x2={move.to.x + move.to.w / 2}
          y2={move.to.y + move.to.h / 2}
          markerEnd={`url(#${arrowId})`}
        />)}
      </svg>
    </Sketch>
  </div>
}

/** A sketch over its label. */
function Sketch({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return <figure className={css.labelled} role='img' aria-label={label}>
    {children}
    <figcaption aria-hidden='true'>{label}</figcaption>
  </figure>
}

function Rect({ rect, className, radius }: { readonly rect: WorldRect; readonly className: string; readonly radius?: number }) {
  return <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={radius} className={className} />
}

function Card({ rect, isMoved = false }: { readonly rect: WorldRect; readonly isMoved?: boolean }) {
  return <g data-moved={isMoved ? '' : undefined}>
    <Rect rect={rect} className={css.card} radius={CARD_RADIUS} />
    <rect x={rect.x} y={rect.y} width={rect.w} height={Math.min(CARD_HEAD_HEIGHT, rect.h)} rx={CARD_RADIUS} className={css.head} />
  </g>
}
