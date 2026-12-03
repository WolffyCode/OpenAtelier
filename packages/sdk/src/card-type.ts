import { GRID_ROWS, MIN_CARD_SIZE, type GridSize } from './grid.ts';
import type { DisplayText } from './messages.ts';
import { assertTypeId } from './type-id.ts';

/** 一种卡片类型：右键「新建卡片」里的一项，指向一个组件。 */
export interface CardTypeDefinition {
  readonly id: string;
  readonly title: DisplayText;
  /** 图标名，见 `@openatelier/ui` 的图标表。 */
  readonly icon: string;
  /** 新建时想要的大小：列 × 行。放不下时外壳会缩小，但不小于最小尺寸。 */
  readonly defaultSize: GridSize;
  /** 指向的组件 id。以后做卡内分区时用 `regions` 代替它，只有一个组件的卡片类型写法不变。 */
  readonly component: string;
}

/**
 * 定义一种卡片类型。
 * @throws id 或组件 id 写法不对、想要的大小小于最小尺寸或高过画布时
 */
export function defineCardType(definition: CardTypeDefinition): CardTypeDefinition {
  assertTypeId(definition.id, '卡片类型');
  assertTypeId(definition.component, `卡片类型 ${definition.id} 指向的组件`);
  const { w, h } = definition.defaultSize;
  const isTooSmall = w < MIN_CARD_SIZE.w || h < MIN_CARD_SIZE.h;
  const isTooTall = h > GRID_ROWS;
  if (isTooSmall || isTooTall || !Number.isInteger(w) || !Number.isInteger(h)) {
    throw new Error(
      `卡片类型 ${definition.id} 的 defaultSize 要是整数，至少 ${MIN_CARD_SIZE.w} 列 × ${MIN_CARD_SIZE.h} 行，最多 ${GRID_ROWS} 行`,
    );
  }
  return definition;
}
