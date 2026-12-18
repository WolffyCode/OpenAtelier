/**
 * The light a card gives when a link of the user's opens into it (S9 规则表「新卡开在哪」: 到达时类色亮 900ms): a ring
 * and glow in the colour of what was opened, fading out. It reads the link model's arrival; a card drawn again after it
 * has faded (C11) does not light up again.
 * @module
 */
import type { CSSProperties } from 'react'
import type { CardId } from '../../types.ts'
import { linkClassOf } from '../link-classes.ts'
import { LINK_ARRIVAL_MS } from '../link-model.ts'
import type { CardContext } from './CardContent.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/**
 * @param props - the card and the card context.
 * @returns the glow while the card has just been arrived at, else nothing.
 */
export function LinkArrival({ cardId, context }: { readonly cardId: CardId; readonly context: CardContext }) {
  const arrival = useObserved(context.stage.model.links.arrival)
  if (arrival === undefined || arrival.cardId !== cardId) return null
  const isFresh = performance.now() - arrival.at < LINK_ARRIVAL_MS
  if (!isFresh) return null
  const color = linkClassOf(arrival.scene)?.color ?? 'var(--oa-link-line)'
  const style = { '--link-color': color, animationDuration: `${String(LINK_ARRIVAL_MS)}ms` } as CSSProperties
  // A new element per arrival plays the light again for the same card.
  return <span key={arrival.count} className={css.arrival} data-oa-link-arrival={arrival.scene} style={style} aria-hidden='true' />
}
