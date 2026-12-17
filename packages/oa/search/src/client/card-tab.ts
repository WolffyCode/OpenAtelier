/**
 * The cards tab (E4, S12 三, 卡片, 图 05): the open cards on the canvas shown under their names (卡片实现规格 8.1),
 * the card focused last first, under 「这张画布上 · 最近用过的在前」. Each card says its kind, where it is from the view
 * and how many tabs it has, and on the right whether it is current, running, replied or waiting for approval; a card
 * with several tabs lists them indented under it, each saying whether it is the tab shown, not saved or running what.
 * A card row goes to the card, a tab row goes to the card and shows that tab. The order of focus lives in this window
 * only; everything else comes from the canvas service.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardId, ComponentId } from '@openatelier/canvas/types'
import type { ComponentSummary, TabStatus } from '@openatelier/canvas/client/contract'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { RowBadge, SearchItem, SearchProvider, SearchRow } from '../contract.ts'
import type { SearchLocaleKey } from './locales.ts'
import { SIDE_COPY } from './places.ts'

/** Cards come after the content tabs and before plugin tabs and commands (S12 三). */
export const CARDS_TAB_ORDER = 400
/** The glyph of a card whose kind no plugin registers now. */
const UNKNOWN_KIND_GLYPH = 'general/layout'
/** The glyph of a card whose tab is running (S12 图 05: the spinner, in the primary tone). */
const RUNNING_GLYPH = 'spinner'

/** How a card row's right says a state: its words and its look. */
interface CardStateMark {
  readonly copy: SearchLocaleKey
  readonly badge: Omit<RowBadge, 'label'>
}

/** The card states the right of a card row says (S12 三, 卡片: 在跑 / 回了话 / 等你批准). */
const CARD_STATE_MARKS: Readonly<Partial<Record<TabStatus['kind'], CardStateMark>>> = {
  running: { copy: 'card.running', badge: { tone: 'muted' } },
  replied: { copy: 'card.replied', badge: { tone: 'accent', look: 'dot' } },
  approval: { copy: 'card.approval', badge: { tone: 'attention', look: 'dot' } },
}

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
    isShown: component.id === shown, keys: { title: titleOf(component) },
  })
  // 「对话 · 左边」, 「工具区 · 右上 · 3 个页签」: where the card is from the view, read when the list is drawn again.
  const whereOf = (card: CardId, kind: string, tabCount: number): string => {
    const sight = ctx.canvas.sightOf(card)
    const side = sight === undefined ? '' : t(SIDE_COPY[sight.side])
    if (tabCount > 1) return t('card.whereTabs', { kind: kindLabel(kind), side, count: tabCount })
    return t('card.where', { kind: kindLabel(kind), side })
  }
  const cards = derived([ctx.canvas.cards, ctx.canvas.components, order, ctx.canvas.view.visible], () => {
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
          keys: { title: name.name, subtitle: whereOf(card.id, namer.kind, inCard.length) },
        }]
      })
  })
  const current: RowBadge = { label: t('badge.current'), tone: 'muted', look: 'tag' }
  // A tab under its card (S12 图 05): the one shown, one not saved, or what it is running.
  const tabMark = (item: TabItem): RowBadge | undefined => {
    const work = ctx.canvas.unfinishedOf(item.componentId)
    if (work?.kind === 'unsaved') return { label: t('card.unsaved'), tone: 'muted' }
    if (work?.kind === 'running') return { label: t('card.runningWhat', { what: work.detail }), tone: 'muted' }
    return item.isShown ? { label: t('card.shownTab'), tone: 'muted' } : undefined
  }
  const row = (item: CardsTabItem): SearchRow<CardsTabItem> => {
    const look = ctx.canvas.kindOf(item.kind)
    const glyph = look?.glyph ?? UNKNOWN_KIND_GLYPH
    if (!isCard(item)) {
      const mark = tabMark(item)
      return { icon: glyph, ...mark === undefined ? {} : { right: [mark] } }
    }
    const isFocused = ctx.canvas.focused.getSnapshot()?.cardId === item.cardId
    const state = ctx.canvas.statusOf(item.cardId).getSnapshot()?.status
    const isRunning = state?.kind === 'running'
    const stateMark = state === undefined ? undefined : CARD_STATE_MARKS[state.kind]
    const right: RowBadge[] = []
    if (isFocused) right.push(current)
    if (stateMark !== undefined) right.push({ label: t(stateMark.copy), ...stateMark.badge })
    return {
      icon: isRunning ? RUNNING_GLYPH : glyph,
      isIconAccent: isRunning,
      ...look === undefined ? {} : { stripe: paletteVar(look.color) },
      ...right.length > 0 ? { right } : {},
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
    recentHeading: () => t('cards.heading'),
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
