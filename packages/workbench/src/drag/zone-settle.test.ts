import { cardIdSchema, type DropZone } from '@openatelier/client-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ZoneSettle } from './zone-settle.ts';

// 跟 zone-settle.ts 的一样：缝停 0.09 秒，卡中间停 0.15 秒
const SEAM_SETTLE_MS = 90;
const MERGE_SETTLE_MS = 150;
const A = cardIdSchema.parse('card_a');
const B = cardIdSchema.parse('card_b');
const HOME: DropZone = { kind: 'home' };
const EMPTY: DropZone = { kind: 'empty' };
const SEAM_A: DropZone = { kind: 'insert', cardId: A, side: 'left', isOnHeader: true };
const SEAM_B: DropZone = { kind: 'insert', cardId: B, side: 'right', isOnHeader: true };
const MERGE_A: DropZone = { kind: 'merge', cardId: A, isOnHeader: false };

describe('区要停一会儿才生效', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('缝停 0.09 秒才生效，停够的那一刻回调一次', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(HOME, onSettled);
    expect(settle.offer(SEAM_A)).toBe(HOME);
    vi.advanceTimersByTime(SEAM_SETTLE_MS - 1);
    expect(onSettled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(settle.offer(SEAM_A)).toBe(SEAM_A);
  });

  test('卡中间停 0.15 秒才算进合并区', () => {
    const settle = new ZoneSettle(HOME, () => undefined);
    settle.offer(MERGE_A);
    vi.advanceTimersByTime(SEAM_SETTLE_MS);
    expect(settle.offer(MERGE_A)).toBe(HOME);
    vi.advanceTimersByTime(MERGE_SETTLE_MS - SEAM_SETTLE_MS);
    expect(settle.offer(MERGE_A)).toBe(MERGE_A);
  });

  test('一路扫过去不停：换了区就从头算，经过的区都不生效', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(HOME, onSettled);
    settle.offer(SEAM_A);
    vi.advanceTimersByTime(SEAM_SETTLE_MS - 10);
    expect(settle.offer(MERGE_A)).toBe(HOME);
    vi.advanceTimersByTime(MERGE_SETTLE_MS - 10);
    expect(settle.offer(SEAM_B)).toBe(HOME);
    expect(onSettled).not.toHaveBeenCalled();
  });

  test('原处、空白处马上生效，还在等的区作废', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(SEAM_A, onSettled);
    settle.offer(SEAM_B);
    expect(settle.offer(EMPTY)).toBe(EMPTY);
    expect(settle.offer(HOME)).toBe(HOME);
    vi.advanceTimersByTime(MERGE_SETTLE_MS);
    expect(onSettled).not.toHaveBeenCalled();
  });

  test('已经生效的区接着给，不重新计时', () => {
    const settle = new ZoneSettle(SEAM_A, () => undefined);
    expect(settle.offer(SEAM_A)).toBe(SEAM_A);
  });

  test('拖页签停在自己的卡上：不用等，马上生效', () => {
    const settle = new ZoneSettle(undefined, () => undefined);
    expect(settle.settleNow(MERGE_A)).toBe(MERGE_A);
    expect(settle.offer(MERGE_A)).toBe(MERGE_A);
  });

  test('拖动结束后不再回调', () => {
    const onSettled = vi.fn<() => void>();
    const settle = new ZoneSettle(HOME, onSettled);
    settle.offer(SEAM_A);
    settle.stop();
    vi.advanceTimersByTime(MERGE_SETTLE_MS);
    expect(onSettled).not.toHaveBeenCalled();
  });
});
