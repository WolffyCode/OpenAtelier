// 设置页面里用文件选择器的几条（需求 0048、0081）：文件选择器在待改造名单里（需求 0242），这几条跟着它冻结，改造它时
// 一起改回来
import * as filePicker from '@openatelier/plugin-file-picker';
import filePickerManifest from '@openatelier/plugin-file-picker/plugin.json' with { type: 'json' };
import { createFakeFileService } from '@openatelier/testkit';
import { hostIdSchema, SHELL_SHORTCUTS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  settingsPage,
  card,
  tabButton,
  shortcutRow,
  editShortcut,
  openSettings,
} from './settings-page-testing.ts';

const HOST_ID = hostIdSchema.parse('host-test');
const PICKER = '文件选择器';

const openSettingsWithPicker = () =>
  openSettings({
    services: (root) =>
      root.provide(
        'fs',
        createFakeFileService({ hostId: HOST_ID, home: '/data/tester', entries: {} }).proxy,
      ),
    plugins: [{ id: filePickerManifest.id, kind: 'system', module: filePicker }],
  });

describe('设置里的文件选择器', () => {
  test('「快捷键」一打开是速查：各处一块、最多 6 条，写着 Mac 的键；点一处往右开它的表，速查缩成列表（需求 0081）', async () => {
    await openSettingsWithPicker();
    await userEvent.click(tabButton('快捷键'));
    const shellBlock = card('快捷键').getByRole('region', { name: '外壳' });
    await expect.element(shellBlock.getByText('在哪都有效')).toBeVisible();
    await expect
      .element(shellBlock.getByRole('button', { name: /^在右边插一张卡/ }))
      .toHaveTextContent('在右边插一张卡⌘D');
    const hiddenCount = Object.keys(SHELL_SHORTCUTS).length - 6;
    await expect.element(shellBlock.getByText(`还有 ${hiddenCount} 条`)).toBeVisible();
    await expect.element(card('快捷键').getByRole('region', { name: PICKER })).toBeVisible();

    await userEvent.click(card('快捷键').getByRole('button', { name: PICKER, exact: true }));
    await expect.element(card(PICKER).getByRole('table', { name: PICKER })).toBeVisible();
    await expect.element(shortcutRow(PICKER, '显示隐藏文件')).toHaveTextContent('⇧⌘.');
    await expect.element(card(PICKER).getByText(`「${PICKER}」开着时有效`).first()).toBeVisible();
    const owners = card('快捷键').getByRole('button');
    await expect
      .poll(() => owners.elements().map((owner) => owner.textContent))
      .toEqual(['外壳', PICKER]);
    await expect.element(owners.nth(1)).toHaveAttribute('aria-current', 'true');

    await userEvent.click(owners.nth(0));
    await expect.element(shortcutRow('外壳', '全屏')).toHaveTextContent('⌘↩⌃⌘F');
    await expect.element(card(PICKER)).not.toBeInTheDocument();
  });

  test('别的插件能打开设置到某一处', async () => {
    const { root } = await openSettingsWithPicker();
    await userEvent.keyboard('{Escape}');
    await expect.element(settingsPage).not.toBeInTheDocument();
    await root.settings.open('openatelier.settings/shortcuts-tab', {
      path: [
        {
          kind: 'openatelier.settings/shortcut-group',
          target: { owner: 'openatelier.file-picker/picker' },
        },
      ],
    });
    await expect.element(card(PICKER)).toBeVisible();
    await expect.element(tabButton('快捷键')).toHaveAttribute('aria-current', 'true');
  });

  test('插件弹层盖在设置上：Esc、⌘, 先归它，关掉以后设置还在', async () => {
    const { root } = await openSettingsWithPicker();
    const pending = root.filePicker.pick({
      hostId: HOST_ID,
      mode: 'directory',
      title: '选目录',
      confirmLabel: '选',
    });
    const dialog = page.getByRole('dialog', { name: '选目录' });
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsPage).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(settingsPage).toBeVisible();
  });

  test('组件的键盖住外壳的：两边都写清楚归谁', async () => {
    await openSettingsWithPicker();
    const pickerEditor = await editShortcut(PICKER, '前进');
    await expect
      .element(pickerEditor.getByText(`在「${PICKER}」里按 ⌘]，是这一条，不是外壳的「下一张卡」。`))
      .toBeVisible();
    const shellEditor = await editShortcut('外壳', '下一张卡');
    await expect
      .element(shellEditor.getByText(`在「${PICKER}」里按 ⌘]，是那里的「前进」，不是这一条。`))
      .toBeVisible();
  });
});
