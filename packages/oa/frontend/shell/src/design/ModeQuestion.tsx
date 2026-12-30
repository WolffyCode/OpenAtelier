/** Asked before a change of mode moves cards into the range: what happens, in words and in two sketches. */
import { useId, type ReactNode } from 'react'
import type { CanvasRecord, ModeChange, WorldRect } from '@openatelier/frontend-canvas'
import { Icon, SettingsQuestion } from '@openatelier/frontend-ui-react'
import { modes } from '../commands.ts'
import type { ModeQuestion as Question } from './page-model.ts'
import css from './ModeSketch.module.css'
import page from './CanvasDesignPage.module.css'

/** Each sketch is this wide at the shape of a window. */
const WIDTH_PX = 168
const ASPECT = 1.6
/** Room kept around what a sketch draws, as a share of its larger side. */
const ROOM_SHARE = .06
/** In pixels of the canvas. */
const CARD_RADIUS = 10
const CARD_HEAD = 38

const summaries = {
  free: '',
  right: '画布上下到窗口为止，只往右长，固定 100%；卡怎么摆、拖、叠都跟现在一样。',
  down: '画布左右到窗口为止，只往下长，固定 100%；卡怎么摆、拖、叠都跟现在一样。',
  fixed: '画布就是这一屏，不能平移、缩放；卡怎么摆、拖、叠都跟现在一样。',
}
const movements = {
  free: '',
  right: '贴着最近的边，贴上去会叠就顺着往右找空位。',
  down: '贴着最近的边，贴上去会叠就顺着往下找空位。',
  fixed: '挪到这一屏的空位上，找不到就贴在边上。',
}

/** Everything that is drawn, with room around it, at the shape of the sketch. */
function frameOf(rects: readonly WorldRect[]): WorldRect {
  const left = Math.min(...rects.map(rect => rect.x))
  const top = Math.min(...rects.map(rect => rect.y))
  const drawnWidth = Math.max(...rects.map(rect => rect.x + rect.w)) - left
  const drawnHeight = Math.max(...rects.map(rect => rect.y + rect.h)) - top
  const room = 2 * ROOM_SHARE * Math.max(drawnWidth, drawnHeight)
  const w = Math.max(drawnWidth + room, (drawnHeight + room) * ASPECT)
  const h = w / ASPECT
  return { x: left + drawnWidth / 2 - w / 2, y: top + drawnHeight / 2 - h / 2, w, h }
}

/** The open sides of the range run past the edges of the sketch. */
function rangeIn({ left, top, right, bottom }: ModeChange['bounds'], frame: WorldRect): WorldRect {
  const past = Math.max(frame.w, frame.h)
  const x = left ?? frame.x - past
  const y = top ?? frame.y - past
  return { x, y, w: (right ?? frame.x + frame.w + past) - x, h: (bottom ?? frame.y + frame.h + past) - y }
}
const outline = ({ x, y, w, h }: WorldRect) => `M${x} ${y}h${w}v${h}h${-w}z`

function Rect({ rect: { x, y, w, h }, className, radius }: {
  readonly rect: WorldRect
  readonly className: string | undefined
  readonly radius?: number
}) {
  return <rect className={className} x={x} y={y} width={w} height={h} rx={radius} />
}
function Card({ rect, isMoved = false }: { readonly rect: WorldRect; readonly isMoved?: boolean }) {
  return <g data-moved={isMoved ? '' : undefined}>
    <Rect rect={rect} className={css.card} radius={CARD_RADIUS} />
    <Rect rect={{ ...rect, h: Math.min(CARD_HEAD, rect.h) }} className={css.head} radius={CARD_RADIUS} />
  </g>
}
function Sketch({ label, frame, children }: { readonly label: string; readonly frame: WorldRect; readonly children: ReactNode }) {
  return <figure className={css.labelled} role="img" aria-label={label}>
    <svg className={css.sketch} width={WIDTH_PX} height={WIDTH_PX / ASPECT} viewBox={[frame.x, frame.y, frame.w, frame.h].join(' ')}>
      {children}
    </svg>
    <figcaption aria-hidden="true">{label}</figcaption>
  </figure>
}

/** The canvas now and after: the cards that have to move are framed, and an arrow leads to where they go. */
function Sketches({ change: { canvas, window, bounds, moves }, before }: { readonly change: ModeChange; readonly before: CanvasRecord }) {
  const arrow = useId()
  const moving = new Set(moves.map(({ card }) => card.id))
  const staying = before.cards.filter(card => !card.pinned && !moving.has(card.id))
  const frame = frameOf([window, ...staying, ...moves.flatMap(({ card, to }) => [card, to])])
  const range = rangeIn(bounds, frame)
  return <div className={css.sketches} data-oa-mode-sketch={canvas.mode}>
    <Sketch label="现在" frame={frame}>
      <Rect rect={range} className={css.range} />
      <Rect rect={window} className={css.window} radius={CARD_RADIUS * 2} />
      {staying.map(card => <Card key={card.id} rect={card} />)}
      {moves.map(({ card }) => <Card key={card.id} rect={card} isMoved />)}
    </Sketch>
    <Icon name="arrow-right" size={14} className={css.arrow} />
    <Sketch label="换完" frame={frame}>
      <defs>
        <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path className={css.arrowHead} d="M0 0L10 5L0 10z" />
        </marker>
      </defs>
      <path className={css.outside} fillRule="evenodd" d={outline(frame) + outline(range)} />
      <Rect rect={range} className={css.edge} />
      {staying.map(card => <Card key={card.id} rect={card} />)}
      {moves.map(({ card }) => <Rect key={card.id} rect={card} className={css.ghost} radius={CARD_RADIUS} />)}
      {moves.map(({ card, to }) => <Card key={card.id} rect={to} isMoved />)}
      {moves.map(({ card, to }) => <line key={card.id} className={css.path} markerEnd={`url(#${arrow})`}
        x1={card.x + card.w / 2} y1={card.y + card.h / 2} x2={to.x + to.w / 2} y2={to.y + to.h / 2} />)}
    </Sketch>
  </div>
}

export function ModeQuestion({ question: { change, before, answer } }: { readonly question: Question }) {
  const { mode, name } = change.canvas
  const label = modes.find(entry => entry.mode === mode)!.label
  const names = change.moves.map(({ card }) => '「' + (card.name || card.tabs[0]?.name || '对话') + '」').join('')
  return <SettingsQuestion title={'换成' + label + '？'} startsOn="confirm" holds="pictures" cancelLabel="取消" confirmLabel={'换成' + label}
    onCancel={() => { answer(false) }} onConfirm={() => { answer(true) }}>
    <div className={page.question}>
      <Sketches change={change} before={before} />
      <p>{summaries[mode]}</p>
      <p>有 <strong>{change.moves.length} 张卡</strong>在范围外：<strong>{names}</strong>。会挪进来：{movements[mode]}</p>
      <p>只换「{name}」这张画布。换回无限画布时，挪进来的卡不会自己回去。</p>
    </div>
  </SettingsQuestion>
}
