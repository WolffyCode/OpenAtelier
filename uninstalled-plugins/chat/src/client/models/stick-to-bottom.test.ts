import { expect, test } from 'vitest';
import { shouldFollowAfterScroll } from './stick-to-bottom.ts';

const AT_BOTTOM = { scrollTop: 500, scrollHeight: 1000, clientHeight: 500 };

test('往上翻就不跟了，滚回底部又跟', () => {
  const up = { ...AT_BOTTOM, scrollTop: 300 };
  expect(shouldFollowAfterScroll(true, AT_BOTTOM, up)).toBe(false);
  expect(shouldFollowAfterScroll(false, up, { ...AT_BOTTOM, scrollTop: 480 })).toBe(true);
  // 往上翻过以后，往下滚一点、还没到底，也不跟
  expect(shouldFollowAfterScroll(false, up, { ...AT_BOTTOM, scrollTop: 400 })).toBe(false);
});

test('往上翻的同时，新露出来的行比估的矮、内容变短了，照样算往上翻', () => {
  const up = { ...AT_BOTTOM, scrollTop: 0, scrollHeight: 900 };
  expect(shouldFollowAfterScroll(true, AT_BOTTOM, up)).toBe(false);
});

test('内容变高、行量到真实高度把位置挪了，都不算用户往上翻', () => {
  const taller = { ...AT_BOTTOM, scrollHeight: 3000 };
  expect(shouldFollowAfterScroll(true, AT_BOTTOM, taller)).toBe(true);
  const moved = { ...AT_BOTTOM, scrollTop: 900, scrollHeight: 2800 };
  expect(shouldFollowAfterScroll(true, { ...taller, scrollTop: 1100 }, moved)).toBe(true);
});
