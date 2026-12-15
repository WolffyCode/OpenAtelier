/**
 * The canvas name in the floating island (spec 3-01, `ISLAND_ORDER.canvasName`): a badge in the canvas color with its
 * first letter, then the name. 1a has one canvas, so it is only shown; switching comes with multiple canvases.
 * @module
 */
import type { CSSProperties } from 'react'
import type { HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './Canvas.module.css'

/** What the island item injects: the shown canvas's name and color. */
export type CanvasNameInjected = {
  readonly hooks: { readonly canvasLabel: HostObservable<{ readonly name: string; readonly color: string } | undefined> }
}

/**
 * The island item.
 * @param props - the canvas label hook.
 * @returns the badge and the name.
 */
export function CanvasName({ useCanvasLabel }: InjectFace<CanvasNameInjected>) {
  const label = useCanvasLabel(value => value)
  if (label === undefined) return null
  const badgeStyle = { '--oa-canvas-color': label.color } as CSSProperties
  return <span className={css.canvasName} data-oa-canvas-name=''>
    <span className={css.badge} style={badgeStyle} aria-hidden='true'>{label.name.slice(0, 1)}</span>
    <span>{label.name}</span>
  </span>
}
