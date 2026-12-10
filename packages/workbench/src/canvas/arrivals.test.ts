import { describe, expect, test } from 'vitest';
import { createArrivals } from './arrivals.ts';

// 刚到的时限（arrivals.ts 的 ARRIVAL_WINDOW_MS）
const WINDOW_MS = 1000;

describe('刚到的卡、页签（需求 0218）', () => {
  test('记下以后时限内问是刚到的；问过一次就不算了', () => {
    let now = 0;
    const arrivals = createArrivals(() => now);
    arrivals.mark(['card_a']);
    now = WINDOW_MS;
    expect(arrivals.take('card_a')).toBe(true);
    expect(arrivals.take('card_a')).toBe(false);
  });

  test('过了时限才挂上的不算（以后滚进眼前、切回画布时挂上的都是原来就在的）；没记过的不算', () => {
    let now = 0;
    const arrivals = createArrivals(() => now);
    arrivals.mark(['card_a']);
    now = WINDOW_MS + 1;
    expect(arrivals.take('card_a')).toBe(false);
    expect(arrivals.take('card_b')).toBe(false);
  });
});
