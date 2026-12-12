import { AppearanceRuntimeService, startWorkbench } from '@openatelier/client-core';
import type { Context } from '@openatelier/sdk';
import { createMemoryConfig } from '@openatelier/testkit';
import { describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWorkbench } from '../../testing.tsx';
import { testWorkbenchOptions } from '../../kernel-page-testing.tsx';
import { systemSettingsLinksOf } from '../../workbench-providers.tsx';
import { installSystemSettings, SYSTEM_SETTINGS_TABS } from './index.ts';

const DARK_SYSTEM = { current: () => 'dark' as const, subscribe: () => () => undefined };

/** 记下的错误日志：每条是 [说明, 错误的消息]。 */
function errorsOf(root: Context): string[][] {
  return root.logger.buffer
    .filter((message) => message.type === 'error')
    .map((message) => {
      const [note, error] = message.args;
      return [String(note), error instanceof Error ? error.message : String(error)];
    });
}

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
    await installSystemSettings(root, runtime.settingsTabs, systemSettingsLinksOf(runtime));
    expect(runtime.settingsTabs.list('system').map((tab) => tab.id)).toEqual([
      SYSTEM_SETTINGS_TABS.general,
      SYSTEM_SETTINGS_TABS.appearance,
      SYSTEM_SETTINGS_TABS.shortcuts,
      SYSTEM_SETTINGS_TABS.plugins,
    ]);
  });

  test('要的服务没放好：不一直等着，记一条说缺哪几个的日志，系统组空着', async () => {
    const { root, runtime } = await startRuntime(false);
    await installSystemSettings(root, runtime.settingsTabs, systemSettingsLinksOf(runtime));
    expect(errorsOf(root)).toEqual([['设置的系统页签没登记上', '要的服务还没就绪：config']]);
    expect(runtime.settingsTabs.list('system')).toEqual([]);
  });

  test('登记出错（装了两次）：第二次记日志、不一直等着，第一次的照旧在', async () => {
    const { root, runtime } = await startRuntime(true);
    await installSystemSettings(root, runtime.settingsTabs, systemSettingsLinksOf(runtime));
    await installSystemSettings(root, runtime.settingsTabs, systemSettingsLinksOf(runtime));
    expect(errorsOf(root)).toContainEqual([
      '设置的系统页签没登记上',
      '组件 openatelier.settings/general 已经登记过了',
    ]);
    expect(runtime.settingsTabs.list('system')).toHaveLength(4);
  });

  test('登记失败时工作台照样画出来：画布在，设置打得开、系统组空着', async () => {
    const { root, runtime } = await startRuntime(false);
    await installSystemSettings(root, runtime.settingsTabs, systemSettingsLinksOf(runtime));
    await renderWorkbench({ runtime });
    await expect.element(page.getByRole('region', { name: '画布' })).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '设置', exact: true }));
    const nav = page.getByRole('navigation', { name: '设置页签' });
    await expect.element(nav).toBeVisible();
    expect(nav.getByRole('button').elements()).toEqual([]);
  });
});
