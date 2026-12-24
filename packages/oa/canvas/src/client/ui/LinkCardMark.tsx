/**
 * What the linkage marks a card with (S9 二): the outline of a target of the open panel's card, and while a scene picks
 * its card, the light on the card under the pointer or the shade on the others. The outline and the light are the
 * card's own shadow, the shade its own filter (联动.html .card.dest, .card.pickhot, .dimcards): a card's shadow is not
 * clipped by its own overflow, and it goes with the card's place in the stack, so a card over it hides it (主人 12-19).
 * Only the chip saying what a press or letting go does there is an element, inside the card.
 * @module
 */
import { useMemo } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { CardId } from '../../types.ts'
import type { CardLinkMark } from '../link-model.ts'
import type { CardContext } from './CardContent.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/**
 * The mark the linkage gives a card now.
 * @param cardId - the card.
 * @param context - the card context.
 * @returns the mark; undefined while it gives none, or while a card is maximized (nothing of the linkage shows then,
 *   S9 三).
 */
export function useLinkMark(cardId: CardId, context: CardContext): CardLinkMark | undefined {
  const { stage } = context
  const markOf = useMemo(() => stage.model.links.cardMark(cardId), [stage, cardId])
  return useObserved(markOf)
}

/**
 * The colour a mark is drawn in, as the card's --link-color.
 * @param mark - the card's mark.
 * @returns a CSS colour; undefined for no mark and for the shade, which has none.
 */
export function linkMarkColor(mark: CardLinkMark | undefined): string | undefined {
  if (mark === undefined || mark.kind === 'pick-dim') return undefined
  return paletteVar(mark.item.color)
}

/**
 * The chip on the card under the pointer (联动.html .picklbl), 48 down and 14 from the right: 「开到这张」 while picking,
 * what letting go does while a conversation is dragged over it.
 * @param props - the card's mark and the card context.
 * @returns the chip; nothing on any other card.
 */
export function LinkPickChip({ mark, context }: { readonly mark: CardLinkMark | undefined; readonly context: CardContext }) {
  if (mark?.kind !== 'pick-target' && mark?.kind !== 'drop-target') return null
  return <span className={css.pickChip} data-oa-link-pick-chip=''>
    <Icon name='link-chain' size={14} />{mark.kind === 'drop-target' ? mark.label : context.t('link.pickHere')}
  </span>
}
