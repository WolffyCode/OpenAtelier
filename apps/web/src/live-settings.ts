import {
  generalConfig,
  keybindingsConfig,
  keyboardSettingsOf,
  localeFromLanguageTag,
  type ConfigStore,
  type KeyboardPlatform,
  type KeyboardSettings,
  type Locale,
} from '@openatelier/sdk';
import { FULL_SCREEN_SHORTCUT_ID } from './desktop-bridge.ts';

// 配置怎么到界面（需求 0052）：配置变了就算出新的键盘设置、界面语言，交给工作台、两个全屏入口。
// 这几份值跟页面一样长，不用停

/** 会变的一份值；没变时 `get` 返回同一个对象，界面靠它判断要不要重画。 */
export interface LiveValue<Value> {
  readonly get: () => Value;
  readonly subscribe: (listener: () => void) => () => void;
}

function liveValue<Value>(
  compute: () => Value,
  sources: readonly ((listener: () => void) => void)[],
): LiveValue<Value> {
  let current = compute();
  const listeners = new Set<() => void>();
  sources.forEach((watch) =>
    watch(() => {
      current = compute();
      listeners.forEach((listener) => listener());
    }),
  );
  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 这块键盘的设置：哪个系统，用户给这个系统改过哪些键。 */
export function liveKeyboard(
  config: ConfigStore,
  platform: KeyboardPlatform,
): LiveValue<KeyboardSettings> {
  return liveValue(
    () => keyboardSettingsOf(config, platform),
    [(listener) => config.watch(keybindingsConfig, listener)],
  );
}

/** 界面语言：用户选过就是选的，没选过跟着 `languageTag`（浏览器、系统的语言）。 */
export function liveLocale(config: ConfigStore, languageTag: string): LiveValue<Locale> {
  return liveValue(
    () => config.get(generalConfig).language ?? localeFromLanguageTag(languageTag),
    [(listener) => config.watch(generalConfig, listener)],
  );
}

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
