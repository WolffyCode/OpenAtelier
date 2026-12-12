// 设置入口的订阅只答应「开没开变了」（需求 0263）：设置页里切页签这类变化不通知
import { describe, expect, test, vi } from 'vitest';
import { settingsEntryOf } from './settings-entry-of.ts';
import { renderWithSettings } from './settings-testing.tsx';
import { createSettingsUiStore } from './settings-ui-store.ts';

describe('设置入口', () => {
  test('开、关各通知一次；开着时换页签不通知', async () => {
    const { runtime } = await renderWithSettings();
    const entry = settingsEntryOf(runtime, createSettingsUiStore());
    const listener = vi.fn<() => void>();
    const unsubscribe = entry.subscribe(listener);
    entry.toggle();
    await runtime.settings.open('openatelier.settings/levels');
    entry.close();
    unsubscribe();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
