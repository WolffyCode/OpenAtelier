import * as filePicker from '@openatelier/plugin-file-picker';
import filePickerManifest from '@openatelier/plugin-file-picker/plugin.json' with { type: 'json' };
import { hostIdSchema, type PickOptions } from '@openatelier/sdk';
import { createFakeFileService } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWithPlugins } from './workbench-testing.tsx';

const HOST_ID = hostIdSchema.parse('host-test');
const HOME = '/data/tester';
const DEV = `${HOME}/Developer`;
const confirmButton = page.getByRole('button', { name: '添加', exact: true });
const cancelButton = page.getByRole('button', { name: '取消', exact: true });
const dialog = page.getByRole('dialog', { name: '添加项目' });
const search = page.getByRole('searchbox', { name: '搜索' });

function option(name: string) {
  return page.getByRole('option', { name, exact: true });
}

/** 起工作台、装上文件选择器（数据来自假文件服务），把界面画出来。 */
function renderPicker(): ReturnType<typeof renderWithPlugins> {
  return renderWithPlugins({
    services: (root) =>
      root.provide(
        'fs',
        createFakeFileService({
          hostId: HOST_ID,
          home: HOME,
          entries: {
            [`${DEV}/liwa`]: 'dir',
            [`${DEV}/quartz`]: 'dir',
            [`${DEV}/notes.md`]: 'file',
            [`${DEV}/todo.md`]: 'file',
          },
        }).proxy,
      ),
    plugins: [{ manifest: filePickerManifest, module: filePicker, role: 'builtin' }],
  });
}

function pickOptions(extra: Partial<PickOptions> = {}): PickOptions {
  return {
    hostId: HOST_ID,
    mode: 'directory',
    title: { 'zh-CN': '添加项目', en: 'Add project' },
    confirmLabel: '添加',
    startPath: DEV,
    ...extra,
  };
}

describe('文件选择器装在工作台的弹层里', () => {
  test('打开时焦点在目录内容上：按 ↓ 选中第一项、按 ↩ 交出它，弹层关掉', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(pickOptions());
    await expect.element(dialog).toBeVisible();
    await expect.element(option('liwa')).toBeVisible();
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(option('liwa')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await expect(pending).resolves.toEqual({ hostId: HOST_ID, paths: [`${DEV}/liwa`] });
    await expect.element(dialog).not.toBeInTheDocument();
  });

  test('双击目录进去，什么都没选时主按钮交出现在这个目录', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(pickOptions());
    await userEvent.dblClick(option('quartz'));
    await expect.element(page.getByText('（就是现在这个目录）')).toBeVisible();
    await userEvent.click(confirmButton);
    await expect(pending).resolves.toEqual({ hostId: HOST_ID, paths: [`${DEV}/quartz`] });
  });

  test('Esc 先清搜索词、再取消多选，弹层都不关；再按才取消、兑现成 null', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(pickOptions({ mode: 'files' }));
    await userEvent.click(option('notes.md'));
    await userEvent.keyboard('{Meta>}');
    await userEvent.click(option('todo.md'));
    await userEvent.keyboard('{/Meta}');
    await userEvent.fill(search, 'zz');
    await userEvent.keyboard('{Escape}');
    await expect.element(search).toHaveValue('');
    await userEvent.keyboard('{Escape}');
    await expect.element(dialog).toBeVisible();
    await userEvent.click(option('notes.md'));
    await userEvent.keyboard('{Meta>}');
    await userEvent.click(option('todo.md'));
    await userEvent.keyboard('{/Meta}');
    await userEvent.keyboard('{Escape}');
    await expect.element(option('todo.md')).toHaveAttribute('aria-selected', 'false');
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
  });

  test('窗口小时弹层跟着缩，不超出窗口', async () => {
    const { root } = await renderPicker();
    await page.viewport(700, 480);
    const pending = root.filePicker.pick(pickOptions());
    await expect.element(option('liwa')).toBeVisible();
    const box = dialog.element().getBoundingClientRect();
    expect(box.width).toBeLessThanOrEqual(700);
    expect(box.height).toBeLessThanOrEqual(480);
    await userEvent.click(cancelButton);
    await expect(pending).resolves.toBeNull();
  });

  test('点取消兑现成 null', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(pickOptions());
    await expect.element(option('liwa')).toBeVisible();
    await userEvent.click(cancelButton);
    await expect(pending).resolves.toBeNull();
  });
});
