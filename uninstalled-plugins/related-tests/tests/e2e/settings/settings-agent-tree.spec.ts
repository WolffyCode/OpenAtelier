// 设置的快捷键里 agent对话树 那一处（需求 0048、0081）：agent对话树在待改造名单里（需求 0242），这条跟着它冻结，改造它时
// 一起改回来
import { expect, test } from '@playwright/test';
import { SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

test('快捷键从插件的声明列出来：agent对话树 那一处有「归档」，开它时外壳那一处收起', async ({
  page,
}) => {
  const settings = new SettingsUnderTest(page);
  await settings.open();
  await settings.selectTab('快捷键');
  await settings.openShortcuts('agent对话树');
  await expect(settings.card('agent对话树')).toContainText('归档');
  await expect(settings.card('外壳')).toHaveCount(0);
});
