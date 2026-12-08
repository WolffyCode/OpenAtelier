import { CARD_COLORS } from '@openatelier/sdk';
import { cardColorValue } from '@openatelier/ui';

/**
 * 联动的颜色：第几种取第几色（client-core 的 `colorSlotOf`），同组同色。色板借卡片类型的那几种颜色，
 * 跟主题协调，换主题时只改主题 token。
 */
export function linkColor(slot: number): string {
  const color = CARD_COLORS[Math.max(0, slot) % CARD_COLORS.length] ?? CARD_COLORS[0];
  return cardColorValue(color);
}
