import { describe, expect, test } from 'vitest';
import { parseBackgroundColor, parseShortcutOverrides } from './desktop-bridge.ts';

describe('主进程收到的快捷键覆盖表（需求 0052）', () => {
  test('每一项是「id → 几个键」，空的是「不用」', () => {
    const overrides = { 'shell:toggleFullScreen': ['Meta+Ctrl+Enter'], 'shell:newTab': [] };
    expect(parseShortcutOverrides(overrides)).toEqual(overrides);
    expect(parseShortcutOverrides({})).toEqual({});
  });

  test.each([[undefined], [null], ['Meta+J'], [['Meta+J']], [{ a: 'Meta+J' }], [{ a: [1] }]])(
    '%j 不是，报错',
    (received) => {
      expect(() => parseShortcutOverrides(received)).toThrow('覆盖表不对');
    },
  );
});

describe('主进程收到的窗口底色（需求 0103）', () => {
  test('#rrggbb 原样收下', () => {
    expect(parseBackgroundColor('#21252b')).toBe('#21252b');
    expect(parseBackgroundColor('#F6F8FA')).toBe('#F6F8FA');
  });

  test.each([[undefined], [null], [0x21252b], ['#fff'], ['#21252b80'], ['rgb(1 2 3)'], ['red']])(
    '%j 不是，报错',
    (received) => {
      expect(() => parseBackgroundColor(received)).toThrow('窗口底色不对');
    },
  );
});
