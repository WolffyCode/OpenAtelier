import { CARD_COLORS } from '@openatelier/sdk';
import { cardColorValue } from '@openatelier/ui';
import type { CSSProperties } from 'react';

/**
 * 联动的颜色：第几种取第几色（client-core 的 `colorSlotOf`），同组同色。色板借卡片类型的那几种颜色，
 * 跟主题协调，换主题时只改主题 token。
 */
export function linkColor(slot: number): string {
  const color = CARD_COLORS[Math.max(0, slot) % CARD_COLORS.length] ?? CARD_COLORS[0];
  return cardColorValue(color);
}

/** 联动设置里一行（以及「开到这张卡的」一行）的颜色：样式表里用 `--row-color` 画左边框、小点、图标底色。 */
export function rowColorStyle(color: string): CSSProperties {
  return { ['--row-color' as string]: color };
}
