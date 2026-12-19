/**
 * What the linkage marks a card with (S9 二), drawn inside the card as its arrival light is: the outline of a target of
 * the open panel's card, and while a scene picks its card, the light on the card under the pointer or the shade on the
 * others. Drawn on the card, a mark goes with it and hides under the cards over it, as the rest of the card does (主人
 * 12-19: the outline of a card behind used to show through the card in front).
 * @module
 */
import { useMemo, type CSSProperties } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CardId } from '../../types.ts'
import { linkColorOf } from '../link-classes.ts'
import type { CardContext } from './CardContent.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/**
 * @param props - the card and the card context.
 * @returns the mark the linkage gives the card now; nothing while it gives none, or while a card is maximized.
 */
export function LinkCardMark({ cardId, context }: { readonly cardId: CardId; readonly context: CardContext }) {
  const { stage, t } = context
  const markOf = useMemo(() => stage.model.links.cardMark(cardId), [stage, cardId])
  const mark = useObserved(markOf)
  const maximized = useObserved(stage.model.maximized)
  // Nothing of the linkage shows over a maximized card (S9 三), its lines neither.
  if (mark === undefined || maximized !== undefined) return null
  if (mark.kind === 'pick-dim') return <span className={css.pickDim} data-oa-link-pick-dim={cardId} aria-hidden='true' />
  if (mark.kind === 'pick-target') {
    const style = { '--link-color': linkColorOf([mark.scene]) } as CSSProperties
    return <span className={css.pickTarget} data-oa-link-pick-target={cardId} style={style}>
      <span className={css.pickChip}><Icon name='link-chain' size={14} />{t('link.pickHere')}</span>
    </span>
  }
  const style = { '--link-color': linkColorOf(mark.scenes) } as CSSProperties
  return <span className={css.lineTarget} data-oa-link-target={cardId} style={style} aria-hidden='true' />
}
