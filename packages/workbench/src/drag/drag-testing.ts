// 只给拖动的测试用：左右各摆一张卡，按标题栏找元素
import type { WorkbenchRuntime, WorldRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { cardElement, placeCard, renderWorkbench } from '../testing.tsx';

/** 左边那张卡在世界里的位置。 */
export const LEFT_CARD: WorldRect = { x: 12, y: 12, w: 300, h: 240 };
/** 右边那张卡在世界里的位置。 */
export const RIGHT_CARD: WorldRect = { x: 400, y: 12, w: 300, h: 240 };

/** 画好的工作台和左右两张卡。 */
export interface TwoCards {
  readonly runtime: WorkbenchRuntime;
  readonly left: CardId;
  readonly right: CardId;
}

/** 画出工作台，在 {@link LEFT_CARD}、{@link RIGHT_CARD} 各摆一张便签；`options` 照传给 {@link renderWorkbench}。 */
export async function renderTwoCards(
  options?: Parameters<typeof renderWorkbench>[0],
): Promise<TwoCards> {
  const { runtime } = await renderWorkbench(options);
  const left = await placeCard(runtime, LEFT_CARD);
  const right = await placeCard(runtime, RIGHT_CARD);
  return { runtime, left, right };
}

/** 一张卡的标题栏。 */
export function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error(`卡 ${cardId} 没有标题栏`);
  }
  return header;
}
