import {
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type CanvasId,
  type CardId,
  type Context,
  type TabId,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { canvasIdSchema } from '../ids.ts';
import type { ModelInstance } from '../models/model-instance.ts';
import { startWorkbench, type WorkbenchRuntime } from './workbench-runtime.ts';

interface Spies {
  readonly activate: () => void;
  readonly deactivate: () => void;
  readonly dispose: () => void;
}

function noteComponent(spies: Spies, shouldFail: () => boolean = () => false) {
  const model = defineModel({
    type: 'openatelier.test/note',
    params: z.object({}),
    commands: {
      write: {
        input: z.object({ text: z.string() }),
        output: z.void(),
        describe: '写字',
        visibility: 'internal',
        risk: 'safe',
      },
    },
    create(_ctx: Context, _params: Record<string, never>) {
      if (shouldFail()) {
        throw new Error('create 坏了');
      }
      return {
        state: { text: '' },
        commands: { write: ({ text }, { setState }) => setState({ text }) },
        ...spies,
      };
    },
  });
  return defineComponent({
    model,
    views: { web: { platform: 'web' } },
    tab: { title: () => '便签', icon: () => 'sticky-note', isDirty: () => false },
  });
}

const noteCard = defineCardType({
  id: 'openatelier.test/note',
  title: '便签',
  icon: 'sticky-note',
  defaultSize: { w: 6, h: 6 },
  component: 'openatelier.test/note',
});

/** 换状态时界面量到的比例；这些用例不关心它换算出什么位置。 */
const MEASURED_BOX = { left: 0.25, top: 0.25, width: 0.25, height: 0.25 };
/** {@link MEASURED_BOX} 在屏幕上盖住的格子。 */
const MEASURED_CELLS = { col: 8, row: 4, w: 8, h: 4 };

function createSpies() {
  return {
    activate: vi.fn<() => void>(),
    deactivate: vi.fn<() => void>(),
    dispose: vi.fn<() => void>(),
  };
}

async function setUp(options: { shouldFail?: () => boolean; isRegistered?: boolean } = {}) {
  const root = new RootContext();
  const runtime = await startWorkbench({
    root,
    firstCanvas: { name: '画布 1', icon: 'layout-dashboard' },
  });
  const spies = createSpies();
  const component = noteComponent(spies, options.shouldFail);
  const register = () =>
    new Promise<() => Promise<void>>((resolve) => {
      const fiber = root.plugin({
        name: 'openatelier.test',
        inject: ['components', 'cardTypes'],
        apply(ctx: Context) {
          ctx.components.register(component);
          ctx.cardTypes.register(noteCard);
          resolve(() => fiber.dispose());
        },
      });
    });
  const unregister = options.isRegistered === false ? undefined : await register();
  const canvasId = runtime.canvasList.getState().activeCanvasId;
  if (canvasId === null) {
    throw new Error('启动后应该有一张画布');
  }
  return { root, runtime, spies, canvasId, register, unregister };
}

function canvasOf(runtime: WorkbenchRuntime, canvasId: CanvasId) {
  const canvas = runtime.canvas(canvasId);
  if (canvas === undefined) {
    throw new Error('画布还没打开');
  }
  return canvas;
}

async function readyModel(runtime: WorkbenchRuntime, tabId: TabId): Promise<ModelInstance> {
  return vi.waitFor(() => {
    const content = runtime.tabContent(tabId);
    if (content?.status !== 'ready') {
      throw new Error(`页签 ${tabId} 还没建好：${content?.status ?? '没有'}`);
    }
    return content.model;
  });
}

async function createNote(context: Awaited<ReturnType<typeof setUp>>, col = 0) {
  const created = await context.runtime.createCardFromType({
    canvasId: context.canvasId,
    cardTypeId: noteCard.id,
    at: { col, row: 0 },
    viewCol: 0,
  });
  return { ...created, model: await readyModel(context.runtime, created.tabId) };
}

describe('工作台运行时', () => {
  test('启动后有一张空画布，它就是当前画布，已经打开', async () => {
    const { runtime, canvasId } = await setUp();
    expect(runtime.canvasList.getState().canvases).toEqual([
      { id: canvasId, name: '画布 1', icon: 'layout-dashboard' },
    ]);
    expect(canvasOf(runtime, canvasId).getState().cards).toEqual([]);
  });

  test('用卡片类型新建卡片：页签的模型挂在画布模型下面建好', async () => {
    const context = await setUp();
    const { tabId, model } = await createNote(context);
    const content = context.runtime.tabContent(tabId);
    expect(content?.status).toBe('ready');
    expect(model.type).toBe('openatelier.test/note');
    expect(model.context.fiber.parent.fiber.name).toBe(context.canvasId);
  });

  test('卡片类型没登记、它指向的组件没登记时，新建卡片报错', async () => {
    const context = await setUp();
    await expect(
      context.runtime.createCardFromType({
        canvasId: context.canvasId,
        cardTypeId: 'openatelier.test/none',
        viewCol: 0,
      }),
    ).rejects.toThrow('卡片类型 openatelier.test/none 没登记');
    context.runtime.cardTypes.register(
      defineCardType({
        ...noteCard,
        id: 'openatelier.test/orphan',
        component: 'openatelier.test/orphan',
      }),
    );
    await expect(
      context.runtime.createCardFromType({
        canvasId: context.canvasId,
        cardTypeId: 'openatelier.test/orphan',
        viewCol: 0,
      }),
    ).rejects.toThrow('指向的组件 openatelier.test/orphan 没登记');
  });

  test('技术验证：页签换卡、拖出成新卡后，模型还是同一个实例，状态都在', async () => {
    const context = await setUp();
    const first = await createNote(context, 0);
    const second = await createNote(context, 20);
    await first.model.dispatch('write', { text: '要留住的字' });
    const canvas = canvasOf(context.runtime, context.canvasId);
    await canvas.dispatch('moveTab', {
      tabId: first.tabId,
      to: { kind: 'card', cardId: second.cardId },
      viewCol: 0,
    });
    expect(await readyModel(context.runtime, first.tabId)).toBe(first.model);
    await canvas.dispatch('moveTab', {
      tabId: first.tabId,
      to: { kind: 'new-card', rect: { col: 40, row: 0, w: 6, h: 6 } },
      viewCol: 0,
    });
    expect(await readyModel(context.runtime, first.tabId)).toBe(first.model);
    expect(first.model.getState()).toEqual({ text: '要留住的字' });
    expect(context.spies.dispose).not.toHaveBeenCalled();
  });

  test('关掉页签后它的模型销毁；关掉卡片时卡里所有页签的模型都销毁', async () => {
    const context = await setUp();
    const { cardId, tabId } = await createNote(context);
    const canvas = canvasOf(context.runtime, context.canvasId);
    const { tabId: secondTabId } = await context.runtime.addTabFromType({
      canvasId: context.canvasId,
      cardId,
      cardTypeId: noteCard.id,
    });
    await readyModel(context.runtime, secondTabId);
    await canvas.dispatch('closeTab', { tabId, viewCol: 0 });
    await vi.waitFor(() => expect(context.spies.dispose).toHaveBeenCalledTimes(1));
    expect(context.runtime.tabContent(tabId)).toBeUndefined();
    await canvas.dispatch('closeCard', { cardId, viewCol: 0 });
    await vi.waitFor(() => expect(context.spies.dispose).toHaveBeenCalledTimes(2));
  });

  test('只有露在屏幕上的卡的当前页签是活动的；固定和悬浮的卡总是活动的；放大时只有放大的那张', async () => {
    const context = await setUp();
    const left = await createNote(context, 0);
    const right = await createNote(context, 20);
    const floater = await createNote(context, 40);
    const { runtime, canvasId } = context;
    const canvas = canvasOf(runtime, canvasId);
    expect(runtime.isTabActive(left.tabId)).toBe(false);
    runtime.setVisibleCards(canvasId, [left.cardId]);
    expect(runtime.isTabActive(left.tabId)).toBe(true);
    expect(runtime.isTabActive(right.tabId)).toBe(false);
    expect(runtime.isTabActive(floater.tabId)).toBe(false);
    await canvas.dispatch('setCardStatus', {
      cardId: right.cardId,
      status: 'pinned',
      box: MEASURED_BOX,
      screenRect: MEASURED_CELLS,
      viewCol: 0,
    });
    expect(runtime.isTabActive(right.tabId)).toBe(true);
    await canvas.dispatch('setCardStatus', {
      cardId: floater.cardId,
      status: 'floating',
      box: MEASURED_BOX,
      screenRect: MEASURED_CELLS,
      viewCol: 0,
    });
    expect(runtime.isTabActive(floater.tabId)).toBe(true);
    await canvas.dispatch('maximizeCard', { cardId: left.cardId });
    expect(runtime.isTabActive(right.tabId)).toBe(false);
    expect(runtime.isTabActive(floater.tabId)).toBe(false);
    expect(runtime.isTabActive(left.tabId)).toBe(true);
  });

  test('卡里不是当前的页签暂停；切回来恢复', async () => {
    const context = await setUp();
    const { cardId, tabId } = await createNote(context);
    context.runtime.setVisibleCards(context.canvasId, [cardId]);
    const { tabId: secondTabId } = await context.runtime.addTabFromType({
      canvasId: context.canvasId,
      cardId,
      cardTypeId: noteCard.id,
    });
    await readyModel(context.runtime, secondTabId);
    expect(context.runtime.isTabActive(tabId)).toBe(false);
    expect(context.runtime.isTabActive(secondTabId)).toBe(true);
    await canvasOf(context.runtime, context.canvasId).dispatch('activateTab', { tabId });
    expect(context.runtime.isTabActive(tabId)).toBe(true);
    expect(context.runtime.isTabActive(secondTabId)).toBe(false);
  });

  test('没打开过的画布不建模型；切过去才打开；切走的画布上的页签都暂停', async () => {
    const context = await setUp();
    const { cardId, tabId } = await createNote(context);
    const { runtime, canvasId } = context;
    runtime.setVisibleCards(canvasId, [cardId]);
    const { canvasId: secondCanvasId } = await runtime.canvasList.dispatch('createCanvas', {
      name: '画布 2',
      icon: 'code',
    });
    expect(runtime.isTabActive(tabId)).toBe(false);
    await vi.waitFor(() => expect(runtime.canvas(secondCanvasId)).toBeDefined());
    await runtime.canvasList.dispatch('activateCanvas', { canvasId });
    expect(runtime.isTabActive(tabId)).toBe(true);
  });

  test('删掉画布时，它上面所有页签的模型都销毁', async () => {
    const context = await setUp();
    await createNote(context);
    const { runtime, canvasId } = context;
    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'code' });
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    await vi.waitFor(() => expect(context.spies.dispose).toHaveBeenCalledTimes(1));
    expect(runtime.canvas(canvasId)).toBeUndefined();
  });

  test('删掉最后一张画布：它的模型都销毁，之后不打开任何画布；再新建一张就打开它', async () => {
    const context = await setUp();
    await createNote(context);
    const { runtime, canvasId } = context;
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId });
    await vi.waitFor(() => expect(context.spies.dispose).toHaveBeenCalledTimes(1));
    expect(runtime.canvasList.getState()).toEqual({ canvases: [], activeCanvasId: null });
    expect(runtime.canvas(canvasId)).toBeUndefined();
    const { canvasId: newCanvasId } = await runtime.canvasList.dispatch('createCanvas', {
      name: '画布 1',
      icon: 'code',
    });
    await vi.waitFor(() => expect(runtime.canvas(newCanvasId)).toBeDefined());
  });

  test('模型建失败：页签显示出错、记日志；重试成功后能用', async () => {
    let shouldFail = true;
    const context = await setUp({ shouldFail: () => shouldFail });
    const { tabId } = await context.runtime.createCardFromType({
      canvasId: context.canvasId,
      cardTypeId: noteCard.id,
      viewCol: 0,
    });
    await vi.waitFor(() => expect(context.runtime.tabContent(tabId)?.status).toBe('failed'));
    const errors = context.root.logger.buffer.filter((message) => message.type === 'error');
    expect(errors.map((message) => String(message.args[0]))).toContain(
      `页签 ${tabId} 的内容建不起来`,
    );
    shouldFail = false;
    context.runtime.retryTab(tabId);
    await readyModel(context.runtime, tabId);
  });

  test('组件被撤掉后页签显示「打不开」；重新登记后恢复', async () => {
    const context = await setUp();
    const { tabId } = await createNote(context);
    await context.unregister?.();
    await vi.waitFor(() =>
      expect(context.runtime.tabContent(tabId)?.status).toBe('missing-component'),
    );
    await vi.waitFor(() => expect(context.spies.dispose).toHaveBeenCalledTimes(1));
    await context.register();
    await readyModel(context.runtime, tabId);
  });

  test('关掉工作台时所有模型都销毁', async () => {
    const context = await setUp();
    await createNote(context);
    await context.runtime.dispose();
    expect(context.spies.dispose).toHaveBeenCalledTimes(1);
  });

  test('报告可见卡片时，没打开的画布直接忽略', async () => {
    const context = await setUp();
    const missingCardIds: CardId[] = [];
    const unopenedCanvasId = canvasIdSchema.parse('canvas_unopened');
    expect(() => context.runtime.setVisibleCards(unopenedCanvasId, missingCardIds)).not.toThrow();
  });
});
