/** Card controls issue commands on the same stage that owns the card. @module */
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CardId, ComponentId } from '../../types.ts'
import type { CardContext } from './CardContent.tsx'
import { LinkButton } from './LinkButton.tsx'
import { TAB_ICON_SIZE } from './tab-strip.ts'
import { useObserved } from './use-observed.ts'
import css from './Canvas.module.css'

interface HeaderProps {
  readonly cardId: CardId
  readonly context: CardContext
}

/**
 * @param props - the tab and its canvas.
 * @returns the close action for this tab alone.
 */
export function CloseTab({ id, context }: { readonly id: ComponentId; readonly context: CardContext }) {
  const label = context.t('tab.close')
  return <Tooltip label={label} portal>
    <button type='button' className={css.tabClose} data-control='' data-oa-tab-close='' aria-label={label}
      onClick={(event) => {
        event.stopPropagation()
        context.stage.closeTab(id)
      }}
    ><Icon name='general/close' size={TAB_ICON_SIZE.close} /></button>
  </Tooltip>
}

/**
 * @param props - the destination card.
 * @returns the add button, after the tabs or in the window controls.
 */
export function AddTab({ cardId, context: { stage, t } }: HeaderProps) {
  const label = t('card.add')
  return <Tooltip label={label} detail={t('card.addDetail')} portal>
    <button type='button' className={css.headButton} data-control='' data-oa-add-tab='' aria-label={label}
      onClick={(event) => {
        event.stopPropagation()
        stage.addTab(cardId)
      }}
    ><Icon name='general/add' size={16} /></button>
  </Tooltip>
}

/**
 * @param props - the card, its canvas, and the two window modes.
 * @returns the group anchored to the end of the header.
 */
export function CardActions({ cardId, context, pinned, maximized }: HeaderProps & {
  readonly pinned: boolean
  readonly maximized: boolean
}) {
  const { stage, t } = context
  const keys = useObserved(context.headKeys)
  const pinLabel = pinned ? t('card.unpin') : t('card.pin')
  const maximizeLabel = maximized ? t('card.restore') : t('card.maximize')
  return <div className={css.headActions} data-oa-head-actions='' onClick={(event) => { event.stopPropagation() }}>
    {!maximized && <Tooltip label={pinLabel} detail={pinned ? t('card.unpinDetail') : t('card.pinDetail')} portal>
      <button type='button' className={css.headButton} data-control='' aria-label={pinLabel}
        aria-pressed={pinned} onClick={() => { stage.togglePin(cardId) }}>
        <Icon name={pinned ? 'pin-filled' : 'general/pin'} size={16} />
      </button>
    </Tooltip>}
    <LinkButton cardId={cardId} context={context} />
    {maximized && <AddTab cardId={cardId} context={context} />}
    <Tooltip label={maximizeLabel} shortcutKeys={keys.maximize} portal>
      <button type='button' className={css.headButton} data-control='' aria-label={maximizeLabel}
        onClick={() => { stage.toggleMaximize(cardId) }}>
        <Icon name={maximized ? 'restore-arrows' : 'max-arrows'} size={16} />
      </button>
    </Tooltip>
    {!maximized && <Tooltip label={t('card.close')} shortcutKeys={keys.close} portal>
      <button type='button' className={css.headButton} data-control='' data-oa-card-close='' aria-label={t('card.close')}
        onClick={() => { stage.closeCard(cardId) }}>
        <Icon name='general/close' size={16} />
      </button>
    </Tooltip>}
  </div>
}
