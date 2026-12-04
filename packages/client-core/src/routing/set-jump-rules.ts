import type { TabId } from '@openatelier/sdk';
import { requireCard, updateContentTab, type CanvasState } from '../models/canvas-state.ts';
import type { JumpRules } from './jump-rules.ts';

/**
 * 把一个页签自己改的跳转规则整套换成 `jump`（调用方已经去掉了跟出厂默认一样的）；
 * 恢复出厂默认就是换成空的。固定住的卡不动。
 * @throws 画布上没有这个页签、「选择已有」指定的卡不在这张画布上时
 */
export function setJumpRules(
  state: CanvasState,
  input: { readonly tabId: TabId; readonly jump: JumpRules },
): CanvasState {
  for (const rule of Object.values(input.jump)) {
    if (rule.target === 'existing') {
      requireCard(state, rule.cardId);
    }
  }
  return updateContentTab(state, input.tabId, (tab) => ({ ...tab, jump: input.jump }));
}
