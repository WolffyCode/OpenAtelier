import { AppearanceRuntimeService, startWorkbench } from '@openatelier/client-core';
import { createMemoryConfig } from '@openatelier/testkit';
import { describe, expect, onTestFinished, test } from 'vitest';
import { testWorkbenchOptions } from '../../testing.tsx';
import { installSystemSettings, SYSTEM_SETTINGS_TABS } from './index.ts';

const DARK_SYSTEM = { current: () => 'dark' as const, subscribe: () => () => undefined };

/** 起一个工作台；`hasServices` 时跟真的入口一样把配置和外观放到根上。 */
async function startRuntime(hasServices: boolean) {
  const options = testWorkbenchOptions();
  const runtime = await startWorkbench(options);
  onTestFinished(() => runtime.dispose());
  if (!hasServices) {
    return { root: options.root, runtime, appearance: undefined };
  }
  const config = createMemoryConfig();
  options.root.provide('config', config);
  // 建好就自己放到根上成为 ctx.appearance
  const appearance = new AppearanceRuntimeService(options.root, {
    config,
    themes: runtime.themes,
    colorScheme: DARK_SYSTEM,
  });
  return { root: options.root, runtime, appearance };
}

describe('壳子登记设置的系统页签（需求 0235）', () => {
  test('要的服务都在：四个系统页签按顺序登记好，不靠任何插件', async () => {
    const { root, runtime } = await startRuntime(true);
    await installSystemSettings(root, runtime.settingsTabs);
    expect(runtime.settingsTabs.list('system').map((tab) => tab.id)).toEqual([
      SYSTEM_SETTINGS_TABS.general,
      SYSTEM_SETTINGS_TABS.appearance,
      SYSTEM_SETTINGS_TABS.shortcuts,
      SYSTEM_SETTINGS_TABS.plugins,
    ]);
    expect(runtime.installedPlugins.list()).toEqual([]);
  });

  test('要的服务没放好：马上失败、说缺哪几个，不一直等着', async () => {
    const { root, runtime } = await startRuntime(false);
    await expect(installSystemSettings(root, runtime.settingsTabs)).rejects.toThrow(
      '设置的系统页签要的服务还没就绪：config、appearance',
    );
    expect(runtime.settingsTabs.list('system')).toEqual([]);
  });

  test('登记出错（装了两次）：第二次失败，不一直等着；第一次的照旧在', async () => {
    const { root, runtime } = await startRuntime(true);
    await installSystemSettings(root, runtime.settingsTabs);
    await expect(installSystemSettings(root, runtime.settingsTabs)).rejects.toThrow(
      '组件 openatelier.settings/general 已经登记过了',
    );
    expect(runtime.settingsTabs.list('system')).toHaveLength(4);
  });
});
