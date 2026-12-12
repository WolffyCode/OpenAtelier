import '@openatelier/ui/theme.css';
import {
  canvasView,
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  seedCanvas,
  startWorkbench,
  type MemoryPage,
  type MemoryStorageHub,
  type StoragePlatform,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { activeCanvasIdOf, createCardOfType, renderWorkbench, testNote } from '../testing.tsx';
import { testWorkbenchOptions } from '../kernel-page-testing.tsx';

const TICKS = 30;
const DEBOUNCE_MS = 300;
// 比最长的那次退避还长：手动调度往前走这么多，排着的重试一定放行了
const LONGEST_RETRY_MS = 5000;

async function settle(): Promise<void> {
  for (let tick = 0; tick < TICKS; tick += 1) {
    await Promise.resolve();
  }
}

async function startOn(platform: StoragePlatform): Promise<WorkbenchRuntime> {
  const runtime = await startWorkbench(testWorkbenchOptions(platform));
  runtime.components.register(testNote.component);
  runtime.cardTypes.register(testNote.cardType);
  return runtime;
}

function sharedPages(): {
  readonly storage: MemoryStorageHub;
  readonly first: MemoryPage;
  readonly second: MemoryPage;
} {
  const shared = { storage: createMemoryStorageHub(), locks: createMemoryLockHub() };
  return {
    storage: shared.storage,
    first: createMemoryPage(shared),
    second: createMemoryPage(shared),
  };
}

async function addNote(
  runtime: WorkbenchRuntime,
  text: string,
): Promise<{ cardId: CardId; tabId: TabId }> {
  const created = await createCardOfType(runtime, {
    canvasId: activeCanvasIdOf(runtime),
    cardTypeId: testNote.cardType.id,
  });
  await vi.waitFor(() =>
    expect(runtime.componentHost.content(created.tabId)?.status).toBe('ready'),
  );
  const content = runtime.componentHost.content(created.tabId);
  if (content?.status !== 'ready') {
    throw new Error('页签没建好');
  }
  await content.model.dispatch('write', { text });
  return created;
}

function writeEverything(memory: MemoryPage): Promise<void> {
  memory.scheduler.runFrame();
  memory.scheduler.advance(DEBOUNCE_MS);
  return settle();
}

describe('存储的提示条', () => {
  test('能正常编辑时不显示', async () => {
    await renderWorkbench();
    await expect.element(page.getByText('在这里编辑')).not.toBeInTheDocument();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  test('画布在别的页面编辑：提示可能不是最新的；点「在这里编辑」接管，提示消失', async () => {
    const { first, second } = sharedPages();
    const editor = await startOn(first.platform);
    const viewer = await startOn(second.platform);
    await renderWorkbench({ runtime: viewer });
    await expect
      .element(page.getByText('画布正在另一个标签页里编辑，这里看到的可能不是最新的'))
      .toBeInTheDocument();
    await userEvent.click(page.getByRole('button', { name: '在这里编辑' }), { force: true });
    await expect.element(page.getByRole('button', { name: '在这里编辑' })).not.toBeInTheDocument();
    expect(viewer.storage.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(editor.storage.getStatus()).toEqual({ mode: 'read-only', reason: 'other-tab' });
    await editor.dispose();
  });

  test('删库被别的页面挡住：提示关掉其他页面再刷新，带「刷新」按钮', async () => {
    const memory = createMemoryPage();
    const runtime = await startOn({ ...memory.platform, storage: { status: 'blocked' } });
    await renderWorkbench({ runtime });
    await expect
      .element(page.getByText('请关掉其他打开着的 OpenAtelier 页面，然后刷新'))
      .toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: '刷新' })).toBeInTheDocument();
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  test('空间不够单独提示；退避重试写进去以后提示自己消失', async () => {
    const { storage, first } = sharedPages();
    const runtime = await startOn(first.platform);
    await renderWorkbench({ runtime });
    storage.failWrites('quota', 1);
    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'code' });
    await settle();
    await expect
      .element(page.getByText('存储空间不够，改动没能保存；腾出空间后刷新页面'))
      .toBeInTheDocument();
    // 退避的那一下由手动调度放行：这次写进去了，提示就该消失
    first.scheduler.advance(LONGEST_RETRY_MS);
    await settle();
    await expect
      .element(page.getByText('存储空间不够，改动没能保存；腾出空间后刷新页面'))
      .not.toBeInTheDocument();
    expect(canvasView(storage).canvases).toHaveLength(2);
  });

  test('连接丢了：提示「改动没能保存」并引导刷新', async () => {
    const { storage, first } = sharedPages();
    const runtime = await startOn(first.platform);
    await renderWorkbench({ runtime });
    storage.failWrites('connection-lost', 1);
    await runtime.canvasList.dispatch('renameCanvas', {
      canvasId: activeCanvasIdOf(runtime),
      name: '改名',
    });
    await settle();
    await expect.element(page.getByText('改动没能保存，请刷新页面')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: '刷新' })).toBeInTheDocument();
  });
});

describe('只读的页面和页签上的提示', () => {
  test('只读时便签的输入框被禁掉，内容还是能看', async () => {
    const { first, second } = sharedPages();
    const editor = await startOn(first.platform);
    const { tabId } = await addNote(editor, '编辑的页面写的');
    await writeEverything(first);
    const viewer = await startOn(second.platform);
    await renderWorkbench({ runtime: viewer });
    await vi.waitFor(() => expect(viewer.componentHost.content(tabId)?.status).toBe('ready'));
    expect(viewer.persistence.isReadOnly()).toBe(true);
    const field = page.getByRole('textbox');
    await expect.element(field).toBeDisabled();
    await expect.element(field).toHaveValue('编辑的页面写的');
    await editor.dispose();
  });

  test('存下来的内容读不出来：页签上一个带说明的小提示', async () => {
    const { storage, first } = sharedPages();
    const editor = await startOn(first.platform);
    const { tabId } = await addNote(editor, '好的内容');
    await writeEverything(first);
    await editor.dispose();
    const stored = canvasView(storage).tabStates[0]?.value;
    if (typeof stored !== 'object' || stored === null) {
      throw new Error('存储里没有页签内容');
    }
    seedCanvas(storage, { tabStates: [{ key: tabId, value: { ...stored, state: { text: 42 } } }] });

    const reopened = createMemoryPage({ storage, locks: createMemoryLockHub() });
    const runtime = await startOn(reopened.platform);
    await renderWorkbench({ runtime });
    await vi.waitFor(() => expect(runtime.persistence.tabNotice(tabId)).toBe('reset'));
    await expect
      .element(page.getByTitle('存下来的内容读不出来，另外留了一份，现在从头开始'))
      .toBeInTheDocument();
  });
});
