import {
  cardsBesides,
  insertBeside,
  isOnGrid,
  isSameGridRect,
  type CardState,
  type DropZone,
  type GridRect,
  type InsertSide,
} from '@openatelier/client-core';
import type { CardId, GridSize } from '@openatelier/sdk';
import { NO_PUSHED_RECTS } from '../canvas/drag-store.ts';

/** 插到一道缝里的结果：被拖的东西落在哪，别的普通卡最后都在哪（按拿走以后的样子算，含补位）。 */
export interface SeamLanding {
  readonly targetCardId: CardId;
  readonly side: InsertSide;
  readonly rect: GridRect;
  readonly finalRects: ReadonlyMap<CardId, GridRect>;
  /** 落点一样的两道缝（比如挨着的 A 的右缝、B 的左缝）是同一个空位，这个值也一样。 */
  readonly key: string;
}

/** 让出来的空位：落点框和让出它的那个区，判区时指针在框里就一直是这个区。 */
export interface OpenSlot {
  readonly landing: SeamLanding;
  readonly zone: Extract<DropZone, { kind: 'insert' }>;
}

/** {@link DragLayout} 的输入。 */
interface DragLayoutInput {
  /** 拖起来那一刻模型里的卡。 */
  readonly model: readonly CardState[];
  /** 拿走被拖的东西以后的卡：不含它，普通卡那一排已经往左补上（`liftedCards`）。 */
  readonly base: readonly CardState[];
  /** 被拖的东西插进去以后的 id 和大小。 */
  readonly dragged: { readonly id: CardId; readonly size: GridSize };
}

// 上下插入和左右插入让位的方向不一样，落点相同也算两个空位
function landingKeyOf(rect: GridRect, side: InsertSide): string {
  const isVertical = side === 'top' || side === 'bottom';
  return `${String(rect.col)},${String(rect.row)}:${isVertical ? 'v' : 'h'}`;
}

/**
 * 一次拖动里别的卡的样子（需求 0014），拖整张卡、拖页签共用。两套位置：
 * - 拿走以后（`base`）：算插到哪、松手发命令都按它，跟命令的结果一致。
 * - 眼前（{@link displayed}）：卡此刻画在哪。没有让出空位时是模型里的位置（拖动中不预先补位，免得把用户瞄准的卡挪走）；
 *   让出空位时是插进去以后的位置。判区、锚点都按它，区才跟眼睛看到的一致。
 */
export class DragLayout {
  private readonly model: readonly CardState[];
  private readonly baseIds: ReadonlySet<CardId>;
  private readonly normalBase: ReturnType<typeof cardsBesides>;
  private readonly dragged: DragLayoutInput['dragged'];
  /** 每道缝插进去的结果只算一次：拿走以后的样子整个拖动里不变。 */
  private readonly landings = new Map<string, SeamLanding | undefined>();
  private slot: OpenSlot | undefined;
  private shown: readonly CardState[];

  constructor(input: DragLayoutInput) {
    this.model = input.model;
    this.baseIds = new Set(input.base.map((card) => card.id));
    this.normalBase = cardsBesides(input.base, { id: input.dragged.id, status: 'normal' });
    this.dragged = input.dragged;
    this.shown = this.modelShown();
  }

  /** 被拖的东西以外的卡此刻画在哪。 */
  get displayed(): readonly CardState[] {
    return this.shown;
  }

  /** 让出来的空位；没有时是 `undefined`。 */
  get openSlot(): OpenSlot | undefined {
    return this.slot;
  }

  /** 插到这道缝的结果；目标不是普通卡、下面放不下时是 `undefined`。 */
  landingOf(zone: Extract<DropZone, { kind: 'insert' }>): SeamLanding | undefined {
    const cacheKey = `${zone.cardId}:${zone.side}`;
    if (this.landings.has(cacheKey)) {
      return this.landings.get(cacheKey);
    }
    const landing = this.computeLanding(zone.cardId, zone.side);
    this.landings.set(cacheKey, landing);
    return landing;
  }

  /** 让出空位（别的卡画到插进去以后的位置），或者收回（`undefined`，别的卡回到模型里的位置）。 */
  setSlot(slot: OpenSlot | undefined): void {
    if (slot?.landing.key === this.slot?.landing.key) {
      return;
    }
    this.slot = slot;
    this.shown = slot === undefined ? this.modelShown() : this.slotShown(slot.landing);
  }

  /** 眼前位置跟模型里不一样的卡：它们按眼前的位置画，带着过渡挪过去。 */
  pushedRects(): ReadonlyMap<CardId, GridRect> {
    if (this.slot === undefined) {
      return NO_PUSHED_RECTS;
    }
    const modelRects = new Map(
      this.model.flatMap((card) => (isOnGrid(card) ? [[card.id, card.rect] as const] : [])),
    );
    const moved = new Map<CardId, GridRect>();
    for (const card of this.shown) {
      const original = modelRects.get(card.id);
      if (isOnGrid(card) && original !== undefined && !isSameGridRect(original, card.rect)) {
        moved.set(card.id, card.rect);
      }
    }
    return moved.size === 0 ? NO_PUSHED_RECTS : moved;
  }

  private modelShown(): readonly CardState[] {
    return this.model.filter((card) => this.baseIds.has(card.id));
  }

  private slotShown(landing: SeamLanding): readonly CardState[] {
    return this.modelShown().map((card) => {
      const rect = landing.finalRects.get(card.id);
      return rect === undefined || !isOnGrid(card) ? card : { ...card, rect };
    });
  }

  private computeLanding(targetCardId: CardId, side: InsertSide): SeamLanding | undefined {
    const placed = insertBeside({
      others: this.normalBase,
      dragged: this.dragged,
      targetId: targetCardId,
      side,
    });
    const [draggedPlaced, ...othersPlaced] = placed ?? [];
    if (draggedPlaced === undefined) {
      return undefined;
    }
    const finalRects = new Map(this.normalBase.map((each) => [each.id, each.rect] as const));
    for (const each of othersPlaced) {
      finalRects.set(each.id, each.rect);
    }
    const { rect } = draggedPlaced;
    return { targetCardId, side, rect, finalRects, key: landingKeyOf(rect, side) };
  }
}
