import {
  createClientRoot,
  createMemoryPage,
  startWorkbench,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import * as filePicker from '@openatelier/plugin-file-picker';
import { hostIdSchema, type Context, type PickOptions } from '@openatelier/sdk';
import { createFakeFileService } from '@openatelier/testkit';
import '@openatelier/ui/theme.css';
import { Workbench } from '@openatelier/workbench';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';

const HOST_ID = hostIdSchema.parse('host-test');
const HOME = '/data/tester';
const DEV = `${HOME}/Developer`;
const NO_CAPABILITIES = { has: () => false };
const LOCALE = 'zh-CN';
const confirmButton = page.getByRole('button', { name: '添加', exact: true });
const cancelButton = page.getByRole('button', { name: '取消', exact: true });
const dialog = page.getByRole('dialog', { name: '添加项目' });
const list = page.getByRole('listbox', { name: '目录内容' });
const filter = page.getByRole('textbox', { name: '筛选当前目录' });

/** 起工作台、装上文件选择器（数据来自假文件服务），把界面画出来。 */
async function renderPicker(): Promise<{ root: Context; runtime: WorkbenchRuntime }> {
  await page.viewport(1200, 800);
  const root = createClientRoot();
  root.provide(
    'fs',
    createFakeFileService({
      hostId: HOST_ID,
      home: HOME,
      entries: {
        [`${DEV}/liwa`]: 'dir',
        [`${DEV}/quartz`]: 'dir',
        [`${DEV}/notes.md`]: 'file',
      },
    }).proxy,
  );
  const runtime = await startWorkbench({
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    appVersion: '0.0.0-test',
  });
  root.plugin(filePicker);
  const container = document.createElement('div');
  container.style.height = '800px';
  document.body.append(container);
  const reactRoot = createRoot(container);
  reactRoot.render(<Workbench runtime={runtime} locale={LOCALE} platform={NO_CAPABILITIES} />);
  onTestFinished(async () => {
    reactRoot.unmount();
    container.remove();
    await runtime.dispose();
  });
  return { root, runtime };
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

describe('文件选择器的最简测试视图', () => {
  test('列出当前目录；双击进目录，点主按钮交出当前目录', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(pickOptions());
    await expect.element(dialog).toBeVisible();
    await expect.element(list.getByRole('option', { name: 'liwa' })).toBeVisible();
    await expect
      .element(list.getByRole('option', { name: 'notes.md' }))
      .toHaveAttribute('aria-disabled', 'true');
    await userEvent.dblClick(list.getByRole('option', { name: 'liwa' }));
    await expect.element(page.getByText(`就是现在这个目录：${DEV}/liwa`)).toBeVisible();
    await userEvent.click(confirmButton);
    await expect(pending).resolves.toEqual({ hostId: HOST_ID, paths: [`${DEV}/liwa`] });
    await expect.element(dialog).not.toBeInTheDocument();
  });

  test('过滤框筛当前目录；有字时 Esc 先清空、弹层不关，再按才取消', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(pickOptions());
    await expect.element(list.getByRole('option', { name: 'quartz' })).toBeVisible();
    await userEvent.fill(filter, 'pas');
    await expect.element(list.getByRole('option', { name: 'liwa' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(filter).toHaveValue('');
    await expect.element(list.getByRole('option', { name: 'liwa' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
  });

  test('选中标了不能选的目录：主按钮不可点，底下写原因；点取消兑现成 null', async () => {
    const { root } = await renderPicker();
    const pending = root.filePicker.pick(
      pickOptions({
        disabled: [{ hostId: HOST_ID, path: `${DEV}/quartz`, reason: '已在这棵树里' }],
      }),
    );
    // 标了原因的那一行，名字后面跟着原因的小标签
    await userEvent.click(list.getByRole('option', { name: /^quartz/ }));
    await expect.element(page.getByText('「quartz」：已在这棵树里')).toBeVisible();
    await expect.element(confirmButton).toBeDisabled();
    await userEvent.click(cancelButton);
    await expect(pending).resolves.toBeNull();
  });
});
