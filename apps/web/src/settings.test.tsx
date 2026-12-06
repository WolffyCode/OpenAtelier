import * as filePicker from '@openatelier/plugin-file-picker';
import * as settings from '@openatelier/plugin-settings';
import { hostIdSchema, SHELL_SHORTCUTS } from '@openatelier/sdk';
import { createFakeFileService } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { MAC_KEYBOARD, renderWithPlugins } from './workbench-testing.tsx';

const HOST_ID = hostIdSchema.parse('host-test');
const PICKER = '文件选择器';
const settingsPage = page.getByRole('region', { name: '设置' });
const searchBox = page.getByRole('textbox', { name: '搜索设置' });

function card(title: string) {
  return settingsPage.getByRole('group', { name: title, exact: true });
}

function tabButton(title: string) {
  return page
    .getByRole('navigation', { name: '设置页签' })
    .getByRole('button', { name: new RegExp(`^${title}`) });
}

/** 一行设置的整行文字，按行名找。 */
function rowText(cardTitle: string, rowTitle: string): string | null | undefined {
  const title = card(cardTitle).getByText(rowTitle, { exact: true }).element();
  return title.closest('[data-settings-row]')?.textContent;
}

/** 起工作台、装上文件选择器和系统的设置页签，打开设置。 */
async function openSettings(appVersion = '1.2.0') {
  const rendered = await renderWithPlugins((root) => {
    root.provide(
      'fs',
      createFakeFileService({ hostId: HOST_ID, home: '/data/tester', entries: {} }).proxy,
    );
    root.plugin(filePicker);
    root.plugin(settings, { appVersion, keyboard: MAC_KEYBOARD });
  });
  await userEvent.keyboard('{Meta>},{/Meta}');
  await expect.element(settingsPage).toBeVisible();
  return rendered;
}

describe('系统的两个设置页签（需求 0048）', () => {
  test('只有「通用」「快捷键」，「组件」暂时为空；「通用」写着版本和许可证', async () => {
    await openSettings();
    const nav = page.getByRole('navigation', { name: '设置页签' });
    const tabs = nav.getByRole('button').elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual(['通用', '快捷键']);
    await expect.element(nav.getByText('暂时为空')).toBeVisible();
    await expect.element(card('通用').getByText('版本')).toBeVisible();
    expect(rowText('通用', '版本')).toBe('版本1.2.0');
    expect(rowText('通用', '许可证')).toBe('许可证Apache-2.0');
    expect(card('通用').getByRole('switch').elements()).toHaveLength(0);
  });

  test('还没发过版写「开发版」', async () => {
    await openSettings('0.0.0');
    await expect.element(card('通用').getByText('开发版')).toBeVisible();
  });

  test('「快捷键」先停在外壳：全部列出来，写着 Mac 的键；点「文件选择器」换成它的', async () => {
    await openSettings();
    await userEvent.click(tabButton('快捷键'));
    await expect.element(card('外壳').getByText('在哪都有效')).toBeVisible();
    const rowCount = card('外壳').element().querySelectorAll('[data-settings-row]').length;
    expect(rowCount).toBe(Object.keys(SHELL_SHORTCUTS).length);
    expect(rowText('外壳', '关页签')).toBe('关页签⌘W');
    expect(rowText('外壳', '全屏')).toBe('全屏⌘↩⌃⌘F');
    const owners = card('快捷键').getByRole('button');
    expect(owners.elements().map((owner) => owner.textContent)).toEqual(['外壳', PICKER]);
    await expect.element(owners.nth(0)).toHaveAttribute('aria-current', 'true');

    await userEvent.click(owners.nth(1));
    await expect.element(card(PICKER).getByText(`「${PICKER}」开着时有效`)).toBeVisible();
    expect(rowText(PICKER, '显示隐藏文件')).toBe('显示隐藏文件⇧⌘.');
    await expect.element(owners.nth(1)).toHaveAttribute('aria-current', 'true');
    await expect.element(card('外壳')).not.toBeInTheDocument();
  });

  test('按键搜：⌘W 搜到「关页签」，↩ 跳过去、那一行亮一下', async () => {
    await openSettings();
    await userEvent.fill(searchBox, '⌘W');
    await expect.element(card('搜索结果').getByText('快捷键 › 外壳')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.element(card('外壳')).toBeVisible();
    const title = card('外壳').getByText('关页签', { exact: true });
    await expect
      .poll(() => title.element().closest('[data-settings-row]')?.getAnimations().length)
      .toBe(1);
  });

  test('别的插件能打开设置到某一处', async () => {
    const { root } = await openSettings();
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
    const { root } = await openSettings();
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
});
