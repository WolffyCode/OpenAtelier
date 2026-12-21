/** A scaled, inert illustration framed by the actual editable bars. @module */
import type { MouseEvent, ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarEdge, BarLayout, BarSegment } from '../contract.ts'
import { BAR_SEGMENTS, hasButtons, spotOf } from './bar-layout.ts'
import { lastSpot, type BarChooserModel, type ChooserGesture } from './bar-chooser-model.ts'
import { previewHit } from './bar-preview-geometry.ts'
import type { ShellLocaleKey } from './locales.ts'
import css from './BarChooser.module.css'

interface PreviewProps {
  readonly layout: BarLayout
  readonly model: BarChooserModel
  readonly active: ChooserGesture
  readonly line: number
  readonly button: (id: string, part: BarSegment) => ReactNode
  readonly t: Translate<ShellLocaleKey>
}

const ZONES = [
  { edge: 'top', segment: 'start', label: 'chooser.topStart', x: 210, y: 6, width: 470, height: 28 },
  { edge: 'top', segment: 'end', label: 'chooser.topEnd', x: 760, y: 6, width: 664, height: 28 },
  { edge: 'left', segment: undefined, label: 'bar.edge.left', x: 8, y: 46, width: 32, height: 808 },
  { edge: 'right', segment: undefined, label: 'bar.edge.right', x: 1400, y: 46, width: 32, height: 808 },
  { edge: 'bottom', segment: undefined, label: 'bar.edge.bottom', x: 48, y: 868, width: 1344, height: 28 },
] as const
const WIDTH = 1440
const HEIGHT = 900

function Scene({ inset }: { readonly inset: boolean }) {
  return <div className={css.scene} aria-hidden="true" data-inset={inset || undefined}>
    <div className={css.lights}><i /><i /><i /></div>
    <span className={css.canvas}><i /> Workspace ⌄</span>
    <div className={css.sample}>
      <div className={css.chat}><strong>◫　session.ts　 ⛓ 2</strong>
        <p>session.ts　 ·　 middleware.ts</p><div className={css.bubble}>refreshToken　 ·　 15 min</div>
        <p>✓　session.ts　 +9　−3</p><p>✓　pnpm test auth</p>
        <div className={css.lines} /><div className={css.compose}>＋　　　　　　　　　　　　↑</div>
      </div>
      <div className={css.code}><strong>〈〉 session.ts　　 middleware.ts　　 ＋</strong>
        <pre>{'  1   import { session } from "./session"\n  2   import { request } from "./request"\n  3\n  4   export function refresh() {\n  5     const now = Date.now()\n  6     session.update(now)\n  7     return session\n  8   }'}</pre>
      </div>
      <div ><strong>◫　session.test.ts</strong><div className={css.lines} /><p>✓　12 / 12</p></div>
      <div className={css.grid}>{['◫','▱','〈〉','▤','>_','◎','⑂','±','▥'].map(mark => <span key={mark}>{mark}</span>)}</div>
    </div>
  </div>
}

/**
 * @param props - current registered placements and the gesture shared with the tray.
 * @returns four edges, with separate targets on the left and right of the title bar.
 */
export function BarPreview({ layout, model, active, line, button, t }: PreviewProps) {
  const dragging = active.kind === 'dragging'
  const target = dragging ? active.target : undefined
  const removing = dragging && !target && spotOf(layout, active.id) !== undefined

  function place(event: MouseEvent<HTMLElement>, edge: BarEdge, segment: BarSegment | undefined, empty: boolean) {
    if (active.kind !== 'picked') return
    const hit = previewHit(event.currentTarget, event.clientX, event.clientY, active.id)
    const spot = empty || !event.detail ? lastSpot(edge, segment) : hit?.spot
    if (spot) model.placePicked(spot)
  }

  return <div className={css.preview} data-preview="" data-dragging={dragging || undefined}>
    <Scene inset={hasButtons(layout.left)} />
    {ZONES.map(({ edge, segment, label, x, y, width, height }) => {
      const vertical = width < height
      const row = layout[edge]
      const empty = segment ? !row[segment].length : !hasButtons(row)
      const hot = target?.edge === edge && (!segment || target.segment === segment)
      const name = t(label)
      const parts = segment ? [segment] : BAR_SEGMENTS
      return <div key={label} className={css.zone} data-zone={edge} data-segment={segment} data-hot={hot || undefined}
        data-vertical={vertical || undefined} data-empty={empty || undefined}
        style={{ left: String(x / WIDTH * 100) + '%', top: String(y / HEIGHT * 100) + '%', width: String(width / WIDTH * 100) + '%', height: String(height / HEIGHT * 100) + '%' }}>
        <button type="button" className={css.target} data-target={label} aria-label={name}
          onClick={(event) => { place(event, edge, segment, empty) }}>
          {empty && (hot ? t('bar.dropOn', { edge: name }) : name)}
        </button>
        <div className={css.run} data-run="" onClick={(event) => { place(event, edge, segment, empty) }}>
          {parts.map(part => <div className={css.part} key={part} data-end={part === 'end' || undefined}>
            {row[part].map(id => button(id, part))}
          </div>)}
        </div>
        {hot && <span data-line="" className={css.line} style={vertical ? { top: line } : { left: line }} />}
      </div>
    })}
    {removing && <span className={css.release}>{t('chooser.release')}</span>}
  </div>
}
