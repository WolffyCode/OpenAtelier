import { resolveConfig, type ConfigItems } from '@openatelier/config';
import {
  generalConfig,
  keybindingsConfig,
  type ConfigDefinition,
  type ConfigStore,
} from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { liveKeyboard, liveLocale } from './live-settings.ts';

// 内存里的配置：`write` 跟手改了文件一样把一类整个换掉，看这一类的都收到通知
function memoryConfig() {
  const written = new Map<string, ConfigItems>();
  const listeners = new Set<{ readonly category: string; readonly listener: () => void }>();
  const store: ConfigStore = {
    get: (config) => resolveConfig(config, written.get(config.category) ?? {}),
    problems: () => [],
    watch: ({ category }, listener) => {
      const entry = { category, listener };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
    update: () => Promise.reject(new Error('这里只经 write 改')),
    forHost: () => {
      throw new Error('这里只有设备范围的配置');
    },
  };
  const write = (config: ConfigDefinition, items: ConfigItems): void => {
    written.set(config.category, items);
    listeners.forEach((entry) => {
      if (entry.category === config.category) {
        entry.listener();
      }
    });
  };
  return { store, write };
}

describe('配置变了界面跟着变（需求 0052）', () => {
  test('语言：没选过跟着系统，选了就是选的，去掉又跟系统', () => {
    const config = memoryConfig();
    const locale = liveLocale(config.store, 'zh-Hans-CN');
    const listener = vi.fn<() => void>();
    locale.subscribe(listener);
    expect(locale.get()).toBe('zh-CN');
    config.write(generalConfig, { language: 'en' });
    expect(locale.get()).toBe('en');
    expect(listener).toHaveBeenCalledTimes(1);
    config.write(generalConfig, {});
    expect(locale.get()).toBe('zh-CN');
  });

  test('快捷键：只取自己这个系统的那张表；没变时是同一个对象', () => {
    const config = memoryConfig();
    const keyboard = liveKeyboard(config.store, 'mac');
    expect(keyboard.get()).toEqual({ platform: 'mac', overrides: {} });
    expect(keyboard.get()).toBe(keyboard.get());
    config.write(keybindingsConfig, {
      overrides: { mac: { 'shell:newTab': ['Meta+N'] }, other: { 'shell:newTab': ['Ctrl+N'] } },
    });
    expect(keyboard.get()).toEqual({
      platform: 'mac',
      overrides: { 'shell:newTab': ['Meta+N'] },
    });
  });
});
