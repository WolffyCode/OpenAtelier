import type { KeyboardSettings } from '@openatelier/sdk';
import { liveValue, type LiveValue } from '@openatelier/workbench';
import { FULL_SCREEN_SHORTCUT_ID } from './desktop-bridge.ts';

// 配置变了的键盘设置交给两个全屏入口（需求 0052）；配置怎么变成会变的键盘设置、界面语言在 @openatelier/workbench 的 live-settings

/** 给全屏入口用的键盘设置，和「开始录键、录完了」的开关。 */
export interface FullScreenKeyboard {
  readonly keyboard: LiveValue<KeyboardSettings>;
  readonly setRecording: (isRecording: boolean) => void;
}

/**
 * 全屏入口（Mac 客户端主进程、浏览器页面的监听）在页面的按键分发之前就截走全屏键：用户在设置里录键时先当没有全屏键，
 * 按下的才录得到。
 */
export function fullScreenKeyboardOf(keyboard: LiveValue<KeyboardSettings>): FullScreenKeyboard {
  let isRecording = false;
  const recordingListeners = new Set<() => void>();
  const compute = (): KeyboardSettings => {
    const { platform, overrides } = keyboard.get();
    return isRecording
      ? { platform, overrides: { ...overrides, [FULL_SCREEN_SHORTCUT_ID]: [] } }
      : keyboard.get();
  };
  return {
    keyboard: liveValue(compute, [
      keyboard.subscribe,
      (listener) => recordingListeners.add(listener),
    ]),
    setRecording: (next) => {
      isRecording = next;
      recordingListeners.forEach((listener) => listener());
    },
  };
}

/** 现在做一次，以后每次变了再做。 */
export function follow<Value>(live: LiveValue<Value>, apply: (value: Value) => void): void {
  apply(live.get());
  live.subscribe(() => apply(live.get()));
}
