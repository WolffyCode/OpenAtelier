import { describe, expect, test } from 'vitest';
import {
  isCanvasZoomShortcut,
  parseBackgroundColor,
  parseShortcutOverrides,
} from './desktop-bridge.ts';

/** 主进程那边换好的一次按键：`held` 是按着的修饰键（DOM 的名字）。 */
function pressOf(key: string, code: string, held: readonly string[] = ['Meta']) {
  return { key, code, getModifierState: (modifier: string) => held.includes(modifier) };
}

const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;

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

describe('主进程要让给画布的缩放键（需求 0189）', () => {
  test.each([
    ['⌘=', pressOf('=', 'Equal')],
    ['⌘+（按着 Shift）', pressOf('+', 'Equal', ['Meta', 'Shift'])],
    ['⌘-', pressOf('-', 'Minus')],
    ['⌘0', pressOf('0', 'Digit0')],
  ])('%s 是', (_name, press) => {
    expect(isCanvasZoomShortcut(press, MAC_KEYBOARD)).toBe(true);
  });

  test.each([
    ['⌘Q', pressOf('q', 'KeyQ')],
    ['不按 ⌘ 的 =', pressOf('=', 'Equal', [])],
    ['⌃⌘F 全屏', pressOf('f', 'KeyF', ['Meta', 'Control'])],
  ])('%s 不是：照旧给应用菜单', (_name, press) => {
    expect(isCanvasZoomShortcut(press, MAC_KEYBOARD)).toBe(false);
  });

  test('认用户改过的键：⌘0 改成 ⌥⌘0 以后，⌘0 不再让给画布', () => {
    const keyboard = { platform: 'mac', overrides: { 'shell:zoomReset': ['Meta+Alt+0'] } } as const;
    expect(isCanvasZoomShortcut(pressOf('0', 'Digit0'), keyboard)).toBe(false);
    expect(isCanvasZoomShortcut(pressOf('0', 'Digit0', ['Meta', 'Alt']), keyboard)).toBe(true);
  });
});
