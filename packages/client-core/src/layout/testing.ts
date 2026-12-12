import { cardIdSchema, tabIdSchema } from '@openatelier/sdk';
import type { CardState } from '../models/canvas-state.ts';
import type { WorldRect } from './world.ts';

// 摆放、排序、只画眼前的卡这些规则的单测共用的卡：按名字起 id，里面一个空白页签

/** 一张摆在 `rect`、在第 `z` 层的卡，里面一个空白页签；卡叫 `card_<name>`，页签叫 `tab_<name>`。 */
export function blankCardAt(name: string, rect: WorldRect, z = 1): CardState {
  const tabId = tabIdSchema.parse(`tab_${name}`);
  return {
    id: cardIdSchema.parse(`card_${name}`),
    rect,
    z,
    tabs: [{ id: tabId, kind: 'blank' }],
    activeTabId: tabId,
  };
}
