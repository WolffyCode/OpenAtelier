import { PluginTable } from '../plugins/plugin-table.ts';
import {
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type CanvasId,
  type CardId,
  type Context,
  type StartupCanvas,
  type TabId,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import type { CanvasState } from '../models/canvas-state.ts';
import { ReadOnlyError } from '../models/model-instance.ts';
import { registerTestCards } from '../runtime/testing.ts';
import { startWorkbench, type WorkbenchRuntime } from '../runtime/workbench-runtime.ts';
import { TAB_STATE_DEBOUNCE_MS } from './change-tracker.ts';
import {
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  type MemoryLockHub,
  type MemoryPage,
  type MemoryStorageHub,
} from '../storage/memory-platform.ts';
import type { StoragePlatform } from '../storage/platform.ts';
import { canvasView, seedCanvas } from './testing.ts';
import { TEST_APP } from '../plugins/testing.ts';
import { TEST_VIEW } from '../routing/testing.ts';

const NOTE = 'openatelier.test/note';
const TICKS = 30;
const MOVED_CAMERA = { x: 640, y: -120, zoom: 0.75 };
const NEWER_VERSION = 9;

interface Note {
  readonly text: string;
}

function noteComponent(options: { readonly shouldSnapshotFail?: () => boolean } = {}) {
  const model = defineModel({
    type: NOTE,
    params: z.object({}),
    persisted: z.object({ text: z.string() }),
    persistedVersion: 1,
    commands: {
      write: {
        input: z.object({ text: z.string() }),
        output: z.void(),
        describe: '写字',
        visibility: 'internal',
        risk: 'safe',
      },
      peek: {
        input: z.object({}),
        output: z.string(),
        describe: '读字',
        visibility: 'internal',
        risk: 'read',
      },
    },
    create(_ctx: Context, _params: Record<string, never>, persisted: Note | undefined) {
      const state: Note = persisted ?? { text: '' };
      return {
        state,
        commands: {
          write: ({ text }, { setState }) => setState({ text }),
          peek: (_input, { getState }) => getState().text,
        },
        snapshot: ({ text }) => {
          if (options.shouldSnapshotFail?.() === true) {
            throw new Error('snapshot 坏了');
          }
          return { text };
        },
      };
    },
  });
  return defineComponent({
    model,
    views: { web: { platform: 'web' } },
    tab: { title: () => '便签', icon: () => 'note', isDirty: () => false },
  });
}

const noteCard = defineCardType({
  id: NOTE,
  title: '便签',
  icon: 'note',
  color: 'yellow',
  defaultSize: { w: 8, h: 8 },
  component: NOTE,
});

// 内存存储、调度都在微任务里推进：多等几轮就都落定了
async function settle(): Promise<void> {
  for (let tick = 0; tick < TICKS; tick += 1) {
    await Promise.resolve();
  }
}

interface Shared {
  readonly storage: MemoryStorageHub;
  readonly locks: MemoryLockHub;
}

function createShared(): Shared {
  return { storage: createMemoryStorageHub(), locks: createMemoryLockHub() };
}

interface OpenedPage {
  readonly runtime: WorkbenchRuntime;
  readonly page: MemoryPage;
  /** 撤掉示例组件的登记（模拟插件被卸掉）。 */
  readonly unregister: () => Promise<void>;
  readonly register: () => Promise<() => Promise<void>>;
}

async function openPage(
  shared: Shared,
  options: {
    readonly platform?: StoragePlatform;
    readonly shouldSnapshotFail?: () => boolean;
    readonly startupCanvas?: StartupCanvas;
  } = {},
): Promise<OpenedPage> {
  const page = createMemoryPage(shared);
  const root = new RootContext();
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '主页', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform: options.platform ?? page.platform,
    app: TEST_APP,
    startupCanvas: options.startupCanvas,
  });
  const component = noteComponent(options);
  const register = () => registerTestCards(root, { component, cardType: noteCard });
  const unregister = await register();
  return { runtime, page, unregister, register };
}

function activeCanvasOf(runtime: WorkbenchRuntime): CanvasId {
  const canvasId = runtime.canvasList.getState().activeCanvasId;
  if (canvasId === null) {
    throw new Error('没有当前画布');
  }
  return canvasId;
}

async function addNote(runtime: WorkbenchRuntime, text: string): Promise<TabId> {
  const canvasId = activeCanvasOf(runtime);
  const { tabId } = await runtime.createBlankCard({ canvasId });
  await runtime.fillBlankTab({ canvasId, tabId, cardTypeId: NOTE });
  await vi.waitFor(() => expect(runtime.componentHost.content(tabId)?.status).toBe('ready'));
  await writeNote(runtime, tabId, text);
  return tabId;
}

async function writeNote(runtime: WorkbenchRuntime, tabId: TabId, text: string): Promise<void> {
  const content = runtime.componentHost.content(tabId);
  if (content?.status !== 'ready') {
    throw new Error(`页签 ${tabId} 还没建好`);
  }
  await content.model.dispatch('write', { text });
}

function noteText(runtime: WorkbenchRuntime, tabId: TabId): unknown {
  const content = runtime.componentHost.content(tabId);
  return content?.status === 'ready' ? content.model.getState() : undefined;
}

/** 在当前画布上放一张便签卡，再给它加一个空白页签（加的那个是当前页签）。 */
async function addNoteWithBlankTab(
  runtime: WorkbenchRuntime,
): Promise<{ readonly first: TabId; readonly second: TabId }> {
  const canvasId = activeCanvasOf(runtime);
  const first = await addNote(runtime, '第一个页签');
  const card = runtime
    .canvas(canvasId)
    ?.getState()
    .cards.find((each) => each.activeTabId === first);
  if (card === undefined) {
    throw new Error('便签卡没放上去');
  }
  const { tabId: second } = await runtime.addBlankTab({ canvasId, cardId: card.id });
  return { first, second };
}

function activeTabOf(state: CanvasState, cardId: CardId): TabId | undefined {
  return state.cards.find((card) => card.id === cardId)?.activeTabId;
}

/** 存储里这张画布的记录；没有时是 `undefined`。 */
function storedCanvas(shared: Shared, canvasId: CanvasId): unknown {
  return canvasView(shared.storage).canvases.find((entry) => entry.key === canvasId)?.value;
}

// 让排着的布局（下一帧）和内容（防抖）都写下去
async function writeEverything(page: MemoryPage): Promise<void> {
  page.scheduler.runFrame();
  page.scheduler.advance(TAB_STATE_DEBOUNCE_MS);
  await settle();
}

describe('存下来、读回来', () => {
  test('首次打开：只有一张空的「主页」，连同画布列表一起写进画布分区，写入权编号和申请长期保存的结果记进内核的 meta', async () => {
    const shared = createShared();
    const { runtime } = await openPage(shared);
    await settle();
    expect(runtime.canvasList.getState().canvases.map((canvas) => canvas.name)).toEqual(['主页']);
    expect(runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(canvasView(shared.storage).canvases).toHaveLength(1);
    expect(canvasView(shared.storage).list).toMatchObject({
      canvasOrder: [activeCanvasOf(runtime)],
    });
    expect(shared.storage.read().meta).toEqual({ editorEpoch: 1, isPersistenceGranted: true });
  });

  test('重开以后画布列表、布局、镜头、页签内容都照旧', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const tabId = await addNote(first.runtime, '你好');
    const canvasId = activeCanvasOf(first.runtime);
    await first.runtime.canvas(canvasId)?.dispatch('setCamera', { camera: MOVED_CAMERA });
    await first.runtime.canvasList.dispatch('renameCanvas', { canvasId, name: '工作' });
    await first.runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    await first.runtime.canvasList.dispatch('moveCanvas', { canvasId, index: 1 });
    await writeEverything(first.page);
    const layout = first.runtime.canvas(canvasId)?.getState().cards;
    await first.runtime.dispose();

    const second = await openPage(shared);
    const list = second.runtime.canvasList.getState();
    expect(list.canvases.map((canvas) => canvas.name)).toEqual(['第二张', '工作']);
    expect(list.activeCanvasId).not.toBe(canvasId);
    await second.runtime.canvasList.dispatch('activateCanvas', { canvasId });
    await vi.waitFor(() => expect(second.runtime.canvas(canvasId)).toBeDefined());
    expect(second.runtime.canvas(canvasId)?.getState().cards).toEqual(layout);
    expect(second.runtime.canvas(canvasId)?.getState().camera).toEqual(MOVED_CAMERA);
    await vi.waitFor(() => expect(noteText(second.runtime, tabId)).toEqual({ text: '你好' }));
  });

  test('打开时显示：默认是上次的画布；选了第一张画布就从它开始，没有画布时照旧（需求 0052）', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const homeId = activeCanvasOf(first.runtime);
    await first.runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    const secondId = activeCanvasOf(first.runtime);
    await writeEverything(first.page);
    await first.runtime.dispose();

    const byDefault = await openPage(shared);
    expect(activeCanvasOf(byDefault.runtime)).toBe(secondId);
    await byDefault.runtime.dispose();
    const fromFirst = await openPage(shared, { startupCanvas: 'first-canvas' });
    expect(activeCanvasOf(fromFirst.runtime)).toBe(homeId);
    expect(fromFirst.runtime.canvas(homeId)).toBeDefined();

    await fromFirst.runtime.canvasList.dispatch('deleteCanvas', { canvasId: homeId });
    await fromFirst.runtime.canvasList.dispatch('deleteCanvas', { canvasId: secondId });
    await writeEverything(fromFirst.page);
    await fromFirst.runtime.dispose();
    const empty = await openPage(shared, { startupCanvas: 'first-canvas' });
    expect(empty.runtime.canvasList.getState().activeCanvasId).toBeNull();
  });

  test('删掉画布再撤销（需求 0196）：存储里先删掉，放回去以后卡、镜头、页签内容（含删之前刚打的字）都写回来，重开照旧', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const canvasId = activeCanvasOf(first.runtime);
    const tabId = await addNote(first.runtime, '你好');
    await first.runtime.canvas(canvasId)?.dispatch('setCamera', { camera: MOVED_CAMERA });
    await first.runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    await writeEverything(first.page);
    const summary = first.runtime.canvasList.getState().canvases[0];
    const layout = first.runtime.canvas(canvasId)?.getState().cards;
    if (summary === undefined || layout === undefined) {
      throw new Error('第一张画布不在');
    }
    await first.runtime.canvasList.dispatch('activateCanvas', { canvasId });
    // 防抖还没触发的那次也要带回来
    await writeNote(first.runtime, tabId, '删之前刚打的字');
    await first.runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    await writeEverything(first.page);
    expect(storedCanvas(shared, canvasId)).toBeUndefined();
    expect(canvasView(shared.storage).tabStates).toEqual([]);

    await first.runtime.canvasList.dispatch('restoreCanvas', { canvas: summary, index: 0 });
    await writeEverything(first.page);
    expect(storedCanvas(shared, canvasId)).toMatchObject({ cards: layout, camera: MOVED_CAMERA });
    await vi.waitFor(() =>
      expect(noteText(first.runtime, tabId)).toEqual({ text: '删之前刚打的字' }),
    );
    await first.runtime.dispose();

    const second = await openPage(shared);
    expect(second.runtime.canvasList.getState()).toMatchObject({
      canvases: [summary, { name: '第二张' }],
      activeCanvasId: canvasId,
    });
    await vi.waitFor(() =>
      expect(noteText(second.runtime, tabId)).toEqual({ text: '删之前刚打的字' }),
    );
  });

  test('删掉的画布能撤销多久（需求 0196）：撤销期过了丢掉内存里那一份，就撤销不了了', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const canvasId = activeCanvasOf(first.runtime);
    await addNote(first.runtime, '你好');
    await first.runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    await first.runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    expect(first.runtime.persistence.canRestoreDeletedCanvas(canvasId)).toBe(true);
    first.runtime.persistence.releaseDeletedCanvas(canvasId);
    expect(first.runtime.persistence.canRestoreDeletedCanvas(canvasId)).toBe(false);

    await first.runtime.dispose();
  });

  test('页签上的跳转规则、组固定住的卡也存下来、读回来（需求 0003、0150）', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const canvasId = activeCanvasOf(first.runtime);
    const tabId = await addNote(first.runtime, '带规则的页签');
    const canvas = first.runtime.canvas(canvasId);
    const [card] = canvas?.getState().cards ?? [];
    if (canvas === undefined || card === undefined) {
      throw new Error('画布上没有卡');
    }
    // 规则由 0003 的命令写进页签，「选择已有」的目标就用这张卡自己；组固定住的卡由一次打开记下
    const jump = {
      'openatelier.test/text': { target: 'bound', group: 'group_companion' },
      'openatelier.test/web': { target: 'existing', cardId: card.id },
    } as const;
    await canvas.dispatch('setJumpRules', { rules: { [tabId]: jump } });
    const opened = await canvas.dispatch('openFromTab', {
      view: TEST_VIEW,
      sourceTabId: tabId,
      kind: 'openatelier.test/text',
      factory: { target: 'new' },
      tab: { kind: 'content', component: 'openatelier.test/note', params: {} },
      size: { w: 8, h: 8 },
      showingTabIds: [],
    });
    await writeEverything(first.page);
    await first.runtime.dispose();

    const second = await openPage(shared);
    await vi.waitFor(() => expect(second.runtime.canvas(canvasId)).toBeDefined());
    const restoredState = second.runtime.canvas(canvasId)?.getState();
    const restored = restoredState?.cards
      .flatMap((each) => each.tabs)
      .find((each) => each.id === tabId);
    expect(restored?.kind === 'content' && restored.jump).toEqual(jump);
    expect(restoredState?.groupCards).toEqual({ group_companion: opened.cardId });
  });

  test('页签的别名存下来、读回来（需求 0151）', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const canvasId = activeCanvasOf(first.runtime);
    const tabId = await addNote(first.runtime, '要改名的页签');
    await first.runtime.canvas(canvasId)?.dispatch('renameTab', { tabId, alias: '周报' });
    await writeEverything(first.page);
    await first.runtime.dispose();

    const second = await openPage(shared);
    await vi.waitFor(() => expect(second.runtime.canvas(canvasId)).toBeDefined());
    const restored = second.runtime.canvas(canvasId)?.getState().cards[0]?.tabs[0];
    expect(restored?.kind === 'content' && restored.alias).toBe('周报');
  });

  test('页签内容改完约 300 毫秒才写；页面转成隐藏时马上写掉', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    const tabId = await addNote(runtime, '第一版');
    await writeEverything(page);
    await writeNote(runtime, tabId, '第二版');
    await settle();
    const storedText = () =>
      canvasView(shared.storage).tabStates.find((entry) => entry.key === tabId)?.value;
    expect(storedText()).toMatchObject({ state: { text: '第一版' } });
    page.lifecycle.hide();
    await settle();
    expect(storedText()).toMatchObject({ state: { text: '第二版' } });
  });

  test('即将关闭（Mac 客户端关窗前）：等没写的改动都写进去才结束', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    const tabId = await addNote(runtime, '关之前写的');
    await page.lifecycle.beforeClose();
    const stored = canvasView(shared.storage).tabStates.find((entry) => entry.key === tabId)?.value;
    expect(stored).toMatchObject({ state: { text: '关之前写的' } });
  });

  test('关页签：布局和删掉页签内容在同一个事务里写，写完才销毁模型', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    const tabId = await addNote(runtime, '要关的');
    await writeEverything(page);
    const content = runtime.componentHost.content(tabId);
    if (content?.status !== 'ready') {
      throw new Error('页签没建好');
    }
    const dispose = vi.spyOn(content.model, 'dispose');
    const write = vi.spyOn(storageOf(page), 'write');
    const canvasId = activeCanvasOf(runtime);
    await runtime.canvas(canvasId)?.dispatch('closeTab', { tabId });
    await settle();
    expect(dispose).not.toHaveBeenCalled();
    page.scheduler.runFrame();
    await settle();
    expect(write).toHaveBeenCalledOnce();
    const batch = write.mock.calls[0]?.[0];
    expect(batch?.delete).toEqual([{ partition: 'canvas', collection: 'tabStates', key: tabId }]);
    expect(batch?.put.map((record) => record.collection)).toEqual(['canvases']);
    expect(batch?.put[0]?.value).toMatchObject({ cards: [] });
    expect(dispose).toHaveBeenCalled();
    expect(canvasView(shared.storage).tabStates).toEqual([]);
  });

  test('删画布：画布列表、画布记录和它所有的页签内容在同一个事务里删掉', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    const tabId = await addNote(runtime, '画布上的字');
    await writeEverything(page);
    const canvasId = activeCanvasOf(runtime);
    const write = vi.spyOn(storageOf(page), 'write');
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    await settle();
    expect(write).toHaveBeenCalledOnce();
    const batch = write.mock.calls[0]?.[0];
    expect(batch).toMatchObject({
      put: [
        {
          partition: 'canvas',
          collection: 'list',
          key: 'main',
          value: { canvasOrder: [], activeCanvasId: null },
        },
      ],
      delete: [{ partition: 'canvas', collection: 'canvases', key: canvasId }],
      deleteGroups: [{ partition: 'canvas', collection: 'tabStates', group: canvasId }],
    });
    const stored = canvasView(shared.storage);
    expect(stored.canvases).toEqual([]);
    expect(stored.tabStates.map((entry) => entry.key)).not.toContain(tabId);
  });

  test('启动清扫：没有对应页签的内容在空闲时进隔离表再删', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    await settle();
    await first.runtime.dispose();
    const orphan = {
      tabId: 'tab_orphan',
      canvasId: 'canvas_x',
      component: NOTE,
      version: 1,
      state: { text: '' },
    };
    seedCanvas(shared.storage, { tabStates: [{ key: 'tab_orphan', value: orphan }] });
    const second = await openPage(shared);
    second.page.scheduler.runIdle();
    await settle();
    expect(canvasView(shared.storage).tabStates).toEqual([]);
    expect(shared.storage.quarantine()).toEqual([
      expect.objectContaining({
        partition: 'canvas',
        collection: 'tabStates',
        key: 'tab_orphan',
        raw: orphan,
      }),
    ]);
  });
});

// 存储里唯一那条页签内容的原始记录
function storedTabState(shared: Shared): Record<string, unknown> {
  const value: unknown = canvasView(shared.storage).tabStates[0]?.value;
  if (typeof value !== 'object' || value === null) {
    throw new Error('存储里没有页签内容');
  }
  return { ...value };
}

function storageOf(page: MemoryPage) {
  const opening = page.platform.storage;
  if (opening.status !== 'ready') {
    throw new Error('内存存储没打开');
  }
  return opening.storage;
}

describe('坏内容和打不开的内容', () => {
  test('内容认不出来：原数据进隔离表，页签回到初始状态并标上提示', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const tabId = await addNote(first.runtime, '好的');
    await writeEverything(first.page);
    await first.runtime.dispose();
    const broken = { ...storedTabState(shared), state: { text: 42 } };
    seedCanvas(shared.storage, { tabStates: [{ key: tabId, value: broken }] });

    const second = await openPage(shared);
    await vi.waitFor(() => expect(noteText(second.runtime, tabId)).toEqual({ text: '' }));
    expect(second.runtime.persistence.tabNotice(tabId)).toBe('reset');
    await settle();
    expect(shared.storage.quarantine()).toEqual([
      expect.objectContaining({
        partition: 'canvas',
        collection: 'tabStates',
        key: tabId,
        raw: broken,
      }),
    ]);
  });

  test('组件没登记时页签显示打不开、内容不动；装回来以后内容还在', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const tabId = await addNote(first.runtime, '插件卸掉前写的');
    await writeEverything(first.page);
    await first.unregister();
    await settle();
    expect(first.runtime.componentHost.content(tabId)?.status).toBe('missing-component');
    await writeEverything(first.page);
    expect(canvasView(shared.storage).tabStates[0]?.value).toMatchObject({
      state: { text: '插件卸掉前写的' },
    });
    await first.register();
    await vi.waitFor(() =>
      expect(noteText(first.runtime, tabId)).toEqual({ text: '插件卸掉前写的' }),
    );
  });

  test('内容的版本比组件声明的新：显示打不开，数据不变', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const tabId = await addNote(first.runtime, '新版本写的');
    await writeEverything(first.page);
    await first.runtime.dispose();
    const newer = { ...storedTabState(shared), version: NEWER_VERSION };
    seedCanvas(shared.storage, { tabStates: [{ key: tabId, value: newer }] });
    const second = await openPage(shared);
    await vi.waitFor(() =>
      expect(second.runtime.componentHost.content(tabId)?.status).toBe('newer-content'),
    );
    await writeEverything(second.page);
    expect(canvasView(shared.storage).tabStates[0]?.value).toEqual(newer);
  });

  test('snapshot 出错：这次不写，页签标上提示；下次成功就去掉提示', async () => {
    const shared = createShared();
    let shouldFail = false;
    const { runtime, page } = await openPage(shared, { shouldSnapshotFail: () => shouldFail });
    const tabId = await addNote(runtime, '能存的');
    await writeEverything(page);
    shouldFail = true;
    await writeNote(runtime, tabId, '存不了的');
    await writeEverything(page);
    expect(runtime.persistence.tabNotice(tabId)).toBe('snapshot-failed');
    expect(canvasView(shared.storage).tabStates[0]?.value).toMatchObject({
      state: { text: '能存的' },
    });
    shouldFail = false;
    await writeNote(runtime, tabId, '又能存了');
    await writeEverything(page);
    expect(runtime.persistence.tabNotice(tabId)).toBeUndefined();
  });
});

describe('写失败', () => {
  test('连续失败提示「改动没能保存」并暂存；刷新后先把暂存的补回去', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const tabId = await addNote(first.runtime, '写进去了');
    await writeEverything(first.page);
    shared.storage.failWrites('connection-lost', Number.MAX_SAFE_INTEGER);
    await writeNote(first.runtime, tabId, '没写进去');
    await writeEverything(first.page);
    expect(first.runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: 'failed' });
    const stash = storageOf(first.page).readStash();
    expect(stash?.batch.put[0]?.value).toMatchObject({ state: { text: '没写进去' } });

    // 「刷新」：同一个页面会话（暂存还在）重新启动；存储又能写了
    shared.storage.failWrites('failed', 0);
    await first.runtime.dispose();
    const reloaded = await openPage(shared, { platform: first.page.platform });
    await vi.waitFor(() => expect(noteText(reloaded.runtime, tabId)).toEqual({ text: '没写进去' }));
    expect(storageOf(first.page).readStash()).toBeUndefined();
  });

  test('存储空间满了单独提示', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    shared.storage.failWrites('quota', 1);
    await addNote(runtime, '太大了');
    await writeEverything(page);
    expect(runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: 'quota' });
  });
});

describe('多个页面：只有一个能编辑', () => {
  test('第二个页面只读：内容命令被拒，读的命令照常；第一个改了第二个看得到', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const tabId = await addNote(editor.runtime, '第一版');
    await writeEverything(editor.page);
    const viewer = await openPage(shared);
    expect(viewer.runtime.storage.getStatus()).toEqual({
      mode: 'read-only',
      reason: 'other-tab',
    });
    await vi.waitFor(() => expect(noteText(viewer.runtime, tabId)).toEqual({ text: '第一版' }));
    const viewed = viewer.runtime.componentHost.content(tabId);
    if (viewed?.status !== 'ready') {
      throw new Error('只读页面的页签没建好');
    }
    await expect(viewed.model.dispatch('write', { text: '改不了' })).rejects.toBeInstanceOf(
      ReadOnlyError,
    );
    await expect(viewed.model.dispatch('peek', {})).resolves.toBe('第一版');

    await writeNote(editor.runtime, tabId, '第二版');
    await writeEverything(editor.page);
    await vi.waitFor(() => expect(noteText(viewer.runtime, tabId)).toEqual({ text: '第二版' }));
  });

  test('存储整个重读时，页签旧的模型由组件宿主撤掉、销毁，换成按存储新建的一份（需求 0273）', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const tabId = await addNote(editor.runtime, '第一版');
    await writeEverything(editor.page);
    const viewer = await openPage(shared);
    await vi.waitFor(() => expect(noteText(viewer.runtime, tabId)).toEqual({ text: '第一版' }));
    const before = viewer.runtime.componentHost.content(tabId);
    if (before?.status !== 'ready') {
      throw new Error('只读页面的页签没建好');
    }

    await writeNote(editor.runtime, tabId, '第二版');
    await writeEverything(editor.page);
    await vi.waitFor(() => expect(noteText(viewer.runtime, tabId)).toEqual({ text: '第二版' }));
    const after = viewer.runtime.componentHost.content(tabId);
    expect(after?.status === 'ready' && after.model).not.toBe(before.model);
    await expect(before.model.dispatch('peek', {})).rejects.toThrow('已经销毁');
  });

  test('只读页面看得到别的页面改的画布名字和图标：画布列表跟着换', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const canvasId = activeCanvasOf(editor.runtime);
    const viewer = await openPage(shared);
    await editor.runtime.canvasList.dispatch('renameCanvas', { canvasId, name: '改过名的' });
    await editor.runtime.canvasList.dispatch('setCanvasIcon', { canvasId, icon: 'bug' });
    await writeEverything(editor.page);
    await vi.waitFor(() =>
      expect(viewer.runtime.canvasList.getState().canvases).toEqual([
        { id: canvasId, name: '改过名的', icon: 'bug' },
      ]),
    );
    await editor.runtime.dispose();
  });

  test('只读时改布局的命令被拒，报只读和命令名；切页签、滚动、切画布、放大照常，什么都不写（需求 0122）', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const canvasId = activeCanvasOf(editor.runtime);
    const { first, second } = await addNoteWithBlankTab(editor.runtime);
    const other = await editor.runtime.createBlankCard({ canvasId });
    await writeEverything(editor.page);
    const stored = shared.storage.read();
    const viewer = await openPage(shared);
    await vi.waitFor(() => expect(viewer.runtime.canvas(canvasId)).toBeDefined());
    const canvas = viewer.runtime.canvas(canvasId);
    const card = canvas?.getState().cards.find((each) => each.tabs.some((tab) => tab.id === first));
    if (canvas === undefined || card === undefined) {
      throw new Error('只读页面上没有卡');
    }
    await expect(
      canvas.dispatch('moveCard', { cardId: card.id, rect: { x: 1000, y: 0, w: 400, h: 400 } }),
    ).rejects.toThrow(new ReadOnlyError('现在是只读的，命令 moveCard 不执行'));
    await expect(canvas.dispatch('closeCard', { cardId: card.id })).rejects.toBeInstanceOf(
      ReadOnlyError,
    );
    await expect(
      canvas.dispatch('renameTab', { tabId: first, alias: '改不了' }),
    ).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(viewer.runtime.addBlankTab({ canvasId, cardId: card.id })).rejects.toBeInstanceOf(
      ReadOnlyError,
    );
    await expect(
      viewer.runtime.canvasList.dispatch('renameCanvas', { canvasId, name: '改不了' }),
    ).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(
      viewer.runtime.canvasList.dispatch('deleteCanvas', { canvasId }),
    ).rejects.toBeInstanceOf(ReadOnlyError);
    // 只动「怎么看」的命令标 read，只读时照常（需求 0004、0122）：切页签、滚动、放大、切画布
    await canvas.dispatch('activateTab', { tabId: first });
    expect(activeTabOf(canvas.getState(), card.id)).toBe(first);
    // focusTab 切过去时别的卡临时放大着，先还原放大
    await canvas.dispatch('maximizeCard', { cardId: other.cardId });
    await canvas.dispatch('focusTab', { tabId: second });
    expect(activeTabOf(canvas.getState(), card.id)).toBe(second);
    expect(canvas.getState().maximizedCardId).toBeNull();
    await canvas.dispatch('maximizeCard', { cardId: card.id });
    await canvas.dispatch('activateTab', { tabId: first });
    await expect(canvas.dispatch('setCamera', { camera: MOVED_CAMERA })).resolves.toBeUndefined();
    expect(canvas.getState()).toMatchObject({ camera: MOVED_CAMERA, maximizedCardId: card.id });
    await expect(
      viewer.runtime.canvasList.dispatch('activateCanvas', { canvasId }),
    ).resolves.toBeUndefined();
    await writeEverything(viewer.page);
    expect(shared.storage.read()).toEqual(stored);
    await editor.runtime.dispose();
  });

  test('只读时切了画布和页签再接管：画布列表留在正看着的画布，页签按存储重读，接管后再切就写进存储（需求 0122）', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const canvasId = activeCanvasOf(editor.runtime);
    const { first, second } = await addNoteWithBlankTab(editor.runtime);
    // 编辑的页面停在新建的第二张画布上：存储里的当前画布不是有卡的那张
    const other = await editor.runtime.canvasList.dispatch('createCanvas', {
      name: '第二张',
      icon: 'code',
    });
    await writeEverything(editor.page);
    const viewer = await openPage(shared);
    expect(activeCanvasOf(viewer.runtime)).toBe(other.canvasId);
    await viewer.runtime.canvasList.dispatch('activateCanvas', { canvasId });
    await vi.waitFor(() => expect(viewer.runtime.canvas(canvasId)).toBeDefined());
    await viewer.runtime.canvas(canvasId)?.dispatch('activateTab', { tabId: first });

    await viewer.runtime.storage.takeOver();
    await settle();
    expect(viewer.runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(activeCanvasOf(viewer.runtime)).toBe(canvasId);
    await vi.waitFor(() => expect(viewer.runtime.canvas(canvasId)).toBeDefined());
    const canvas = viewer.runtime.canvas(canvasId);
    const [card] = canvas?.getState().cards ?? [];
    if (canvas === undefined || card === undefined) {
      throw new Error('接管后画布上没有卡');
    }
    expect(card.activeTabId).toBe(second);

    await canvas.dispatch('activateTab', { tabId: first });
    await writeEverything(viewer.page);
    expect(storedCanvas(shared, canvasId)).toMatchObject({ cards: [{ activeTabId: first }] });
    await editor.runtime.dispose();
  });

  test('只读页面接管：原来那个转成只读，它排着的写入一条都写不进去', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const tabId = await addNote(editor.runtime, '接管前');
    await writeEverything(editor.page);
    const viewer = await openPage(shared);
    await writeNote(editor.runtime, tabId, '接管时还没写的');
    await viewer.runtime.storage.takeOver();
    await settle();
    expect(viewer.runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: null });
    expect(editor.runtime.storage.getStatus()).toEqual({
      mode: 'read-only',
      reason: 'other-tab',
    });
    await writeEverything(editor.page);
    expect(canvasView(shared.storage).tabStates[0]?.value).toMatchObject({
      state: { text: '接管前' },
    });
  });

  test('编辑的那个关掉：只读的自动拿到编辑权，先重新读一遍存储', async () => {
    const shared = createShared();
    const editor = await openPage(shared);
    const viewer = await openPage(shared);
    const tabId = await addNote(editor.runtime, '走之前写的');
    await editor.page.lifecycle.beforeClose();
    await editor.runtime.dispose();
    await vi.waitFor(() =>
      expect(viewer.runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: null }),
    );
    await vi.waitFor(() => expect(noteText(viewer.runtime, tabId)).toEqual({ text: '走之前写的' }));
  });

  test('拿到编辑权以后、画布按存储重读完之前还是只读（一审 S1）：那一段的改动不会进了写入队列又被重建丢掉', async () => {
    const shared = createShared();
    const first = await openPage(shared);
    const second = await openPage(shared);
    expect(second.runtime.persistence.isReadOnly()).toBe(true);
    const whenEditing: boolean[] = [];
    second.runtime.storage.subscribe(() => {
      if (second.runtime.storage.getStatus().mode === 'editing') {
        whenEditing.push(second.runtime.persistence.isReadOnly());
      }
    });
    await first.runtime.dispose();
    await vi.waitFor(() => expect(second.runtime.persistence.isReadOnly()).toBe(false));
    expect(whenEditing[0]).toBe(true);
  });

  test('从往返缓存恢复：先转成只读，锁空着就重新拿到编辑权', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    const statuses: string[] = [];
    runtime.storage.subscribe(() => statuses.push(runtime.storage.getStatus().mode));
    page.lifecycle.restoreFromCache();
    await settle();
    expect(statuses[0]).toBe('read-only');
    expect(runtime.storage.getStatus()).toEqual({ mode: 'editing', problem: null });
  });

  test('别的页面换了新版本、删库重建：这边转成只读并提示刷新，什么都不写', async () => {
    const shared = createShared();
    const { runtime, page } = await openPage(shared);
    shared.storage.close('version-change');
    expect(runtime.storage.getStatus()).toEqual({
      mode: 'read-only',
      reason: 'upgraded-elsewhere',
    });
    const before = shared.storage.read();
    await expect(
      runtime.createBlankCard({ canvasId: activeCanvasOf(runtime) }),
    ).rejects.toBeInstanceOf(ReadOnlyError);
    await writeEverything(page);
    expect(shared.storage.read()).toEqual(before);
  });
});

describe('打开存储的几种结果', () => {
  test('版本对不上要删库，被别的页面挡住：只读，提示关掉其他页面，先在内存里显示一张「主页」', async () => {
    const shared = createShared();
    const page = createMemoryPage(shared);
    const { runtime } = await openPage(shared, {
      platform: { ...page.platform, storage: { status: 'blocked' } },
    });
    expect(runtime.storage.getStatus()).toEqual({
      mode: 'read-only',
      reason: 'upgrade-blocked',
    });
    expect(runtime.canvasList.getState().canvases.map((canvas) => canvas.name)).toEqual(['主页']);
  });
});
