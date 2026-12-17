/**
 * The cards tab (E4, S12 三, 卡片, 图 05): the open cards on the canvas shown under their names (卡片实现规格 8.1),
 * the card focused last first; a card with several tabs lists them indented under it. A card row goes to the card, a
 * tab row goes to the card and shows that tab. The order of focus lives in this window only.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardId, ComponentId } from '@openatelier/canvas/types'
import type { ComponentSummary } from '@openatelier/canvas/client/contract'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { RowBadge, SearchItem, SearchProvider, SearchRow } from '../contract.ts'

/** Cards come after the content tabs and before plugin tabs and commands (S12 三). */
export const CARDS_TAB_ORDER = 400
/** The glyph of a card whose kind no plugin registers now. */
const UNKNOWN_KIND_GLYPH = 'general/layout'

/** A tab listed under its card. */
interface TabItem extends SearchItem {
  readonly cardId: CardId
  readonly componentId: ComponentId
  readonly kind: string
  readonly isShown: boolean
}

/** A card. */
interface CardItem extends SearchItem {
  readonly cardId: CardId
  /** The tab it shows, whose kind and name the card row takes. */
  readonly kind: string
  readonly tabs: readonly TabItem[]
}

type CardsTabItem = CardItem | TabItem

function isCard(item: CardsTabItem): item is CardItem {
  return 'tabs' in item
}

/**
 * Follow which card was focused last, most recent first, for as long as the plugin runs.
 * @param ctx - the plugin context with the canvas.
 * @returns the order and its disposer.
 */
export function focusOrder(ctx: Context): { readonly order: ValueSource<readonly CardId[]>; readonly dispose: () => void } {
  const order = new ValueSource<readonly CardId[]>([])
  const note = (): void => {
    const focused = ctx.canvas.focused.getSnapshot()
    if (focused === undefined || order.getSnapshot()[0] === focused.cardId) return
    order.set([focused.cardId, ...order.getSnapshot().filter(id => id !== focused.cardId)])
  }
  note()
  return { order, dispose: ctx.canvas.focused.subscribe(note) }
}

/**
 * The cards tab.
 * @param ctx - the plugin context with the canvas.
 * @param t - the panel's copy.
 * @param order - the cards focused, latest first.
 * @returns the provider.
 */
export function cardsTab(ctx: Context, t: TranslateNS<'oaSearch'>, order: ValueSource<readonly CardId[]>): SearchProvider<CardsTabItem> {
  const kindLabel = (kind: string): string => ctx.canvas.kindOf(kind)?.label() ?? ''
  // Read when the list is drawn again (the panel opens, a card or the focus changes), not followed per tab.
  const titleOf = (component: ComponentSummary): string => ctx.canvas.titleOf(component.id)?.getSnapshot() || component.title
  const tabOf = (component: ComponentSummary, shown: ComponentId | undefined): TabItem => ({
    id: `tab:${component.id}`, cardId: component.cardId, componentId: component.id, kind: component.kind,
    isShown: component.id === shown, keys: { title: titleOf(component), subtitle: kindLabel(component.kind) },
  })
  const cards = derived([ctx.canvas.cards, ctx.canvas.components, order], () => {
    const components = ctx.canvas.components.getSnapshot()
    const rank = new Map(order.getSnapshot().map((id, at) => [id, at]))
    return ctx.canvas.cards.getSnapshot()
      .filter(card => card.status === 'open')
      .toSorted((left, right) => (rank.get(left.id) ?? Infinity) - (rank.get(right.id) ?? Infinity))
      .flatMap((card): CardItem[] => {
        const inCard = card.componentIds
          .map(id => components.find(component => component.id === id))
          .filter(component => component !== undefined)
        const shown = inCard.find(component => component.id === card.selected) ?? inCard[0]
        const name = ctx.canvas.cardNameOf(card.id)
        if (shown === undefined || name === undefined) return []
        // The card takes its name, glyph and kind from the tab that names it; a card of grids only from the tab shown.
        const namer = inCard.find(component => component.id === name.namedBy) ?? shown
        return [{
          id: `card:${card.id}`, cardId: card.id, kind: namer.kind,
          tabs: inCard.length > 1 ? inCard.map(component => tabOf(component, shown.id)) : [],
          keys: { title: name.name, subtitle: kindLabel(namer.kind) },
        }]
      })
  })
  const current: RowBadge = { label: t('badge.current'), tone: 'accent' }
  const row = (item: CardsTabItem): SearchRow<CardsTabItem> => {
    const look = ctx.canvas.kindOf(item.kind)
    const icon = look?.glyph ?? UNKNOWN_KIND_GLYPH
    if (!isCard(item)) return { icon, ...item.isShown ? { right: [{ ...current, tone: 'muted' }] } : {} }
    const isFocused = ctx.canvas.focused.getSnapshot()?.cardId === item.cardId
    return {
      icon,
      ...look === undefined ? {} : { stripe: paletteVar(look.color) },
      ...isFocused ? { right: [current] } : {},
      children: item.tabs,
    }
  }
  return {
    id: 'cards',
    tab: () => t('tab.cards'),
    placeholder: () => t('placeholder.cards'),
    order: CARDS_TAB_ORDER,
    candidates: () => cards,
    recent: () => cards.getSnapshot(),
    row,
    openTargets: () => [],
    open: (item) => {
      // The user chose it, so the camera goes there (S12 五).
      const target = isCard(item) ? item.cardId : item.componentId
      ctx.canvas.reveal(target, { userInitiated: true, focus: true }).catch((error: unknown) => {
        console.error('search: could not go to the card', error)
      })
      return undefined
    },
    describeOpen: item => ({ icon: 'general/locate', text: t('describe.reveal', { name: item.keys.title }) }),
    emptyHint: () => ctx.canvas.cards.getSnapshot().some(card => card.status === 'open') ? undefined : t('cards.empty'),
  }
}
