import type { CardId } from '@openatelier/sdk';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cardIdSchema } from '@openatelier/client-core';
import type { MergeTarget } from '../canvas/drag-store.ts';
import { MergeDwell } from './merge-dwell.ts';

// 跟 merge-dwell.ts 的 MERGE_DWELL_MS 一样
const DWELL_MS = 350;
const A = cardIdSchema.parse('card_a');
const B = cardIdSchema.parse('card_b');

function cardOf(target: MergeTarget | null): CardId | undefined {
  return target?.cardId;
}

describe('合并要先停一会儿', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('进到合并区先不算合并，停够才算', () => {
    const seen: (MergeTarget | null)[] = [];
    const dwell = new MergeDwell((target) => seen.push(target));
    dwell.track(A);
    expect(dwell.readyCardId).toBeNull();
    expect(seen).toEqual([{ cardId: A, isReady: false }]);
    vi.advanceTimersByTime(DWELL_MS);
    expect(dwell.readyCardId).toBe(A);
    expect(seen.at(-1)).toEqual({ cardId: A, isReady: true });
  });

  test('还没停够就换了一张卡：从头算', () => {
    const dwell = new MergeDwell(() => undefined);
    dwell.track(A);
    vi.advanceTimersByTime(DWELL_MS - 1);
    dwell.track(B);
    vi.advanceTimersByTime(DWELL_MS - 1);
    expect(dwell.readyCardId).toBeNull();
    vi.advanceTimersByTime(1);
    expect(dwell.readyCardId).toBe(B);
  });

  test('在同一张卡上接着挪不重新计时', () => {
    const seen: (MergeTarget | null)[] = [];
    const dwell = new MergeDwell((target) => seen.push(target));
    dwell.track(A);
    vi.advanceTimersByTime(DWELL_MS - 10);
    dwell.track(A);
    vi.advanceTimersByTime(10);
    expect(dwell.readyCardId).toBe(A);
    expect(seen.map(cardOf)).toEqual([A, A]);
  });

  test('离开合并区：不再是合并目标，计时作废', () => {
    const seen: (MergeTarget | null)[] = [];
    const dwell = new MergeDwell((target) => seen.push(target));
    dwell.track(A);
    dwell.track(null);
    vi.advanceTimersByTime(DWELL_MS);
    expect(dwell.readyCardId).toBeNull();
    expect(seen.at(-1)).toBeNull();
  });

  test('拖动结束后不再回调', () => {
    const seen: (MergeTarget | null)[] = [];
    const dwell = new MergeDwell((target) => seen.push(target));
    dwell.track(A);
    dwell.stop();
    vi.advanceTimersByTime(DWELL_MS);
    expect(dwell.readyCardId).toBeNull();
    expect(seen).toHaveLength(1);
  });
});
