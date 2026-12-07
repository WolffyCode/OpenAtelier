import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  APPEARANCE_STYLE_ATTRIBUTE,
  APPEARANCE_STYLE_KEY,
  appearanceBootScript,
  pasteAppearanceStyle,
} from './appearance-boot.ts';

const SELECTOR = `style[${APPEARANCE_STYLE_ATTRIBUTE}]`;
const DARK_TEXT = ':root{color-scheme:dark;--oa-chrome:#21252b}';
const LIGHT_TEXT = ':root{color-scheme:light;--oa-chrome:#f6f8fa}';

// 跟页面一样：插一段内联脚本，插进去就同步跑完
function runBootScript(): void {
  const script = document.createElement('script');
  script.textContent = appearanceBootScript();
  document.head.append(script);
  script.remove();
}

afterEach(() => {
  document.head.querySelectorAll(SELECTOR).forEach((style) => style.remove());
  localStorage.removeItem(APPEARANCE_STYLE_KEY);
  vi.restoreAllMocks();
});

describe('贴外观样式（需求 0103）', () => {
  test('没有就在 <head> 最前面建一个；再贴是整块换，始终只有一个', () => {
    pasteAppearanceStyle(document, DARK_TEXT, APPEARANCE_STYLE_ATTRIBUTE);
    pasteAppearanceStyle(document, LIGHT_TEXT, APPEARANCE_STYLE_ATTRIBUTE);
    pasteAppearanceStyle(document, LIGHT_TEXT, APPEARANCE_STYLE_ATTRIBUTE);
    const styles = document.head.querySelectorAll(SELECTOR);
    expect(styles).toHaveLength(1);
    expect(document.head.firstElementChild).toBe(styles[0]);
    expect(styles[0]?.textContent).toBe(LIGHT_TEXT);
    expect(getComputedStyle(document.documentElement).colorScheme).toBe('light');
  });
});

describe('首屏脚本（需求 0103）', () => {
  test('上次留了样式：主脚本跑之前就原样贴上', () => {
    localStorage.setItem(APPEARANCE_STYLE_KEY, LIGHT_TEXT);
    runBootScript();
    expect(document.head.querySelector(SELECTOR)?.textContent).toBe(LIGHT_TEXT);
  });

  test('第一次打开（没留过）：什么都不贴，等主脚本', () => {
    runBootScript();
    expect(document.head.querySelector(SELECTOR)).toBeNull();
  });

  test('存储不让读：当没留过，不报错', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('不让用', 'SecurityError');
    });
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.error);
    };
    window.addEventListener('error', onError);
    runBootScript();
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
    expect(document.head.querySelector(SELECTOR)).toBeNull();
  });
});
