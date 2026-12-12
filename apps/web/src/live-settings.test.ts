import { describe, expect, test, vi } from 'vitest';
import { createMemoryConfig } from '@openatelier/testkit';
import { keybindingsConfig } from '@openatelier/sdk';
import { liveKeyboard } from '@openatelier/workbench';
import { isFullScreenShortcut } from './desktop-bridge.ts';
import { fullScreenKeyboardOf } from './live-settings.ts';

const FULL_SCREEN = 'shell:toggleFullScreen';
const COMMAND_ENTER = {
  key: 'Enter',
  code: 'Enter',
  getModifierState: (modifier: string) => modifier === 'Meta',
};

describe('全屏入口跟着配置变（需求 0052）', () => {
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
