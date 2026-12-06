import {
  createClientRoot,
  createMemoryPage,
  HostsService,
  startWorkbench,
} from '@openatelier/client-core';
import {
  clientIdSchema,
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type Context,
} from '@openatelier/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createStorageFaults } from './storage/test-storage.ts';
import { installTestHook } from './test-hook.ts';

const TALLY = 'openatelier.test/tally';

const tallyModel = defineModel({
  type: TALLY,
  params: z.object({}),
  commands: {
    add: {
      input: z.object({ amount: z.number() }),
      output: z.void(),
      describe: '累加',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: { total: 0 },
      commands: {
        add: ({ amount }, { getState, setState }) => setState({ total: getState().total + amount }),
      },
    };
  },
});

async function setUp() {
  const root = createClientRoot();
  const runtime = await startWorkbench({
    root,
    firstCanvas: { name: '画布 1', icon: 'square' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    appVersion: '0.0.0-test',
  });
  const tab = { title: () => '累加器', icon: () => 'calculator', isDirty: () => false };
  runtime.components.register(
    defineComponent({ model: tallyModel, views: { web: { platform: 'web' } }, tab }),
  );
  runtime.cardTypes.register(
    defineCardType({
      id: TALLY,
      title: '累加器',
      icon: 'calculator',
      color: 'blue',
      defaultSize: { w: 5, h: 5 },
      component: TALLY,
    }),
  );
  // 传输永远连不上：这里只看测试钩子把登记交给了 ctx.hosts
  const hosts = new HostsService(root, {
    platform: {
      connect: () => ({ send: () => undefined, close: () => undefined }),
      afterDelay: () => () => undefined,
      now: () => 0,
    },
    identity: { clientId: clientIdSchema.parse('test-page'), kind: 'page', version: '0.0.0-test' },
  });
  installTestHook(runtime, {
    logs: (type) => (type === 'error' ? ['某个错误'] : ['某个警告']),
    faults: createStorageFaults(),
    databaseName: 'openatelier-test-hook',
    hosts,
  });
  const hook = globalThis.openatelierTest;
  if (hook === undefined) {
    throw new Error('测试钩子没挂上');
  }
  return { runtime, hook };
}

afterEach(() => {
  globalThis.openatelierTest = undefined;
});

describe('测试钩子', () => {
  test('登记 host 走 ctx.hosts：登记了就列得出来，在连，标没标本机照登记的', async () => {
    const { hook } = await setUp();
    hook.hosts.add({ address: 'ws://127.0.0.1:1/ws', credential: 'c', isLocal: true });
    expect(hook.hosts.list()).toMatchObject([
      { address: 'ws://127.0.0.1:1/ws', state: 'connecting', isLocal: true },
    ]);
  });

  test('读图标栏和当前画布的状态，按名字调它们的命令', async () => {
    const { hook } = await setUp();
    expect(hook.canvasList().canvases).toHaveLength(1);
    await hook.dispatchCanvasList('createCanvas', { name: '画布 2', icon: 'code' });
    expect(hook.canvasList().canvases.map((canvas) => canvas.name)).toEqual(['画布 1', '画布 2']);
    await vi.waitFor(() => expect(hook.canvas()).toBeDefined());
    await hook.dispatchCanvas('scrollTo', { col: 3 });
    expect(hook.canvas()?.scrollCol).toBe(3);
  });

  test('用卡片类型新建卡片，读页签的内容、调页签模型的命令', async () => {
    const { hook } = await setUp();
    const { tabId } = await hook.createCard(TALLY, { col: 0, row: 0 });
    await vi.waitFor(() => expect(hook.tab(tabId)?.status).toBe('ready'));
    await hook.dispatchTab(tabId, 'add', { amount: 3 });
    expect(hook.tab(tabId)?.state).toEqual({ total: 3 });
    expect(hook.tab('tab_missing')).toBeUndefined();
    expect(hook.errors()).toEqual(['某个错误']);
    expect(hook.warnings()).toEqual(['某个警告']);
    expect(hook.storage.status()).toEqual({ mode: 'editing', problem: null });
  });

  test('页签没有能用的模型时报错；指定的画布不存在时用当前画布', async () => {
    const { hook } = await setUp();
    await expect(hook.dispatchTab('tab_missing', 'add', { amount: 1 })).rejects.toThrow(
      '没有能用的模型',
    );
    await expect(
      hook.dispatchCanvas('scrollTo', { col: 1 }, 'canvas_missing'),
    ).resolves.toBeUndefined();
    expect(hook.canvas('canvas_missing')?.scrollCol).toBe(1);
  });
});
