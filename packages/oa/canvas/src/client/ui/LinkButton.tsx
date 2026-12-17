/**
 * The card head's link button (S9 一, 卡片实现规格 5): a link chain, the number of cards this card is linked with in a
 * neutral badge (none while it is linked with none, no 「改过」 dot), pressed while its panel is open. The card head
 * puts it second, after the pin (K3); a narrow card's 「⋯」 reads the link model's `linkedCardCount` for its badge.
 * @module
 */
import { useMemo } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CardId } from '../../types.ts'
import type { CardContext } from './CardContent.tsx'
import canvasCss from './Canvas.module.css'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/**
 * How many cards a card is linked with, as a badge on the button that opens its links: the link button, or a narrow
 * card's 「⋯」 that folds it (卡片实现规格 5.1). Nothing while it is linked with none.
 * @param props - the card and the card context.
 * @returns the badge, or nothing.
 */
export function LinkCount({ cardId, context }: { readonly cardId: CardId; readonly context: CardContext }) {
  const links = context.stage.model.links
  const countSource = useMemo(() => links.linkedCardCount(cardId), [links, cardId])
  const count = useObserved(countSource)
  if (count === 0) return null
  return <span className={css.count} data-oa-link-count=''>{count}</span>
}

/**
 * The link button of a card.
 * @param props - the card and the card context.
 * @returns the button.
 */
export function LinkButton({ cardId, context }: { readonly cardId: CardId; readonly context: CardContext }) {
  const { stage, t } = context
  const links = stage.model.links
  const countSource = useMemo(() => links.linkedCardCount(cardId), [links, cardId])
  const count = useObserved(countSource)
  const panel = useObserved(links.panel)
  const isOpen = panel?.cardId === cardId && panel.componentId === undefined
  return <button
    type='button'
    className={`${canvasCss.headButton} ${css.button}`}
    data-control=''
    data-oa-link-button=''
    aria-label={t('link.button')}
    aria-expanded={isOpen}
    data-linked={count > 0 ? '' : undefined}
    onClick={(event) => {
      event.stopPropagation()
      links.showPanel(isOpen ? undefined : { cardId })
    }}
  >
    <Icon name='link-chain' size={16} />
    <LinkCount cardId={cardId} context={context} />
  </button>
}
