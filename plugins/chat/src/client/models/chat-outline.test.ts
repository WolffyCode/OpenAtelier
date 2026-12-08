import { describe, expect, test } from 'vitest';
import { barSizeOf, currentEntryOf, outlineOf } from './chat-outline.ts';
import { replyItem, userItem } from './chat-test-data.ts';
import { timelineRowsOf } from './chat-timeline.ts';

function rowsOf(...items: Parameters<typeof timelineRowsOf>[0]['items']) {
  return timelineRowsOf({ items, isRunning: false, expandedKeys: [] });
}

const TALK = rowsOf(userItem(1, '第一句'), replyItem(2), userItem(3, '第二句'), replyItem(4));

describe('提问大纲', () => {
  test('一条一句自己的话；不到两句不出', () => {
    expect(outlineOf(TALK).map((entry) => entry.text)).toEqual(['第一句', '第二句']);
    expect(outlineOf(rowsOf(userItem(1), replyItem(2)))).toEqual([]);
  });

  test('正在看的是视口顶上那一行所属的那句；还在最上面时算第一句', () => {
    const entries = outlineOf(TALK);
    const [first, second] = entries.map((entry) => entry.key);
    const topOf = (key: string) => (key === first ? 100 : 500);
    expect(currentEntryOf(entries, topOf, 0)).toBe(first);
    expect(currentEntryOf(entries, topOf, 430)).toBe(first);
    expect(currentEntryOf(entries, topOf, 450)).toBe(second);
    expect(currentEntryOf([], topOf, 0)).toBeNull();
  });

  test('停着的那条最鼓，附近两条跟着，三条以外不动；当前那条平时就长一点', () => {
    const widths = [0, 1, 2, 3].map((distance) => barSizeOf(distance, false).width);
    expect(widths).toEqual(widths.toSorted((left, right) => right - left));
    expect(barSizeOf(0, false)).toEqual({ width: 26, height: 4 });
    expect(barSizeOf(3, false)).toEqual({ width: 10, height: 2 });
    expect(barSizeOf(null, true)).toEqual({ width: 18, height: 2 });
  });
});
