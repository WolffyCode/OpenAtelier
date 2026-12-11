// 目录树卡和看文件的卡的组件测试：接假文件服务，把界面画出来核对（需求 0074）
import '@openatelier/ui/theme.css';
import type { ModelHandle, OverlayService } from '@openatelier/sdk';
import { createMemoryState, createTestModel, type FakeEntrySpec } from '@openatelier/testkit';
import {
  themeTokens,
  LocaleProvider,
  StandaloneShortcutScope,
  type ViewProps,
} from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  createFakeHosts,
  createWatchableFiles,
  TEST_HOME,
  TEST_HOST,
} from '../models/files-testing.ts';
import { components } from '../components.ts';
import { quickOpenModel } from '../models/quick-open.ts';
import { textFileModel } from '../models/text-file.ts';
import { fileTreeModel } from '../models/tree.ts';
import { QuickOpenView } from './quick-open-view.tsx';
import { TextFileView } from './text-view.tsx';
import { FileTreeView } from './tree-view.tsx';

const LOCALE = 'zh-CN';
const BOX = { width: 320, height: 400, cols: 6, rows: 14 };
const PLATFORM = { has: () => false };
const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;
const CONTENT_LAYER = 'content';
const noop = () => undefined;
const ROOT = `${TEST_HOME}/app`;
const ENTRIES: Readonly<Record<string, FakeEntrySpec>> = {
  [`${ROOT}/src/index.ts`]: { kind: 'file', text: 'export {};\n' },
  [`${ROOT}/README.md`]: { kind: 'file', text: '# 标题\n第二行\n' },
  [`${ROOT}/logo.png`]: { kind: 'file', isBinary: true },
  [`${TEST_HOME}/empty`]: 'dir',
};

function show<Handle extends ModelHandle>(
  View: (props: ViewProps<Handle>) => ReactNode,
  model: Handle,
): void {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  container.style.height = `${String(BOX.height)}px`;
  const root = createRoot(container);
  act(() =>
    root.render(
      <LocaleProvider locale={LOCALE}>
        <StandaloneShortcutScope
          keyboard={MAC_KEYBOARD}
          owner={model.type}
          layer={CONTENT_LAYER}
          shortcuts={components.find((each) => each.id === model.type)?.shortcuts ?? []}
          model={model}
          onError={noop}
        >
          <View
            model={model}
            size={BOX}
            isFocused
            isActive
            isReadOnly={false}
            theme={themeTokens}
            platform={PLATFORM}
          />
        </StandaloneShortcutScope>
      </LocaleProvider>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
}

async function treeModel() {
  const files = createWatchableFiles(ENTRIES);
  return createTestModel(
    fileTreeModel,
    {},
    {
      fs: files.proxy,
      hosts: createFakeHosts().hosts,
      state: createMemoryState(),
    },
  );
}

describe('目录树卡', () => {
  test('没打开文件夹：一句说明和「打开文件夹…」', async () => {
    show(FileTreeView, await treeModel());
    await expect.element(page.getByText('没有打开文件夹')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '打开文件夹…' })).toBeVisible();
  });

  test('打开了：文件夹名那一行、每一行带 Material 图标；点文件夹展开', async () => {
    const model = await treeModel();
    show(FileTreeView, model);
    await model.dispatch('openFolder', { path: ROOT });
    await expect.element(page.getByTitle('换一个文件夹')).toHaveTextContent('app');
    const src = page.getByRole('treeitem', { name: 'src' });
    await expect.element(src).toBeVisible();
    await vi.waitFor(() => expect(src.element().querySelector('img')?.src).toContain('folder-src'));
    await src.click();
    await expect.element(page.getByRole('treeitem', { name: 'index.ts' })).toBeVisible();
    expect(
      page.getByRole('treeitem', { name: 'index.ts' }).element().querySelector('img')?.src,
    ).toContain('typescript');
  });

  test('空文件夹、读不了的文件夹各有提示', async () => {
    const model = await treeModel();
    show(FileTreeView, model);
    await model.dispatch('openFolder', { path: `${TEST_HOME}/empty` });
    await expect.element(page.getByText('这个文件夹是空的')).toBeVisible();
    await model.dispatch('openFolder', { path: `${TEST_HOME}/gone` });
    await expect.element(page.getByText('这个文件夹不在了')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '重新打开…' })).toBeVisible();
  });
});

async function textModel(path: string, name: string) {
  const files = createWatchableFiles(ENTRIES);
  const hosts = createFakeHosts().hosts;
  const params = { hostId: TEST_HOST, path, name };
  return createTestModel(textFileModel, params, { fs: files.proxy, hosts });
}

describe('看文件的卡', () => {
  test('文本照原样显示', async () => {
    show(TextFileView, await textModel(`${ROOT}/README.md`, 'README.md'));
    await expect.element(page.getByText('第二行')).toBeVisible();
  });

  test('不是文本的写明；文件不在了写原因和「重试」', async () => {
    show(TextFileView, await textModel(`${ROOT}/logo.png`, 'logo.png'));
    await expect.element(page.getByText('不是文本文件，先不显示内容')).toBeVisible();
  });

  test('文件不在了写原因和「重试」', async () => {
    show(TextFileView, await textModel(`${ROOT}/gone.md`, 'gone.md'));
    await expect.element(page.getByText('这个文件不在了')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '重试' })).toBeVisible();
  });
});

async function quickModel(folder: { hostId: typeof TEST_HOST; path: string; name: string } | null) {
  const files = createWatchableFiles(ENTRIES);
  const resolved: unknown[] = [];
  const overlays: OverlayService = {
    register: () => () => Promise.resolve(),
    open: () => Promise.resolve(null),
    resolve: (result) => {
      resolved.push(result);
    },
    cancel: () => undefined,
  };
  const params = { folder, recentFiles: [] };
  const model = await createTestModel(quickOpenModel, params, { fs: files.proxy, overlays });
  return { model, resolved };
}

describe('⌘P 的弹层', () => {
  test('打字列出对上的文件、命中的字标出来、写在哪个文件夹里；↩ 交回亮着的那一项', async () => {
    const { model, resolved } = await quickModel({ hostId: TEST_HOST, path: ROOT, name: 'app' });
    show(QuickOpenView, model);
    await expect.element(page.getByText('在 app 里找')).toBeVisible();
    const box = page.getByRole('textbox', { name: '按名字找文件' });
    await box.fill('index');
    const option = page.getByRole('option', { name: /index\.ts/ });
    await expect.element(option).toBeVisible();
    expect(option.element().querySelector('mark')?.textContent).toBe('index');
    expect(option.element().textContent).toContain('src');
    await expect.element(option).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(resolved).toEqual([
        expect.objectContaining({
          placement: 'rule',
          item: expect.objectContaining({ path: `${ROOT}/src/index.ts` }),
        }),
      ]),
    );
  });

  test('没打开文件夹时写明先去打开一个', async () => {
    const { model } = await quickModel(null);
    show(QuickOpenView, model);
    await expect
      .element(page.getByText('先在目录树卡里打开一个文件夹，⌘P 就在它里面找'))
      .toBeVisible();
  });
});
