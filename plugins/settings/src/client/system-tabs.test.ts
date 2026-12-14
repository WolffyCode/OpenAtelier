// 设置插件起来就登记四个系统页签（需求 0235、0269）：不靠别的插件，0 个插件时设置也打得开
import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { REAL_SETTINGS, renderSettingsWith } from './page/settings-testing.tsx';
import { SETTINGS_PAGES } from './registry/settings-definitions.ts';

describe('设置自己的页（需求 0235、0270）', () => {
  test('系统组「通用」「外观」「快捷键」「关于」、主机组「概览」「界面插件」按顺序登记好，不靠任何别的插件；工作台没记错误', async () => {
    const { settings, testPage } = await renderSettingsWith(REAL_SETTINGS);
    expect(settings.registry.pages('system').map(({ id }) => id)).toEqual([
      SETTINGS_PAGES.general,
      SETTINGS_PAGES.appearance,
      SETTINGS_PAGES.shortcuts,
      SETTINGS_PAGES.about,
    ]);
    expect(settings.registry.pages('host').map(({ id }) => id)).toEqual([
      SETTINGS_PAGES.hostOverview,
      SETTINGS_PAGES.plugins,
    ]);
    expect(testPage.errors()).toEqual([]);
  });

  test('⌘, 打开，左栏是系统「通用」「外观」「快捷键」「关于」，主机「概览」「界面插件」', async () => {
    await renderSettingsWith(REAL_SETTINGS);
    await userEvent.keyboard('{Meta>},{/Meta}');
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    await expect.element(nav).toBeVisible();
    expect(
      nav
        .getByRole('button')
        .elements()
        .map((tab) => tab.textContent),
      // 组件组没有页、不画；「外观」前面那个空的是收起展开子页「字体」的「›」（需求 0303）
    ).toEqual([
      '系统',
      '通用',
      '',
      '外观',
      '快捷键',
      '关于',
      '主机 · Test Mac',
      '概览',
      '界面插件',
    ]);
  });
});
