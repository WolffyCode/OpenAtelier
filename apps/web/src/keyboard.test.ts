import { describe, expect, test } from 'vitest';
import { keyboardPlatformOf } from './keyboard.ts';

describe('浏览器页面按哪个系统认键（需求 0045）', () => {
  test('苹果的设备上 Mod 是 ⌘，别的系统上是 Ctrl', () => {
    expect(keyboardPlatformOf('MacIntel')).toBe('mac');
    expect(keyboardPlatformOf('iPad')).toBe('mac');
    expect(keyboardPlatformOf('iPhone')).toBe('mac');
    expect(keyboardPlatformOf('Win32')).toBe('other');
    expect(keyboardPlatformOf('Linux x86_64')).toBe('other');
  });
});
