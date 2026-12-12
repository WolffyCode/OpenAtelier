import { PluginTable } from '../plugins/plugin-table.ts';
import {
  defineModel,
  defineOverlay,
  z,
  type Context,
  type OverlayDefinition,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import {
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
  type MemoryPage,
} from '../storage/memory-platform.ts';
import { startWorkbench } from '../runtime/workbench-runtime.ts';
import { TEST_APP } from '../plugins/app-info.ts';

const VIEW = { web: { platform: 'web' } } as const;

/** 问一个问题的弹层：命令 answer 交回结果，giveUp 取消；记下模型有没有销毁。 */
function askOverlayOf(disposed: string[]) {
  const model = defineModel({
    type: 'openatelier.test/ask',
    params: z.object({ question: z.string() }),
    commands: {
      answer: {
        input: z.object({ answer: z.unknown() }),
        output: z.void(),
        describe: '交回回答',
        visibility: 'internal',
        risk: 'safe',
      },
      giveUp: {
        input: z.object({}),
        output: z.void(),
        describe: '不回答了',
        visibility: 'internal',
        risk: 'safe',
      },
    },
    create(ctx: Context, params: { question: string }) {
      return {
        state: { question: params.question },
        commands: {
          answer: ({ answer }) => ctx.overlays.resolve(answer),
          giveUp: () => ctx.overlays.cancel(),
        },
        dispose: () => disposed.push(params.question),
      };
    },
  });
  return defineOverlay({
    model,
    result: z.object({ answer: z.string() }),
    views: VIEW,
    title: (state) => state.question,
  });
}

/** 像插件那样登记弹层；返回插件的上下文（拿它调 open、resolve）和卸掉插件的函数。 */
function installOverlay(
  root: Context,
  overlay: OverlayDefinition,
): Promise<{ ctx: Context; unload: () => Promise<void> }> {
  return new Promise((resolve) => {
    const fiber = root.plugin({
      name: 'openatelier.test',
      inject: ['overlays'],
      apply(ctx: Context) {
        ctx.overlays.register(overlay);
        resolve({ ctx, unload: () => fiber.dispose() });
      },
    });
  });
}

async function setUp(page: MemoryPage = createMemoryPage()) {
  const root = new RootContext();
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: page.platform,
    app: TEST_APP,
  });
  const disposed: string[] = [];
  const overlay = askOverlayOf(disposed);
  const plugin = await installOverlay(root, overlay);
  const notified = vi.fn<() => void>();
  runtime.overlays.subscribe(notified);
  return { root, runtime, overlay, disposed, notified, ...plugin };
}

type Setup = Awaited<ReturnType<typeof setUp>>;

async function openedModel(setup: Setup) {
  await vi.waitFor(() => expect(setup.runtime.overlays.current()).toBeDefined());
  const session = setup.runtime.overlays.current();
  if (session === undefined) {
    throw new Error('弹层没开');
  }
  return session.model;
}

describe('插件弹层：打开和交回结果', () => {
  test('open 建出模型、交给界面；模型 resolve 时按 result 校验后兑现，关掉后模型销毁', async () => {
    const setup = await setUp();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    const model = await openedModel(setup);
    expect(setup.runtime.overlays.current()?.overlay).toBe(setup.overlay);
    expect(model.getState()).toEqual({ question: '吃了吗' });
    expect(setup.notified).toHaveBeenCalled();

    await model.dispatch('answer', { answer: { answer: '吃了', extra: 1 } });
    await expect(pending).resolves.toEqual({ answer: '吃了' });
    expect(setup.runtime.overlays.current()).toBeUndefined();
    await vi.waitFor(() => expect(setup.disposed).toEqual(['吃了吗']));
  });

  test('模型 cancel 时兑现成 null', async () => {
    const setup = await setUp();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    const model = await openedModel(setup);
    await model.dispatch('giveUp', {});
    await expect(pending).resolves.toBeNull();
    expect(setup.runtime.overlays.current()).toBeUndefined();
  });

  test('外壳关掉（Esc、点遮罩）时兑现成 null', async () => {
    const setup = await setUp();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    await openedModel(setup);
    setup.runtime.overlays.dismiss();
    await expect(pending).resolves.toBeNull();
    expect(setup.runtime.overlays.current()).toBeUndefined();
    await vi.waitFor(() => expect(setup.disposed).toEqual(['吃了吗']));
  });

  test('结果不合 result schema：resolve 抛错，弹层不关', async () => {
    const setup = await setUp();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    const model = await openedModel(setup);
    await expect(model.dispatch('answer', { answer: { answer: 42 } })).rejects.toThrow(
      'expected string',
    );
    expect(setup.runtime.overlays.current()?.model).toBe(model);

    await model.dispatch('answer', { answer: { answer: '吃了' } });
    await expect(pending).resolves.toEqual({ answer: '吃了' });
  });

  test('不在弹层的模型里调 resolve、cancel 都抛错，开着的弹层不受影响', async () => {
    const setup = await setUp();
    expect(() => setup.ctx.overlays.resolve({ answer: '没开' })).toThrow('弹层的模型里');
    void setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    const model = await openedModel(setup);
    expect(() => setup.ctx.overlays.resolve({ answer: '冒名' })).toThrow('弹层的模型里');
    expect(() => setup.ctx.overlays.cancel()).toThrow('弹层的模型里');
    expect(() => setup.root.overlays.cancel()).toThrow('弹层的模型里');
    expect(setup.runtime.overlays.current()?.model).toBe(model);
  });

  test('只读的页面也能开弹层、调它的命令：弹层不写画布', async () => {
    const shared = { storage: createMemoryStorageHub(), locks: createMemoryLockHub() };
    const setup = await setUp(createMemoryPage(shared));
    createMemoryPage(shared);
    await shared.locks.lock().acquire('steal');
    await vi.waitFor(() => expect(setup.runtime.persistence.isReadOnly()).toBe(true));

    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    const model = await openedModel(setup);
    await model.dispatch('answer', { answer: { answer: '吃了' } });
    await expect(pending).resolves.toEqual({ answer: '吃了' });
  });
});

describe('插件弹层：同一时间只有一个', () => {
  test('已经开着一个时再 open 失败，开着的那个不受影响', async () => {
    const setup = await setUp();
    const first = setup.ctx.overlays.open(setup.overlay, { question: '第一个' });
    const model = await openedModel(setup);
    await expect(setup.ctx.overlays.open(setup.overlay, { question: '第二个' })).rejects.toThrow(
      '已经有弹层',
    );
    expect(setup.runtime.overlays.current()?.model).toBe(model);
    await model.dispatch('answer', { answer: { answer: '第一个的回答' } });
    await expect(first).resolves.toEqual({ answer: '第一个的回答' });
  });

  test('同一刻连开两个：第二个马上失败，不等第一个建好', async () => {
    const setup = await setUp();
    const first = setup.ctx.overlays.open(setup.overlay, { question: '第一个' });
    const second = setup.ctx.overlays.open(setup.overlay, { question: '第二个' });
    await expect(second).rejects.toThrow('已经有弹层');
    const model = await openedModel(setup);
    expect(model.getState()).toEqual({ question: '第一个' });
    await model.dispatch('giveUp', {});
    await expect(first).resolves.toBeNull();
  });

  test('关掉以后能再开', async () => {
    const setup = await setUp();
    const first = setup.ctx.overlays.open(setup.overlay, { question: '第一个' });
    await (await openedModel(setup)).dispatch('giveUp', {});
    await first;
    const second = setup.ctx.overlays.open(setup.overlay, { question: '第二个' });
    const model = await openedModel(setup);
    expect(model.getState()).toEqual({ question: '第二个' });
    await model.dispatch('giveUp', {});
    await expect(second).resolves.toBeNull();
  });
});

describe('插件弹层：打不开的情况', () => {
  test('没登记的弹层打不开', async () => {
    const setup = await setUp();
    const stranger = askOverlayOf([]);
    await expect(setup.ctx.overlays.open(stranger, { question: '谁' })).rejects.toThrow('没登记');
    expect(setup.runtime.overlays.current()).toBeUndefined();
  });

  test('参数不合模型的 params：打不开，之后照常能开', async () => {
    const setup = await setUp();
    await expect(setup.ctx.overlays.open(setup.overlay, { question: 42 })).rejects.toThrow(
      '建不起来',
    );
    expect(setup.runtime.overlays.current()).toBeUndefined();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    await (await openedModel(setup)).dispatch('giveUp', {});
    await expect(pending).resolves.toBeNull();
  });
});

describe('插件弹层的登记', () => {
  test('同一个 id 登记两次报错', async () => {
    const setup = await setUp();
    expect(() => setup.ctx.overlays.register(askOverlayOf([]))).toThrow('已经登记过了');
  });

  test('插件卸掉时登记撤掉，开着的弹层关掉、兑现成 null', async () => {
    const setup = await setUp();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    await openedModel(setup);
    await setup.unload();
    await expect(pending).resolves.toBeNull();
    expect(setup.runtime.overlays.current()).toBeUndefined();
    await vi.waitFor(() => expect(setup.disposed).toEqual(['吃了吗']));
    await expect(setup.root.overlays.open(setup.overlay, { question: '再来' })).rejects.toThrow(
      '没登记',
    );
  });

  test('模型还在建的时候登记就撤了：兑现成 null，建好的模型随即销毁', async () => {
    const setup = await setUp();
    const pending = setup.ctx.overlays.open(setup.overlay, { question: '吃了吗' });
    await setup.unload();
    await expect(pending).resolves.toBeNull();
    await vi.waitFor(() => expect(setup.disposed).toEqual(['吃了吗']));
    expect(setup.runtime.overlays.current()).toBeUndefined();
  });
});
