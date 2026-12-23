/** The signs of a state and the tinted tiles that tell kinds apart. */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import css from './parts.module.css'

/** What a thing on a card is in: each has a sign and a color of its own, and words beside it. */
export type CardState = 'passed' | 'failed' | 'warning' | 'skipped' | 'running' | 'waiting' | 'merged'

const SIGNS: Readonly<Record<Exclude<CardState, 'running' | 'waiting'>, string>> = {
  passed: 'm4.8 8.2 2.2 2.2 4.3-4.6', merged: 'm4.8 8.2 2.2 2.2 4.3-4.6', failed: 'm5.5 5.5 5 5m0-5-5 5', skipped: 'M5 8h6',
  warning: 'M8 4.5v4.2M8 11.3v.1',
}

/**
 * Draw the sign of a state: a filled circle, a turning ring, or an empty one.
 * @param props.state - the state.
 * @param props.size - 16 in rows, 20 in lists, 36 in a card's heading.
 * @returns the sign; the words beside it say the same.
 */
export function StateMark({ state, size = 16 }: { state: CardState; size?: 16 | 20 | 36 }): ReactNode {
  const isRing = state === 'running' || state === 'waiting'
  return (
    <svg className={clsx(css.mark, css[state])} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" data-card-state={state}>
      <circle cx="8" cy="8" r={isRing ? 6.5 : 7.5} />
      {state === 'running' && <path d="M8 1.5A6.5 6.5 0 0 1 14.5 8" />}
      {!isRing && <path d={SIGNS[state]} />}
    </svg>
  )
}

const glyph = (children: ReactNode): ReactNode => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

/** Runs something again. */
export const AgainMark: ReactNode = glyph(<path d="m8 5.5 10.5 6.5L8 18.5z" fill="currentColor" />)
/** Stops what runs. */
export const StopMark: ReactNode = glyph(<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />)
/** Opens a file. */
export const FileMark: ReactNode = glyph(<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />)
/** Opens a page. */
export const LinkMark: ReactNode = glyph(<path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />)

/** The colors of a tile. They tell kinds apart and say nothing about good or bad. */
export type TileHue = 'blue' | 'teal' | 'violet' | 'green' | 'gray'

/**
 * Draw a tinted tile.
 * @param props.hue - its color.
 * @param props.children - an icon, or the first letter of a name.
 * @returns the tile.
 */
export function Tile({ hue, children }: { hue: TileHue; children: ReactNode }): ReactNode {
  return <span className={clsx(css.tile, css[hue])} aria-hidden="true">{children}</span>
}
