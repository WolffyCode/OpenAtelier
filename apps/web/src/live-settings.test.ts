import { describe, expect, test, vi } from 'vitest';
import { createMemoryConfig } from '@openatelier/testkit';
import { generalConfig, keybindingsConfig } from '@openatelier/sdk';
import { isFullScreenShortcut } from './desktop-bridge.ts';
import { fullScreenKeyboardOf, liveKeyboard, liveLocale } from './live-settings.ts';

const FULL_SCREEN = 'shell:toggleFullScreen';
const COMMAND_ENTER = {
  key: 'Enter',
  code: 'Enter',
  getModifierState: (modifier: string) => modifier === 'Meta',
};

describe('配置变了界面跟着变（需求 0052）', () => {
  test('语言：没选过跟着系统，选了就是选的，去掉又跟系统', async () => {
    const config = createMemoryConfig();
    const locale = liveLocale(config, 'zh-Hans-CN');
    const listener = vi.fn<() => void>();
    locale.subscribe(listener);
    expect(locale.get()).toBe('zh-CN');
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(locale.get()).toBe('en');
    expect(listener).toHaveBeenCalledTimes(1);
    await config.update(generalConfig, [{ op: 'remove', path: ['language'] }]);
    expect(locale.get()).toBe('zh-CN');
  });

  test('快捷键：只取自己这个系统的那张表；没变时是同一个对象', async () => {
    const config = createMemoryConfig();
    const keyboard = liveKeyboard(config, 'mac');
    expect(keyboard.get()).toEqual({ platform: 'mac', overrides: {} });
    expect(keyboard.get()).toBe(keyboard.get());
    await config.update(keybindingsConfig, [
      { op: 'set', path: ['overrides', 'mac', 'shell:newTab'], value: ['Meta+N'] },
      { op: 'set', path: ['overrides', 'other', 'shell:newTab'], value: ['Ctrl+N'] },
    ]);
    expect(keyboard.get()).toEqual({
      platform: 'mac',
      overrides: { 'shell:newTab': ['Meta+N'] },
    });
  });

  test('全屏键跟着改；录键的时候先放开，录完又认', async () => {
    const config = createMemoryConfig();
    const { keyboard, setRecording } = fullScreenKeyboardOf(liveKeyboard(config, 'mac'));
    const isFullScreen = (): boolean => isFullScreenShortcut(COMMAND_ENTER, keyboard.get());
    const listener = vi.fn<() => void>();
    keyboard.subscribe(listener);
    expect(isFullScreen()).toBe(true);
    setRecording(true);
    expect(isFullScreen()).toBe(false);
    setRecording(false);
    expect(isFullScreen()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    await config.update(keybindingsConfig, [
      { op: 'set', path: ['overrides', 'mac', FULL_SCREEN], value: ['Meta+Ctrl+Enter'] },
    ]);
    expect(isFullScreen()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
