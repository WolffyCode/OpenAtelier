import {
  gridRects,
  isSameRect,
  rowRects,
  stackedCardIds,
  unstackedRects,
  type CanvasState,
  type CardMove,
  type CardState,
  type WorldRect,
} from '@openatelier/client-core';
import { formatMessage, type CardId } from '@openatelier/sdk';
import { useText, overlaysContract, type MenuEntry, notificationsContract } from '@openatelier/ui';
import { useMemo } from 'react';
import { canvasMessages } from './canvas-messages.ts';
import { useCanvasUi } from './canvas-ui-store.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import { showAllCards } from './reveal-card.ts';
import { useShellService } from '../shell-service.ts';

/** 一键整理的三种（设计第 3.6 节，需求 0194）。 */
type ArrangeKind = 'unstack' | 'row' | 'grid';

const ARRANGE_KINDS: readonly ArrangeKind[] = ['unstack', 'row', 'grid'];
// 排成一行、网格至少要两张卡才有得排
const MIN_CARDS_TO_LINE_UP = 2;
// 排完的提示留 6 秒，这段时间里能撤销（设计第 3.6 节）
const UNDO_MS = 6000;
const LABEL_KEYS = { unstack: 'arrangeUnstack', row: 'arrangeRow', grid: 'arrangeGrid' } as const;
const DONE_KEYS = { unstack: 'arrangedUnstack', row: 'arrangedRow', grid: 'arrangedGrid' } as const;

/** 一键整理：排、问能不能排。 */
export interface ArrangeCards {
  readonly arrange: (kind: ArrangeKind) => void;
  readonly canArrange: (kind: ArrangeKind) => boolean;
}

/** 这种排法每张卡的新位置。排网格按 100% 时一屏多宽算，跟此刻缩放多少无关（排完会看全部）。 */
function arrangedRects(
  kind: ArrangeKind,
  cards: readonly CardState[],
  environment: CanvasEnvironment,
): Map<CardId, WorldRect> {
  if (kind === 'unstack') {
    return unstackedRects(cards);
  }
  if (kind === 'row') {
    return rowRects(cards);
  }
  return gridRects(cards, environment.areaSize.width);
}

/** 此刻有没有东西可排：放大着一张卡时都不行；解开要有叠着的，一行、网格要有两张以上。 */
function canArrangeNow(kind: ArrangeKind, state: CanvasState): boolean {
  if (state.maximizedCardId !== null) {
    return false;
  }
  if (kind === 'unstack') {
    return stackedCardIds(state.cards).length > 0;
  }
  return state.cards.length >= MIN_CARDS_TO_LINE_UP;
}

/** 要真挪的那些卡：新位置跟原来不一样的。 */
function movesFrom(cards: readonly CardState[], rects: ReadonlyMap<CardId, WorldRect>): CardMove[] {
  return cards.flatMap((card) => {
    const rect = rects.get(card.id);
    return rect === undefined || isSameRect(rect, card.rect) ? [] : [{ cardId: card.id, rect }];
  });
}

/**
 * 一键整理（需求 0194）：算出新位置，挪的卡滑过去（0.42 秒）；排成一行、网格排完看全部；底部提示 6 秒内能撤销，
 * 撤销把挪过的卡滑回原处：只动还在整理后那个位置的，期间关掉的、用户又亲手挪过的跳过。
 */
export function useArrangeCards(): ArrangeCards {
  const environment = useCanvasEnvironment();
  const text = useText(canvasMessages);
  const slideCards = useCanvasUi((state) => state.slideCards);
  const { showActionToast } = useShellService(overlaysContract);
  const { reportFailure } = useShellService(notificationsContract);
  return useMemo(() => {
    const { canvas } = environment;
    const slideTo = (moves: readonly CardMove[]): Promise<void> => {
      slideCards(moves.map((move) => move.cardId));
      return canvas.dispatch('moveCards', { moves: [...moves] });
    };
    const undo = (previous: readonly CardMove[], arranged: readonly CardMove[]): void => {
      const rectsAfterArrange = new Map(arranged.map((move) => [move.cardId, move.rect]));
      const untouchedIds = new Set(
        canvas
          .getState()
          .cards.filter((card) => {
            const arrangedRect = rectsAfterArrange.get(card.id);
            return arrangedRect !== undefined && isSameRect(arrangedRect, card.rect);
          })
          .map((card) => card.id),
      );
      slideTo(previous.filter((move) => untouchedIds.has(move.cardId))).catch(reportFailure);
    };
    const arrange = (kind: ArrangeKind): void => {
      const { cards } = canvas.getState();
      const moves = movesFrom(cards, arrangedRects(kind, cards, environment));
      const shouldShowAll = kind !== 'unstack';
      if (moves.length === 0) {
        if (shouldShowAll) {
          showAllCards(environment);
        }
        return;
      }
      const movedIds = new Set(moves.map((move) => move.cardId));
      const previous = cards
        .filter((card) => movedIds.has(card.id))
        .map((card) => ({ cardId: card.id, rect: card.rect }));
      slideTo(moves).then(() => {
        if (shouldShowAll) {
          showAllCards(environment);
        }
        showActionToast({
          text: formatMessage(text[DONE_KEYS[kind]], { n: moves.length }),
          action: { label: text.undo, run: () => undo(previous, moves) },
          durationMs: UNDO_MS,
        });
      }, reportFailure);
    };
    return { arrange, canArrange: (kind) => canArrangeNow(kind, canvas.getState()) };
  }, [environment, text, slideCards, showActionToast, reportFailure]);
}

/** 菜单里整理那一段（右键空白处、缩放菜单）：一条分隔线加三种排法，此刻没东西可排的点不了。 */
export function arrangeMenuEntries(
  arrangeCards: ArrangeCards,
  text: ReturnType<typeof canvasMessages.pick>,
): MenuEntry[] {
  return [
    { kind: 'separator' },
    ...ARRANGE_KINDS.map((kind) => ({
      kind: 'item' as const,
      id: `arrange-${kind}`,
      label: text[LABEL_KEYS[kind]],
      isDisabled: !arrangeCards.canArrange(kind),
      onSelect: () => arrangeCards.arrange(kind),
    })),
  ];
}
