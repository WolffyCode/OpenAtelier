// 设置插件起来就登记四个系统页签（需求 0235、0269）：不靠别的插件，0 个插件时设置也打得开
import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { REAL_SETTINGS, renderSettingsWith } from './page/settings-testing.tsx';
import { SYSTEM_SETTINGS_TABS } from './system-tabs.ts';

describe('设置的系统页签（需求 0235）', () => {
  test('四个系统页签按顺序登记好，不靠任何别的插件；工作台没记错误', async () => {
    const { settings, testPage } = await renderSettingsWith(REAL_SETTINGS);
    expect(settings.tabs.list().map((tab) => tab.id)).toEqual([
      SYSTEM_SETTINGS_TABS.general,
      SYSTEM_SETTINGS_TABS.appearance,
      SYSTEM_SETTINGS_TABS.shortcuts,
      SYSTEM_SETTINGS_TABS.plugins,
    ]);
    expect(testPage.errors()).toEqual([]);
  });

  test('⌘, 打开，左栏是「通用」「外观」「快捷键」「插件」', async () => {
    await renderSettingsWith(REAL_SETTINGS);
    await userEvent.keyboard('{Meta>},{/Meta}');
    const nav = page.getByRole('navigation', { name: '设置页签' });
    await expect.element(nav).toBeVisible();
    expect(
      nav
        .getByRole('button')
        .elements()
        .map((tab) => tab.textContent),
    ).toEqual(['通用', '外观', '快捷键', '插件']);
  });
});
