/**
 * The canvas button at the start of the top row (S11 1.1, `BAR_CANVAS_SLOT`): a badge in the canvas color with its
 * first letter, then the name. It is only shown for now; the canvas dropdown comes with C7's second part.
 * @module
 */
import type { CSSProperties } from 'react'
import type { HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './Canvas.module.css'

/** What the canvas button injects: the shown canvas's name and color. */
export type CanvasNameInjected = {
  readonly hooks: { readonly canvasLabel: HostObservable<{ readonly name: string; readonly color: string } | undefined> }
}

/**
 * The canvas button.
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
