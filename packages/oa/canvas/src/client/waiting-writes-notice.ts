/**
 * Telling the user what became of the writes that waited for the Host (S16 三, 负责人 12-18): a refused one reverts,
 * and the hint bar names the cards whose change was not kept; a write that found the waiting list full reverts at
 * once and the bar says why. The names are read when a write is refused, before it reverts, while the cards still
 * show as the user left them.
 * @module
 */
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToastRequest } from '@openatelier/shell/client/contract'
import type { CanvasChange, CardId } from '../types.ts'
import type { CanvasLocaleKey } from './locales.ts'
import type { CanvasRecordsView, WaitingWritesReport } from './records.ts'

/** How long the bar stays; the pointer on it holds it (S6 第 4 节). */
export const WAITING_NOTICE_MS = 6000

/** What the notice reads and shows through. */
export interface WaitingWritesNoticeServices {
  readonly show: (request: ToastRequest) => void
  readonly t: Translate<CanvasLocaleKey>
  /** The records as the window shows them now. */
  readonly records: () => CanvasRecordsView
  /** A card's name as its header writes it (卡片实现规格 8.1); none for a card the window does not show. */
  readonly cardNameOf: (cardId: CardId) => string | undefined
}

/**
 * The cards one write changes: the card it writes, or the card of the tab it writes.
 * @param changes - the write.
 * @param view - the records shown, for a tab's card.
 * @returns the cards, each once.
 */
export function cardsOfWrite(changes: readonly CanvasChange[], view: CanvasRecordsView): CardId[] {
  const cards = new Set<CardId>()
  const tabCard = (id: string): void => {
    const cardId = view.components.get(id)?.cardId
    if (cardId !== undefined) cards.add(cardId)
  }
  for (const change of changes) {
    switch (change.type) {
      case 'card': cards.add(change.value.id); break
      case 'component': cards.add(change.value.cardId); break
      case 'card-patch':
      case 'close-card':
      case 'release-card': cards.add(change.id); break
      case 'merge-tab':
        cards.add(change.incoming.cardId)
        cards.add(change.kept.cardId)
        break
      case 'move-tab':
        cards.add(change.sourceId)
        cards.add(change.cardId)
        break
      case 'component-state':
      case 'component-alias':
      case 'component-links':
      case 'close-tab': tabCard(change.id); break
      case 'create-canvas':
      case 'canvas-patch':
      case 'move-canvas':
      case 'delete-canvas':
      case 'restore-canvas': break
    }
  }
  return [...cards]
}

/** The hint bar for the writes that waited. */
export class WaitingWritesNotice implements WaitingWritesReport {
  private readonly refusedCards = new Map<CardId, string>()
  private isAnyRefused = false

  /** @param services - the bar, the copy, the records and the card names. */
  constructor(private readonly services: WaitingWritesNoticeServices) {}

  refused(changes: readonly CanvasChange[]): void {
    this.isAnyRefused = true
    for (const cardId of cardsOfWrite(changes, this.services.records())) {
      if (!this.refusedCards.has(cardId)) this.refusedCards.set(cardId, this.services.cardNameOf(cardId) ?? '')
    }
  }

  sent(): void {
    if (!this.isAnyRefused) return
    const names = [...this.refusedCards.values()]
    this.refusedCards.clear()
    this.isAnyRefused = false
    const { t } = this.services
    const [onlyName] = names
    let text = t('waiting.refusedSome')
    if (names.length === 1 && onlyName !== undefined && onlyName !== '') text = t('waiting.refusedOne', { name: onlyName })
    if (names.length > 1) text = t('waiting.refusedMany', { count: names.length })
    this.services.show({ kind: 'hint', icon: 'warning', text, detail: t('waiting.refusedDetail'), ms: WAITING_NOTICE_MS })
  }

  full(): void {
    this.services.show({ kind: 'hint', icon: 'warning', text: this.services.t('waiting.full'), ms: WAITING_NOTICE_MS })
  }
}
