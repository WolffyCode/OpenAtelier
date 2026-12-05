import { cardIdSchema, type DropZone } from '@openatelier/client-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ZoneSettle } from './zone-settle.ts';

// 跟 zone-settle.ts 的一样：缝停 0.09 秒，卡中间停 0.15 秒
const SEAM_SETTLE_MS = 90;
const MERGE_SETTLE_MS = 150;
const A = cardIdSchema.parse('card_a');
const B = cardIdSchema.parse('card_b');
const OUTSIDE: DropZone = { kind: 'outside' };
// 指针停着的地方
const AT = { x: 100, y: 100 };
const EMPTY: DropZone = { kind: 'empty' };
const SEAM_A: DropZone = { kind: 'insert', cardId: A, side: 'left', isOnHeader: true };
const SEAM_B: DropZone = { kind: 'insert', cardId: B, side: 'right', isOnHeader: true };
const MERGE_A: DropZone = { kind: 'merge', cardId: A, isOnHeader: false };

/** 所有插入都算同一个区：模拟拖动会话按落点比，两道缝落点一样。 */
function allInsertsAlike(zone: DropZone): string {
  return zone.kind === 'insert' ? 'slot' : zone.kind;
}

describe('区要停一会儿才生效', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('缝停 0.09 秒才生效，停够的那一刻回调一次', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(OUTSIDE, onSettled);
    expect(settle.offer(SEAM_A, AT)).toBe(OUTSIDE);
    vi.advanceTimersByTime(SEAM_SETTLE_MS - 1);
    expect(onSettled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(settle.offer(SEAM_A, AT)).toBe(SEAM_A);
  });

  test('路过不算：指针在缝里一直挪动就不生效，停住以后再等 0.09 秒才生效', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(OUTSIDE, onSettled);
    for (let step = 0; step < 5; step++) {
      expect(settle.offer(SEAM_A, { x: AT.x + step * 20, y: AT.y })).toBe(OUTSIDE);
      vi.advanceTimersByTime(SEAM_SETTLE_MS / 2);
    }
    expect(onSettled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SEAM_SETTLE_MS);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  test('停着时手抖几个像素照样算停', () => {
    const settle = new ZoneSettle(OUTSIDE, () => undefined);
    settle.offer(SEAM_A, AT);
    vi.advanceTimersByTime(SEAM_SETTLE_MS);
    expect(settle.offer(SEAM_A, { x: AT.x + 5, y: AT.y + 3 })).toBe(SEAM_A);
  });

  test('卡中间停 0.15 秒才算进合并区', () => {
    const settle = new ZoneSettle(OUTSIDE, () => undefined);
    settle.offer(MERGE_A, AT);
    vi.advanceTimersByTime(SEAM_SETTLE_MS);
    expect(settle.offer(MERGE_A, AT)).toBe(OUTSIDE);
    vi.advanceTimersByTime(MERGE_SETTLE_MS - SEAM_SETTLE_MS);
    expect(settle.offer(MERGE_A, AT)).toBe(MERGE_A);
  });

  test('一路扫过去不停：换了区就从头算，经过的区都不生效', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(OUTSIDE, onSettled);
    settle.offer(SEAM_A, AT);
    vi.advanceTimersByTime(SEAM_SETTLE_MS - 10);
    expect(settle.offer(MERGE_A, AT)).toBe(OUTSIDE);
    vi.advanceTimersByTime(MERGE_SETTLE_MS - 10);
    expect(settle.offer(SEAM_B, AT)).toBe(OUTSIDE);
    expect(onSettled).not.toHaveBeenCalled();
  });

  test('空白处、画布外马上生效，还在等的区作废', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(SEAM_A, onSettled);
    settle.offer(SEAM_B, AT);
    expect(settle.offer(EMPTY, AT)).toBe(EMPTY);
    expect(settle.offer(OUTSIDE, AT)).toBe(OUTSIDE);
    vi.advanceTimersByTime(MERGE_SETTLE_MS);
    expect(onSettled).not.toHaveBeenCalled();
  });

  test('已经生效的区接着给，不重新计时', () => {
    const settle = new ZoneSettle(SEAM_A, () => undefined);
    expect(settle.offer(SEAM_A, AT)).toBe(SEAM_A);
  });

  test('判断同一个区的函数说是同一个：换过去不重新计时（挨着的两张卡共用的缝）', () => {
    const settle = new ZoneSettle(SEAM_A, () => undefined, allInsertsAlike);
    expect(settle.offer(SEAM_B, AT)).toBe(SEAM_B);
  });

  test('拖页签停在自己的卡上：不用等，马上生效', () => {
    const settle = new ZoneSettle(undefined, () => undefined);
    expect(settle.settleNow(MERGE_A)).toBe(MERGE_A);
    expect(settle.offer(MERGE_A, AT)).toBe(MERGE_A);
  });

  test('拖动结束后不再回调', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(OUTSIDE, onSettled);
    settle.offer(SEAM_A, AT);
    settle.stop();
    vi.advanceTimersByTime(MERGE_SETTLE_MS);
    expect(onSettled).not.toHaveBeenCalled();
  });
});
