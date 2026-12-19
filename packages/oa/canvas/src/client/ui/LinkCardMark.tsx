/**
 * What the linkage marks a card with (S9 二): the outline of a target of the open panel's card, and while a scene picks
 * its card, the light on the card under the pointer or the shade on the others. The outline and the light are the
 * card's own shadow, the shade its own filter (联动.html .card.dest, .card.pickhot, .dimcards): a card's shadow is not
 * clipped by its own overflow, and it goes with the card's place in the stack, so a card over it hides it (主人 12-19).
 * Only the 「开到这张」 chip is an element, inside the card.
 * @module
 */
import { useLayoutEffect, useMemo, type RefObject } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CardId } from '../../types.ts'
import type { CardLinkMark } from '../link-model.ts'
import { linkColorOf } from '../link-classes.ts'
import type { CardContext } from './CardContent.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/** The card's variable the mark's shadow is drawn in; React's style never names it, so writing it here is safe. */
const LINK_COLOR_VARIABLE = '--link-color'

/**
 * The mark the linkage gives a card now, its colour written on the card for the card's own rules to draw.
 * @param cardId - the card.
 * @param context - the card context.
 * @param frame - the card's element.
 * @returns the mark; undefined while it gives none, or while a card is maximized (nothing of the linkage shows then,
 *   S9 三).
 */
export function useLinkMark(cardId: CardId, context: CardContext, frame: RefObject<HTMLDivElement | null>): CardLinkMark | undefined {
  const { stage } = context
  const markOf = useMemo(() => stage.model.links.cardMark(cardId), [stage, cardId])
  const observed = useObserved(markOf)
  const maximized = useObserved(stage.model.maximized)
  const mark = maximized === undefined ? observed : undefined
  const color = colorOf(mark)
  useLayoutEffect(() => {
    const element = frame.current
    if (element === null) return
    if (color === undefined) element.style.removeProperty(LINK_COLOR_VARIABLE)
    else element.style.setProperty(LINK_COLOR_VARIABLE, color)
  }, [frame, color])
  return mark
}

function colorOf(mark: CardLinkMark | undefined): string | undefined {
  if (mark === undefined || mark.kind === 'pick-dim') return undefined
  if (mark.kind === 'pick-target') return linkColorOf([mark.scene])
  return linkColorOf(mark.scenes)
}

/**
 * The 「开到这张」 chip on the card under the pointer while picking (联动.html .picklbl): 48 down, 14 from the right.
 * @param props - the card's mark and the card context.
 * @returns the chip; nothing on any other card.
 */
export function LinkPickChip({ mark, context }: { readonly mark: CardLinkMark | undefined; readonly context: CardContext }) {
  if (mark?.kind !== 'pick-target') return null
  return <span className={css.pickChip} data-oa-link-pick-chip=''>
    <Icon name='link-chain' size={14} />{context.t('link.pickHere')}
  </span>
}
