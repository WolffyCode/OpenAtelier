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

// 配置怎么到界面（需求 0052）：配置变了就算出新的键盘设置、界面语言，交给工作台。页面入口和内核页面的测试夹具共用这一份
// （0269：设置搬成插件以后，它的测试在测试页面上也要看改了马上生效）。这几份值跟页面一样长，不用停

/** 会变的一份值；没变时 `get` 返回同一个对象，界面靠它判断要不要重画。 */
export interface LiveValue<Value> {
  readonly get: () => Value;
  readonly subscribe: (listener: () => void) => () => void;
}

/** 照 `compute` 算的一份值：`sources` 里哪一个变了就重算，告诉订阅的。 */
export function liveValue<Value>(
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
