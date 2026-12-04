import '@openatelier/ui/theme.css';
import {
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  startWorkbench,
  type MemoryPage,
  type MemoryStorageHub,
  type StoragePlatform,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasIdOf,
  createCardOfType,
  renderWorkbench,
  testNote,
  testWorkbenchOptions,
} from '../testing.tsx';

const TICKS = 30;
const DEBOUNCE_MS = 300;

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
    viewCol: 0,
    cardTypeId: testNote.cardType.id,
  });
  await vi.waitFor(() => expect(runtime.tabContent(created.tabId)?.status).toBe('ready'));
  const content = runtime.tabContent(created.tabId);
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
    expect(viewer.persistence.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(editor.persistence.getStatus()).toEqual({ mode: 'read-only', reason: 'other-tab' });
    await editor.dispose();
  });

  test('升级被别的页面挡住：提示关掉其他页面再刷新，带「刷新」按钮', async () => {
    const memory = createMemoryPage();
    const runtime = await startOn({ ...memory.platform, storage: { status: 'blocked' } });
    await renderWorkbench({ runtime });
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('请关掉其他打开着的 OpenAtelier 页面，然后刷新');
    await expect.element(page.getByRole('button', { name: '刷新' })).toBeInTheDocument();
  });

  test('写不进去：顶上提示「改动没能保存」并引导刷新；空间满了单独说', async () => {
    const { storage, first } = sharedPages();
    const runtime = await startOn(first.platform);
    await renderWorkbench({ runtime });
    storage.failWrites('quota', 1);
    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'code' });
    await settle();
    await expect.element(page.getByRole('alert')).toHaveTextContent('存储空间不够');
    storage.failWrites('connection-lost', 1);
    await runtime.canvasList.dispatch('renameCanvas', {
      canvasId: activeCanvasIdOf(runtime),
      name: '改名',
    });
    await settle();
    await expect.element(page.getByRole('alert')).toHaveTextContent('改动没能保存，请刷新页面');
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
    await vi.waitFor(() => expect(viewer.tabContent(tabId)?.status).toBe('ready'));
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
    const stored = storage.read().tabStates[0]?.value;
    if (typeof stored !== 'object' || stored === null) {
      throw new Error('存储里没有页签内容');
    }
    storage.seed({ tabStates: [{ key: tabId, value: { ...stored, state: { text: 42 } } }] });

    const reopened = createMemoryPage({ storage, locks: createMemoryLockHub() });
    const runtime = await startOn(reopened.platform);
    await renderWorkbench({ runtime });
    await vi.waitFor(() => expect(runtime.persistence.tabNotice(tabId)).toBe('reset'));
    await expect
      .element(page.getByTitle('存下来的内容读不出来，另外留了一份，现在从头开始'))
      .toBeInTheDocument();
  });
});
