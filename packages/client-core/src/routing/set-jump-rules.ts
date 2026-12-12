import { tabIdSchema } from '@openatelier/sdk';
import { requireCard, updateContentTab, type CanvasState } from '../models/canvas-state.ts';
import type { JumpRules } from './jump-rules.ts';

/**
 * 把几个页签自己改的跳转规则各自整套换掉（调用方已经去掉了跟出厂默认一样的）：页签 id → 这个页签的那一套；
 * 恢复出厂默认就是换成空的。一次改几个页签是一条命令（需求 0150：一起固定的勾选会改到几个页签）。组固定住的卡不动。
 * @throws 有一个页签不在画布上、不是内容页签，或者「选择已有」指定的卡不在这张画布上时；这时一个都不改
 */
export function setJumpRules(
  state: CanvasState,
  input: { readonly rules: Readonly<Record<string, JumpRules>> },
): CanvasState {
  let next = state;
  for (const [rawTabId, jump] of Object.entries(input.rules)) {
    for (const rule of Object.values(jump)) {
      if (rule.target === 'existing') {
        requireCard(state, rule.cardId);
      }
    }
    next = updateContentTab(next, tabIdSchema.parse(rawTabId), (tab) => ({ ...tab, jump }));
  }
  return next;
}
