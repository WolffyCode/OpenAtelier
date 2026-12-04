import { GRID_ROWS, MIN_CARD_SIZE, type GridSize } from './grid.ts';
import type { DisplayText } from './messages.ts';
import { assertTypeId } from './type-id.ts';

/**
 * 卡片类型可选的颜色。这里只定名字，具体色值是 `@openatelier/ui` 的主题 token：
 * 只许从这几种里选，才能保证跟主题协调、换主题时只改 token。
 */
export const CARD_COLORS = [
  'blue',
  'teal',
  'green',
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'brown',
] as const;

/** 卡片类型的颜色，见 {@link CARD_COLORS}。 */
export type CardColor = (typeof CARD_COLORS)[number];

/** 一种卡片类型：空白页签的宫格里的一格，指向一个组件。 */
export interface CardTypeDefinition {
  readonly id: string;
  readonly title: DisplayText;
  /** 图标名，见 `@openatelier/ui` 的图标表。 */
  readonly icon: string;
  /** 宫格里这一格方块的颜色。 */
  readonly color: CardColor;
  /** 新建时想要的大小：列 × 行。放不下时外壳会缩小，但不小于最小尺寸。 */
  readonly defaultSize: GridSize;
  /** 指向的组件 id。以后做卡内分区时用 `regions` 代替它，只有一个组件的卡片类型写法不变。 */
  readonly component: string;
}

/**
 * 定义一种卡片类型。
 * @throws id 或组件 id 写法不对、颜色不在 {@link CARD_COLORS} 里、想要的大小小于最小尺寸或高过画布时
 */
export function defineCardType(definition: CardTypeDefinition): CardTypeDefinition {
  assertTypeId(definition.id, '卡片类型');
  assertTypeId(definition.component, `卡片类型 ${definition.id} 指向的组件`);
  // 插件不一定用 TypeScript 写，类型挡不住任意字符串，这里再查一遍
  const isKnownColor: boolean = CARD_COLORS.some((color) => color === definition.color);
  if (!isKnownColor) {
    throw new Error(`卡片类型 ${definition.id} 的 color 要是这几种之一：${CARD_COLORS.join('、')}`);
  }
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
