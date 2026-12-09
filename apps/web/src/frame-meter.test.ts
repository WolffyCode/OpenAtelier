import { describe, expect, test, vi } from 'vitest';
import { frameStatsOf, installFrameMeter, isFrameMeterToggle } from './frame-meter.ts';

function toggleKey(): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    code: 'KeyF',
    metaKey: true,
    altKey: true,
    shiftKey: true,
    cancelable: true,
  });
}

function meter(): Element | null {
  return document.querySelector('[data-frame-meter]');
}

describe('开发版的帧率读数', () => {
  test('p95 取排序后第 95% 那一帧，最长一帧取最大的，保留一位小数', () => {
    const intervals = Array.from({ length: 100 }, (_, index) => index + 0.04);
    expect(frameStatsOf(intervals)).toEqual({ p95: 95, longest: 99 });
    expect(frameStatsOf([])).toEqual({ p95: 0, longest: 0 });
  });

  test('只认 ⌥⇧⌘F', () => {
    expect(isFrameMeterToggle(toggleKey())).toBe(true);
    const withoutShift = new KeyboardEvent('keydown', {
      code: 'KeyF',
      metaKey: true,
      altKey: true,
    });
    expect(isFrameMeterToggle(withoutShift)).toBe(false);
  });

  test('按一下出现在页面上并开始读数，再按一下去掉', async () => {
    installFrameMeter(() => 'zh-CN');
    expect(meter()).toBeNull();
    const opening = toggleKey();
    window.dispatchEvent(opening);
    expect(opening.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(meter()?.textContent).toMatch(/^最近 \d+ 帧：p95 /u));
    window.dispatchEvent(toggleKey());
    expect(meter()).toBeNull();
  });
});
