import '@openatelier/ui/theme.css';
import type { ResizeEdge } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  centerOf,
  firePointer,
  movePointer,
  pressAndDrag,
  releasePointer,
} from '../pointer-testing.ts';
import { activeCanvasOf, canvasArea, cardElement, cardRectOf, placeCard } from '../testing.tsx';
import { headerOf, LEFT_CARD, renderTwoCards, RIGHT_CARD } from './drag-testing.ts';

function handleOf(cardId: CardId, edge: ResizeEdge): Element {
  const handle = cardElement(cardId).querySelector(`[data-edge="${edge}"]`);
  if (handle === null) {
    throw new Error(`卡 ${cardId} 没有 ${edge} 把手`);
  }
  return handle;
}

/** 参考线那一层此刻画了几样（线和缝宽的字）。 */
function guideCount(): number {
  return document.querySelector('[data-snap-guides]')?.childElementCount ?? 0;
}

/** 拖边：按住把手正中，挪过 `by`。 */
function dragEdge(cardId: CardId, edge: ResizeEdge, by: { x: number; y: number }) {
  const handle = handleOf(cardId, edge);
  const from = centerOf(handle);
  const to = { x: from.x + by.x, y: from.y + by.y };
  pressAndDrag(handle, from, to);
  return to;
}

function metaKey(type: 'keydown' | 'keyup'): void {
  window.dispatchEvent(new KeyboardEvent(type, { key: 'Meta', bubbles: true }));
}

describe('对齐参考线：改大小（需求 0192）', () => {
  test('拖左边：左边吸到左边那张卡的右边（贴齐），右边不动', async () => {
    const { runtime, right } = await renderTwoCards();
    // 左边从 400 拖到 310，离左边那张的右边 312 差 2
    const to = dragEdge(right, 'w', { x: -90, y: 0 });
    expect(guideCount()).toBeGreaterThan(0);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, right).x).toBe(LEFT_CARD.x + LEFT_CARD.w);
    const rect = cardRectOf(runtime, right);
    expect(rect.x + rect.w).toBe(RIGHT_CARD.x + RIGHT_CARD.w);
    expect(guideCount()).toBe(0);
  });

  test('拖上边：上边吸到别的卡的上边，下边不动', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: left,
      rect: { ...LEFT_CARD, y: 100 },
    });
    // 上边从 12 拖到 97，离 100 差 3
    const to = dragEdge(right, 'n', { x: 0, y: 85 });
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, right).y).toBe(100);
    const rect = cardRectOf(runtime, right);
    expect(rect.y + rect.h).toBe(RIGHT_CARD.y + RIGHT_CARD.h);
  });

  test('拖角按长宽比缩放，不吸：左边停在离别的卡右边 3 像素的地方也不吸过去，也不出线', async () => {
    const { runtime, right } = await renderTwoCards();
    // 往左拖 149：按长宽比算出来左边约在 309，离 312 差 3
    const to = dragEdge(right, 'nw', { x: -149, y: 0 });
    expect(guideCount()).toBe(0);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, right).x).toBeLessThan(RIGHT_CARD.x);
    const left = cardRectOf(runtime, right).x;
    expect(Math.abs(left - (LEFT_CARD.x + LEFT_CARD.w))).toBeGreaterThan(1);
    expect(Math.abs(left - (LEFT_CARD.x + LEFT_CARD.w))).toBeLessThan(8);
  });

  test('吸了以后小于最小尺寸就不吸：停在指针那里', async () => {
    const { runtime, right } = await renderTwoCards();
    // 另一张卡的右边在 503：右边那张缩到 110 宽（右边 510）时，吸过去就只剩 103，比最小的 108 还小
    await placeCard(runtime, { x: 203, y: 300, w: 300, h: 100 });
    const to = dragEdge(right, 'e', { x: 510 - (RIGHT_CARD.x + RIGHT_CARD.w), y: 0 });
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, right).w).toBe(110);
  });
});

describe('对齐参考线：挪卡时按 ⌘（需求 0192、0217）', () => {
  test('按着 ⌘ 才按下标题栏开拖：一开始就不吸、不画线', async () => {
    const { right } = await renderTwoCards();
    const header = headerOf(right).getBoundingClientRect();
    const from = { x: header.left + 8, y: header.top + header.height / 2 };
    // 往左挪 85：左边到 315，离左边那张的右边 312 差 3，不按 ⌘ 会吸上
    const to = { x: from.x - 85, y: from.y };
    const startLeft = cardElement(right).getBoundingClientRect().left;
    firePointer('pointerdown', headerOf(right), { ...from, isModifierHeld: true });
    firePointer('pointermove', window, { x: from.x, y: from.y + 6, isModifierHeld: true });
    firePointer('pointermove', window, { x: to.x, y: from.y, isModifierHeld: true });
    expect(guideCount()).toBe(0);
    expect(cardElement(right).getBoundingClientRect().left).toBeCloseTo(startLeft - 85, 0);
    await userEvent.keyboard('{Escape}');
    releasePointer(to);
  });

  test('拖动中按下 ⌘：线没了、卡回到指针下面；松开 ⌘ 又吸上', async () => {
    const { right } = await renderTwoCards();
    const header = headerOf(right).getBoundingClientRect();
    const from = { x: header.left + 8, y: header.top + header.height / 2 };
    // 往左挪 85：左边到 315，离左边那张的右边 312 差 3
    const to = { x: from.x - 85, y: from.y };
    pressAndDrag(headerOf(right), from, to);
    const leftEdge = (): number => cardElement(right).getBoundingClientRect().left;
    const snappedLeft = leftEdge();
    expect(guideCount()).toBeGreaterThan(0);
    metaKey('keydown');
    expect(guideCount()).toBe(0);
    expect(leftEdge()).toBeCloseTo(snappedLeft + 3, 0);
    metaKey('keyup');
    expect(guideCount()).toBeGreaterThan(0);
    expect(leftEdge()).toBeCloseTo(snappedLeft, 0);
    await userEvent.keyboard('{Escape}');
    expect(guideCount()).toBe(0);
    releasePointer(to);
  });
});

// 开拖时不在眼前的一张卡：拖到一半把画布往右平移才露出来
const FAR_CARD = { x: 2000, y: 400, w: 300, h: 240 };
const PAN_BY_PX = 1700;
// 镜头停下 220 毫秒才重挑，再多等一点
const PAST_RETARGET_MS = 300;

describe('对齐参考线：拖到一半画布平移了（需求 0222）', () => {
  test('镜头停下 220 毫秒后按新的这一屏重挑：新露出来的卡也能吸上；没停够还吸不上', async () => {
    const { runtime, left } = await renderTwoCards();
    await placeCard(runtime, FAR_CARD);
    const header = headerOf(left).getBoundingClientRect();
    const from = { x: header.left + 8, y: header.top + header.height / 2 };
    pressAndDrag(headerOf(left), from, { x: from.x + 10, y: from.y });
    // 拖着卡滚滚轮是平移画布，卡跟着指针走（需求 0082）
    canvasArea().dispatchEvent(
      new WheelEvent('wheel', { deltaX: PAN_BY_PX, bubbles: true, cancelable: true }),
    );
    // 卡的左边挪到远处那张卡左边右边 3 像素：在吸附的 8 像素以内
    const nearFarLeft = FAR_CARD.x + 3 - LEFT_CARD.x - PAN_BY_PX;
    movePointer({ x: from.x + nearFarLeft, y: from.y });
    expect(cardElement(left).style.transform).toContain(`translate(${String(FAR_CARD.x + 3)}px`);
    await new Promise((resolve) => {
      setTimeout(resolve, PAST_RETARGET_MS);
    });
    expect(cardElement(left).style.transform).toContain(`translate(${String(FAR_CARD.x)}px`);
    expect(guideCount()).toBeGreaterThan(0);
    await userEvent.keyboard('{Escape}');
    releasePointer({ x: from.x + nearFarLeft, y: from.y });
  });
});
