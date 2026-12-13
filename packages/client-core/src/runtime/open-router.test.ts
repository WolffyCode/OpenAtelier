import { PluginTable } from '../plugins/plugin-table.ts';
import {
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type CanvasId,
  type Context,
  type FocusResult,
  type JsonValue,
  type OpenLocation,
  type OpenResult,
  type TabId,
  cardIdSchema,
  tabIdSchema,
  type ModelInstance,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import {
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  type MemoryPage,
} from '../storage/memory-platform.ts';
import type { FocusEvent, OpenEvent } from './open-router.ts';
import { startWorkbench, type WorkbenchRuntime } from './workbench-runtime.ts';
import { TEST_APP } from '../plugins/testing.ts';
import { TEST_VIEW } from '../routing/testing.ts';
import { CARD_GAP, cardPixelSize, cellSizeOf } from '../layout/world.ts';
import type { CardState } from '../models/canvas-state.ts';

const TEXT = 'openatelier.test/text';
const WEB = 'openatelier.test/web';
const AGENT = 'openatelier.test/agent';
// 设置里往下一层开的跳转：画布上的卡也声明了，但在画布上不算数
const DETAIL = 'openatelier.test/detail';
const VIEW = { web: { platform: 'web' } } as const;
const ICON = () => 'link';
const CLEAN = () => false;
// 命令的输出就是 ctx.open 交回的结果，原样当作它读
const openResult = z.custom<OpenResult>();
const openLocations = z.custom<OpenLocation[]>();
const focusResult = z.custom<FocusResult>();

/** 打开请求刚回来的那一刻要做的检查（在命令里、命令还没返回时做）：测「回来时对方已经建好」用。 */
let checkRightAfterOpen: ((result: OpenResult) => void) | undefined;

/** 链接：命令 open 经 ctx.open 打开一种场景的一个东西，把结果原样交回来。 */
const linksModel = defineModel({
  type: 'openatelier.test/links',
  params: z.object({}),
  commands: {
    open: {
      input: z.object({
        kind: z.string(),
        target: z.json(),
        placement: z.enum(['rule', 'new-card']).optional(),
      }),
      output: z.unknown(),
      describe: '打开一个东西',
      visibility: 'internal',
      risk: 'safe',
    },
    // 标成 read 的命令在只读的页面上照常执行：用它验打开请求自己那道只读闸门
    openAsRead: {
      input: z.object({ kind: z.string(), target: z.json() }),
      output: z.unknown(),
      describe: '打开一个东西，但自称只读',
      visibility: 'internal',
      risk: 'read',
    },
    locate: {
      input: z.object({ kind: z.string(), target: z.json() }),
      output: z.unknown(),
      describe: '找画布上已经显示着这个东西的页签',
      visibility: 'internal',
      risk: 'read',
    },
    // 也标成 read：只读的页面上照样执行到 ctx.open.focus，验它自己那道只读闸门
    focus: {
      input: z.object({ cardId: cardIdSchema, tabId: tabIdSchema }),
      output: z.unknown(),
      describe: '切到一个页签',
      visibility: 'internal',
      risk: 'read',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: {},
      commands: {
        open: async (input) => {
          const result = await ctx.open.request(input);
          checkRightAfterOpen?.(result);
          return result;
        },
        openAsRead: (input) => ctx.open.request(input),
        locate: ({ kind, target }) => ctx.open.locate(kind, target),
        focus: ({ cardId, tabId }) => ctx.open.focus(cardId, tabId),
      },
    };
  },
});

const links = defineComponent({
  model: linksModel,
  views: VIEW,
  tab: { title: () => '链接', icon: ICON, isDirty: CLEAN },
  opens: {
    [TEXT]: { target: 'bound', group: 'companion' },
    [WEB]: { target: 'bound', group: 'companion' },
    [AGENT]: { target: 'new' },
    [DETAIL]: { target: 'next' },
  },
});

const VIEWER_SIZE = { w: 14, h: 16 };

function viewerComponent(reveals: unknown[]) {
  const model = defineModel({
    type: 'openatelier.test/viewer',
    params: z.object({ title: z.string() }),
    commands: {
      reveal: {
        input: z.object({ target: z.unknown(), hints: z.unknown() }),
        output: z.void(),
        describe: '打开到它时调',
        visibility: 'internal',
        risk: 'read',
      },
    },
    identity: (state: { title: string }) => ({ title: state.title }),
    create(_ctx: Context, params: { title: string }) {
      return {
        state: { title: params.title },
        commands: { reveal: (input) => void reveals.push(input) },
      };
    },
  });
  return defineComponent({
    defaultSize: VIEWER_SIZE,
    model,
    views: VIEW,
    tab: { title: (state) => state.title, icon: ICON, isDirty: CLEAN },
    accepts: [TEXT, WEB],
  });
}

const viewerCard = defineCardType({
  id: 'openatelier.test/viewer',
  title: '查看',
  icon: 'file',
  color: 'blue',
  defaultSize: { w: 6, h: 5 },
  component: 'openatelier.test/viewer',
});

async function setUp(given?: MemoryPage, cardTypes = [viewerCard]) {
  const root = new RootContext();
  const errors: string[] = [];
  root.logger.exporter({
    export: (message) => {
      if (message.type === 'error') {
        errors.push(String(message.args[0]));
      }
    },
  });
  const page = given ?? createMemoryPage();
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform: page.platform,
    app: TEST_APP,
  });
  const reveals: unknown[] = [];
  await new Promise<void>((resolve) => {
    root.plugin({
      name: 'openatelier.test',
      inject: ['components', 'cardTypes'],
      apply(ctx: Context) {
        ctx.components.register(links);
        ctx.components.register(viewerComponent(reveals));
        cardTypes.forEach((cardType) => ctx.cardTypes.register(cardType));
        resolve();
      },
    });
  });
  const events: OpenEvent[] = [];
  runtime.subscribeOpens((event) => events.push(event));
  const focuses: FocusEvent[] = [];
  runtime.subscribeFocus((event) => focuses.push(event));
  return { root, runtime, reveals, events, focuses, errors, page };
}

function fail(message: string): never {
  throw new Error(message);
}

function activeCanvasIdOf(runtime: WorkbenchRuntime): CanvasId {
  return runtime.canvasList.getState().activeCanvasId ?? fail('没有当前画布');
}

function requireCanvas(runtime: WorkbenchRuntime, canvasId: CanvasId) {
  return runtime.canvas(canvasId) ?? fail('画布还没打开');
}

async function readyModel(runtime: WorkbenchRuntime, tabId: TabId): Promise<ModelInstance> {
  await vi.waitFor(() => expect(runtime.componentHost.content(tabId)?.status).toBe('ready'));
  const content = runtime.componentHost.content(tabId);
  return content?.status === 'ready' ? content.model : fail(`页签 ${tabId} 没建好`);
}

async function placeLinks(runtime: WorkbenchRuntime, canvasId: CanvasId) {
  const created = await requireCanvas(runtime, canvasId).dispatch('createCard', {
    view: TEST_VIEW,
    tab: { kind: 'content', component: links.id, params: {} },
    size: { w: 6, h: 6 },
    at: { x: 0, y: 0 },
  });
  const model = await readyModel(runtime, created.tabId);
  const send = async (kind: string, target: JsonValue) =>
    openResult.parse(await model.dispatch('open', { kind, target }));
  const open = (kind: string, title: string) => send(kind, { title });
  const openInNewCard = async (kind: string, title: string) =>
    openResult.parse(
      await model.dispatch('open', { kind, target: { title }, placement: 'new-card' }),
    );
  const locate = async (kind: string, title: string) =>
    openLocations.parse(await model.dispatch('locate', { kind, target: { title } }));
  const focus = async (location: OpenLocation) =>
    focusResult.parse(await model.dispatch('focus', location));
  return { ...created, open, send, openInNewCard, locate, focus };
}

describe('打开服务 ctx.open', () => {
  test('没有卡片类型指向的组件，新开的卡用组件自己说的大小（需求 0053）', async () => {
    const { runtime } = await setUp(undefined, []);
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    const result = await source.open(TEXT, 'a.md');
    const cards = requireCanvas(runtime, canvasId).getState().cards;
    const opened = cards.find((card) => result.status !== 'rejected' && card.id === result.cardId);
    expect(opened).toMatchObject({ rect: cardPixelSize(VIEWER_SIZE, runtime.cellSize()) });
  });

  test('来源由框架认出：第一次新开一张卡固定住，新页签的参数就是规范化后的 target，再交代 reveal', async () => {
    const { runtime, reveals, events } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    const result = await source.open(TEXT, 'a.md');
    expect(result.status).toBe('opened');
    if (result.status === 'rejected') {
      throw new Error('应该打开了');
    }
    const state = requireCanvas(runtime, canvasId).getState();
    const opened = state.cards.find((card) => card.id === result.cardId);
    expect(opened?.tabs).toMatchObject([
      { component: 'openatelier.test/viewer', params: { title: 'a.md' } },
    ]);
    expect(opened?.rect).toMatchObject(cardPixelSize({ w: 6, h: 5 }, runtime.cellSize()));
    // 出厂组 id 带着发起的页签（需求 0150）
    expect(state.groupCards).toEqual({ [`${source.tabId}#companion`]: result.cardId });
    await vi.waitFor(() => expect(reveals).toEqual([{ target: { title: 'a.md' }, hints: null }]));
    expect(events).toMatchObject([
      { canvasId, sourceTabId: source.tabId, kind: TEXT, status: 'opened', isNewCard: true },
    ]);
  });

  test('回 opened、focused 时接收页签的模型已经建好：调用方拿到结果就能放手交给它的东西', async () => {
    const { runtime } = await setUp();
    const source = await placeLinks(runtime, activeCanvasIdOf(runtime));
    const statuses: (string | undefined)[] = [];
    checkRightAfterOpen = (result) => {
      statuses.push(
        result.status === 'rejected'
          ? result.reason
          : runtime.componentHost.content(result.tabId)?.status,
      );
    };
    try {
      await source.open(TEXT, 'a.md');
      await source.openInNewCard(TEXT, 'b.md');
      await source.open(TEXT, 'a.md');
    } finally {
      checkRightAfterOpen = undefined;
    }
    expect(statuses).toEqual(['ready', 'ready', 'ready']);
  });

  test('同一个东西已经开着：按模型的 identity 认出来，切过去', async () => {
    const { runtime } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    const first = await source.open(TEXT, 'a.md');
    await source.open(WEB, 'b.html');
    const again = await source.open(WEB, 'a.md');
    expect(again).toEqual({ ...first, status: 'focused' });
  });

  test('placement 是 new-card：已经开着、也固定了目标卡，照样新开一张卡，再交代 reveal（需求 0026）', async () => {
    const { runtime, reveals, events } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    const first = await source.open(TEXT, 'a.md');
    const forced = await source.openInNewCard(TEXT, 'a.md');
    if (first.status === 'rejected' || forced.status === 'rejected') {
      throw new Error('应该都打开了');
    }
    expect(forced.status).toBe('opened');
    expect(forced.cardId).not.toBe(first.cardId);
    const state = requireCanvas(runtime, canvasId).getState();
    expect(state.groupCards).toEqual({ [`${source.tabId}#companion`]: first.cardId });
    await vi.waitFor(() => expect(reveals).toHaveLength(2));
    expect(events.at(-1)).toMatchObject({ status: 'opened', isNewCard: true });
    expect(await source.openInNewCard('openatelier.test/other', 'x')).toEqual({
      status: 'rejected',
      reason: 'undeclared-kind',
    });
  });

  test('只读的页面：打开请求被拒，不新开卡，规则和固定目标都不动（需求 0004）', async () => {
    const shared = { storage: createMemoryStorageHub(), locks: createMemoryLockHub() };
    const page = createMemoryPage(shared);
    const { runtime, events } = await setUp(page);
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    // 先把布局写进存储：转成只读时整张画布会按存储重建
    page.scheduler.runFrame();
    await vi.waitFor(() =>
      expect(JSON.stringify(shared.storage.read().records)).toContain(source.cardId),
    );
    // 另一个页面把编辑权抢走：这个页面转成只读，按存储重读完（需求 0281：重读在转成只读之后、异步的）再看模型
    const reloaded = new Promise<void>((resolve) => runtime.persistence.onReload(() => resolve()));
    createMemoryPage(shared);
    await shared.locks.lock().acquire('steal');
    await reloaded;
    expect(runtime.persistence.isReadOnly()).toBe(true);
    const model = await readyModel(runtime, source.tabId);
    const before = requireCanvas(runtime, canvasId).getState();
    events.length = 0;

    // 卡片自己那条 safe 的命令先被模型的只读闸门挡下
    await expect(model.dispatch('open', { kind: TEXT, target: { title: 'a.md' } })).rejects.toThrow(
      '现在是只读的',
    );
    // 标成 read 的命令执行得了，再由打开请求自己拒掉
    const result = openResult.parse(
      await model.dispatch('openAsRead', { kind: TEXT, target: { title: 'a.md' } }),
    );
    expect(result).toEqual({ status: 'rejected', reason: 'read-only' });
    expect(requireCanvas(runtime, canvasId).getState().cards).toEqual(before.cards);
    expect(events).toMatchObject([
      { canvasId, sourceTabId: source.tabId, kind: TEXT, status: 'rejected', reason: 'read-only' },
    ]);
    // 找已经开着的照常；切过去被拒，画布不动（需求 0034）
    const located = await model.dispatch('locate', { kind: TEXT, target: { title: 'a.md' } });
    expect(located).toEqual([]);
    const focused = await model.dispatch('focus', { cardId: source.cardId, tabId: source.tabId });
    expect(focused).toEqual({ status: 'rejected', reason: 'read-only' });
    expect(requireCanvas(runtime, canvasId).getState().cards).toEqual(before.cards);
  });

  test('没声明过的场景、声明的是设置里往下一层开的（next）：拒掉并记错误；没有组件能接的：拒掉；都通知界面', async () => {
    const { runtime, events, errors } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    expect(await source.open('openatelier.test/other', 'x')).toEqual({
      status: 'rejected',
      reason: 'undeclared-kind',
    });
    expect(errors.some((message) => message.includes('打开请求被拒了'))).toBe(true);
    expect(await source.open(DETAIL, 'x')).toEqual({ status: 'rejected', reason: 'wrong-place' });
    expect(await source.open(AGENT, 'x')).toEqual({ status: 'rejected', reason: 'no-acceptor' });
    expect(events.map((event) => event.status === 'rejected' && event.reason)).toEqual([
      'undeclared-kind',
      'wrong-place',
      'no-acceptor',
    ]);
    expect(requireCanvas(runtime, canvasId).getState().cards).toHaveLength(1);
  });

  test('target 不合接收组件的参数 schema、不在页签模型里调：Promise 失败', async () => {
    const { root, runtime } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    await expect(source.send(TEXT, { name: 1 })).rejects.toThrow('expected string');
    const outside = await new Promise<Context>((resolve) => {
      root.plugin({
        name: 'openatelier.outside',
        inject: ['open'],
        apply: (ctx: Context) => resolve(ctx),
      });
    });
    await expect(outside.open.request({ kind: TEXT, target: { title: 'a' } })).rejects.toThrow(
      '认不出打开请求是哪个页签发起的',
    );
  });

  test('新开的卡从来源卡右边起、顶边对齐，隔一个缝；接连开的排成一行；大小按界面报告的画布区换算（需求 0190）', async () => {
    const { runtime, events } = await setUp();
    const firstCanvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, firstCanvasId);
    const area = { width: 1200, height: 800 };
    runtime.setViewport(firstCanvasId, { camera: { x: 4000, y: 300, zoom: 1 }, area });
    const cardOf = (cardId: string | undefined): CardState | undefined =>
      requireCanvas(runtime, firstCanvasId)
        .getState()
        .cards.find((each) => each.id === cardId);
    const sourceRect = cardOf(source.cardId)?.rect;
    const first = await source.openInNewCard(TEXT, 'one.md');
    const second = await source.openInNewCard(TEXT, 'two.md');
    const firstRect = cardOf(first.status === 'rejected' ? undefined : first.cardId)?.rect;
    const secondRect = cardOf(second.status === 'rejected' ? undefined : second.cardId)?.rect;
    if (sourceRect === undefined || firstRect === undefined || secondRect === undefined) {
      throw new Error('该新开两张卡');
    }
    expect(firstRect.x).toBe(sourceRect.x + sourceRect.w + CARD_GAP);
    expect(firstRect.y).toBe(sourceRect.y);
    expect(firstRect.w).toBe(cardPixelSize(viewerCard.defaultSize, cellSizeOf(area)).w);
    expect(secondRect.x).toBe(firstRect.x + firstRect.w + CARD_GAP);
    expect(secondRect.y).toBe(sourceRect.y);

    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'house' });
    expect(activeCanvasIdOf(runtime)).not.toBe(firstCanvasId);
    await source.open(WEB, 'bg.html');
    expect(events.at(-1)).toMatchObject({ canvasId: firstCanvasId, status: 'opened' });
  });
  test('locate：发起页签那张画布上显示着这个东西的页签，按接收组件的 identity 认，没有时是空数组（需求 0034）', async () => {
    const { runtime, events } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, canvasId);
    const first = await source.open(TEXT, 'a.md');
    const second = await source.open(WEB, 'b.html');
    if (first.status === 'rejected' || second.status === 'rejected') {
      throw new Error('应该都打开了');
    }
    const shownA = [{ cardId: first.cardId, tabId: first.tabId }];
    expect(await source.locate(TEXT, 'a.md')).toEqual(shownA);
    // 同一个组件也接 WEB：按 identity 认，跟哪种场景打开的无关
    expect(await source.locate(WEB, 'a.md')).toEqual(shownA);
    expect(await source.locate(TEXT, 'b.html')).toEqual([
      { cardId: second.cardId, tabId: second.tabId },
    ]);
    expect(await source.locate(TEXT, 'none.md')).toEqual([]);
    // 没有组件接、没在 opens 里声明的场景：只是找不到，不拒、不通知界面
    events.length = 0;
    expect(await source.locate(AGENT, 'a.md')).toEqual([]);
    expect(await source.locate('openatelier.test/other', 'a.md')).toEqual([]);
    expect(events).toEqual([]);

    // 另一张画布上开着的不算
    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'house' });
    const otherSource = await placeLinks(runtime, activeCanvasIdOf(runtime));
    expect(await otherSource.locate(TEXT, 'a.md')).toEqual([]);
  });

  test('focus：切到那个页签，别的卡临时放大着先还原，再通知界面；放大的就是它时不还原（需求 0034）', async () => {
    const { runtime, focuses } = await setUp();
    const canvasId = activeCanvasIdOf(runtime);
    const canvas = requireCanvas(runtime, canvasId);
    const source = await placeLinks(runtime, canvasId);
    const first = await source.open(TEXT, 'a.md');
    const second = await source.open(WEB, 'b.html');
    if (first.status === 'rejected' || second.status === 'rejected') {
      throw new Error('应该都打开了');
    }
    expect(second.cardId).toBe(first.cardId);
    await canvas.dispatch('maximizeCard', { cardId: source.cardId });

    const target = { cardId: first.cardId, tabId: first.tabId };
    expect(await source.focus(target)).toEqual({ status: 'focused', ...target });
    const state = canvas.getState();
    expect(state.maximizedCardId).toBeNull();
    expect(state.cards.find((card) => card.id === first.cardId)?.activeTabId).toBe(first.tabId);
    expect(focuses).toEqual([{ canvasId, ...target }]);

    await canvas.dispatch('maximizeCard', { cardId: first.cardId });
    await source.focus({ cardId: second.cardId, tabId: second.tabId });
    expect(canvas.getState().maximizedCardId).toBe(first.cardId);
  });

  test('focus：发起页签那张画布上没有这张卡、卡里没有这个页签：拒掉，画布不动，不通知界面（需求 0034）', async () => {
    const { runtime, focuses } = await setUp();
    const firstCanvasId = activeCanvasIdOf(runtime);
    const source = await placeLinks(runtime, firstCanvasId);
    const opened = await source.open(TEXT, 'a.md');
    if (opened.status === 'rejected') {
      throw new Error('应该打开了');
    }
    const before = requireCanvas(runtime, firstCanvasId).getState();
    const notFound = { status: 'rejected', reason: 'not-found' };
    expect(await source.focus({ cardId: opened.cardId, tabId: source.tabId })).toEqual(notFound);
    expect(await source.focus({ cardId: source.cardId, tabId: opened.tabId })).toEqual(notFound);

    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'house' });
    const otherSource = await placeLinks(runtime, activeCanvasIdOf(runtime));
    expect(await otherSource.focus({ cardId: opened.cardId, tabId: opened.tabId })).toEqual(
      notFound,
    );
    expect(requireCanvas(runtime, firstCanvasId).getState()).toEqual(before);
    expect(focuses).toEqual([]);
  });
});
