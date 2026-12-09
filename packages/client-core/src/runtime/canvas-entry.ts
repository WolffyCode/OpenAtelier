import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import type { Camera } from '../layout/world.ts';
import type { ModelInstanceOf } from '../models/model-instance.ts';
import type { canvasModel } from '../models/canvas-model.ts';
import type { CanvasState } from '../models/canvas-state.ts';
import type { TabContent } from './tab-content.ts';

/** 运行时为一张已打开的画布记的东西。 */
export interface CanvasEntry {
  readonly id: CanvasId;
  model: ModelInstanceOf<typeof canvasModel> | undefined;
  readonly tabs: Map<TabId, TabContent>;
  visibleCards: ReadonlySet<CardId>;
  /** 不再让存储盯着这张画布的布局。 */
  stopTracking: (() => void) | undefined;
  /** 不再让存储盯着某个页签的内容；`shouldFlush` 为真时先把还没写的写掉。 */
  readonly tabTrackers: Map<TabId, (options: { readonly shouldFlush: boolean }) => void>;
  /** 界面报告的镜头此刻在哪；界面还没报告过时用模型里记的镜头。 */
  camera: Camera | undefined;
}

/** 某张卡现在有没有露在屏幕上：放大时只有放大的那张，其余看视口。 */
function isCardOnScreen(state: CanvasState, entry: CanvasEntry, cardId: CardId): boolean {
  if (state.maximizedCardId !== null) {
    return state.maximizedCardId === cardId;
  }
  return entry.visibleCards.has(cardId);
}

/** 这张画布上应该处于活动状态的页签：画布在前台、卡露在屏幕上、是卡里的当前页签。 */
export function tabsThatShouldBeActive(entry: CanvasEntry, isCanvasActive: boolean): Set<TabId> {
  const activeTabs = new Set<TabId>();
  const state = entry.model?.getState();
  if (state === undefined || !isCanvasActive) {
    return activeTabs;
  }
  for (const card of state.cards) {
    if (isCardOnScreen(state, entry, card.id)) {
      activeTabs.add(card.activeTabId);
    }
  }
  return activeTabs;
}
