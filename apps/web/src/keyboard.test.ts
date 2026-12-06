import { describe, expect, test } from 'vitest';
import { browserKeyboard } from './keyboard.ts';

describe('浏览器页面按哪个系统认键（需求 0045）', () => {
  test('苹果的设备上 Mod 是 ⌘，别的系统上是 Ctrl；用户改过的键这次是空的', () => {
    expect(browserKeyboard('MacIntel')).toEqual({ platform: 'mac', overrides: {} });
    expect(browserKeyboard('iPad').platform).toBe('mac');
    expect(browserKeyboard('iPhone').platform).toBe('mac');
    expect(browserKeyboard('Win32').platform).toBe('other');
    expect(browserKeyboard('Linux x86_64').platform).toBe('other');
  });
});
