/**
 * The dots at the canvas's edges (S11 2.6, 图 14): where each goes comes from `edge-dots.ts`; this draws them, opens a
 * dot into its strip (dot, card name, what it is, arrow) while pointed at, and flies to the card when pressed.
 * @module
 */
import { useState, type CSSProperties } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { COUNT_DOT_INSET_PX, DOT_INSET_PX, type EdgeDot } from '../edge-dots.ts'
import type { StageController } from '../stage.ts'
import css from './EdgeDots.module.css'
import { useObserved } from './use-observed.ts'

/**
 * Where a dot's strip goes: flush with the bar on the dot's edge, centered on the dot along it.
 * @param dot - the dot.
 * @returns the strip's position.
 */
function stripPlace(dot: EdgeDot): CSSProperties {
  const inset = dot.cards.length > 1 ? COUNT_DOT_INSET_PX : DOT_INSET_PX
  const place = {
    right: { left: dot.x + inset, top: dot.y },
    left: { left: dot.x - inset, top: dot.y },
    top: { left: dot.x, top: dot.y - inset },
    bottom: { left: dot.x, top: dot.y + inset },
  }[dot.side]
  return { left: `${String(place.left)}px`, top: `${String(place.top)}px` }
}

/**
 * The dots of the canvas shown.
 * @param props - the dots and the stage.
 * @returns the dots; nothing while there are none.
 */
export function EdgeDots({ dots, stage }: { readonly dots: HostObservable<readonly EdgeDot[]>; readonly stage: StageController }) {
  const shown = useObserved(dots)
  const [pointed, setPointed] = useState<string | undefined>(undefined)
  if (shown.length === 0) return null
  return <div className={css.layer} data-oa-edge-dots=''>
    {shown.map((dot) => {
      const [first] = dot.cards
      /* v8 ignore next -- a dot always has a card */
      if (first === undefined) return null
      const id = dot.cards.join(' ')
      const go = () => { stage.revealCard(first) }
      if (pointed === id) {
        return <button
          key={id}
          type='button'
          className={css.strip}
          data-side={dot.side}
          data-level={dot.mark.level}
          data-oa-edge-strip={first}
          style={stripPlace(dot)}
          onPointerLeave={() => { setPointed(undefined) }}
          onClick={go}
        >
          <span className={css.stripDot} aria-hidden='true' />
          <span className={css.name}>{stage.model.cardNameOf(first)?.name ?? ''}</span>
          <span className={css.word}>{dot.mark.word}</span>
          <Icon name='general/chevronRight' size={14} />
        </button>
      }
      const count = dot.cards.length > 1 ? String(dot.cards.length) : undefined
      return <button
        key={id}
        type='button'
        className={css.dot}
        data-level={dot.mark.level}
        data-count={count}
        data-oa-edge-dot={first}
        aria-label={`${stage.model.cardNameOf(first)?.name ?? ''} · ${dot.mark.word}`}
        style={{ left: `${String(dot.x)}px`, top: `${String(dot.y)}px` }}
        onPointerEnter={() => { setPointed(id) }}
        onClick={go}
      >{count}</button>
    })}
  </div>
}
