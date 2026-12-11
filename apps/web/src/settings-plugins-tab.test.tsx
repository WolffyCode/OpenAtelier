// 设置的「插件」页签（需求 0235、0117）：K11 重写这个页签，这几条在待改造名单里（需求 0242），由 K11 改写后移出
import * as filePicker from '@openatelier/plugin-file-picker';
import filePickerManifest from '@openatelier/plugin-file-picker/plugin.json' with { type: 'json' };
import { pluginDetailStep, SYSTEM_SETTINGS_TABS } from '@openatelier/workbench';
import { describe, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { settingsPage, card, tabButton, openSettings, errorLogs } from './settings-page-testing.ts';

const PICKER = '文件选择器';

const openSettingsWithPicker = () =>
  openSettings({ plugins: [{ id: filePickerManifest.id, kind: 'system', module: filePicker }] });

describe('「插件」页签', () => {
  test('壳子从外面打开设置：停在「插件」页签，再往右开到某个插件的详情（需求 0235）', async () => {
    const { runtime } = await openSettingsWithPicker();
    await userEvent.keyboard('{Escape}');
    await expect.element(settingsPage).not.toBeInTheDocument();
    await runtime.settings.open(SYSTEM_SETTINGS_TABS.plugins, {
      path: [pluginDetailStep('openatelier.file-picker')],
    });
    await expect.element(tabButton('插件')).toHaveAttribute('aria-current', 'true');
    await expect.element(card('已安装')).toBeVisible();
    await expect.element(card(PICKER).getByText('openatelier.file-picker')).toBeVisible();
  });

  test('往右开卡、点插件开详情：没记下一条错误（reveal 一次都没被拒）', async () => {
    const { root } = await openSettingsWithPicker();
    // 设置里的卡往右开：速查点一处（提示是 null）、「插件」列表点一个插件开详情（target 是 { id }）
    await userEvent.click(card('快捷键').getByRole('button', { name: PICKER, exact: true }));
    await expect.element(card(PICKER).getByRole('table', { name: PICKER })).toBeVisible();
    await userEvent.click(tabButton('插件'));
    await userEvent.click(
      card('已安装').getByRole('button', { name: new RegExp(`^${PICKER}\\s`) }),
    );
    await expect.element(card(PICKER)).toBeVisible();
    expect(errorLogs(root)).toEqual([]);
  });

  test('一个插件都没有（需求 0235）：「插件」页签点开有「已安装」，有内容', async () => {
    await openSettings();
    await userEvent.click(tabButton('插件'));
    await expect.element(card('已安装')).toBeVisible();
    expect(card('已安装').element().textContent).not.toBe('');
  });
});
