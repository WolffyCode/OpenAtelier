import { describe, expect, test } from 'vitest';
import { scrollTopAfterDrag, scrollTopAt, thumbOf } from './scroll-thumb.ts';

const STATE = { scrollTop: 0, scrollHeight: 2000, clientHeight: 500 };

describe('细滚动条', () => {
  test('放得下就没有；两头各留一点；内容很长时滑块也不会太短', () => {
    expect(thumbOf({ ...STATE, scrollHeight: 501 })).toBeNull();
    expect(thumbOf(STATE)).toEqual({ top: 5, height: 122.5 });
    const atEnd = thumbOf({ ...STATE, scrollTop: 1500 });
    expect((atEnd?.top ?? 0) + (atEnd?.height ?? 0)).toBe(495);
    expect(thumbOf({ ...STATE, scrollHeight: 1_000_000 })?.height).toBe(36);
  });

  test('拖到底就滚到底；点空处滑块的中间过去', () => {
    const thumb = thumbOf(STATE) ?? { top: 0, height: 0 };
    expect(scrollTopAfterDrag(STATE, thumb, 490 - thumb.height)).toBe(1500);
    expect(scrollTopAt(STATE, thumb, thumb.top + thumb.height / 2)).toBe(0);
  });
});
