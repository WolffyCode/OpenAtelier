import {
  hostContract,
  hostIdSchema,
  PROTOCOL_VERSION,
  stateContract,
  wireName,
  type ClientFrame,
  type HostId,
  type StateSnapshot,
} from '@openatelier/protocol';
import {
  defineCardType,
  defineComponent,
  defineModel,
  defineState,
  z,
  type Context,
} from '@openatelier/sdk';
import type { Fiber } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { HostsService } from '../hosts/hosts-service.ts';
import { createTestHosts, settle, TEST_ENDPOINT, TEST_HOST_ID } from '../hosts/testing.ts';
import { TEST_APP } from '../plugins/app-info.ts';
import { PluginRoster } from '../plugins/plugin-roster.ts';
import { testSourceOf } from '../plugins/testing.ts';
import { startWorkbench, type WorkbenchRuntime } from '../runtime/workbench-runtime.ts';
import { createMemoryPage } from '../storage/memory-platform.ts';
import {
  StateService,
  type CachedState,
  type StateCache,
  type StateCacheKey,
} from './state-service.ts';

const PLUGIN = 'alice.tree';
const COMPONENT = `${PLUGIN}/card`;
const CHANGES = 'state.changes';
const EPOCH = 'boot-1';
const CLIENT_ROLE = 'shell';
const TEST_VERSION = '0.0.0-test';
const FIRST_SEQ = 0;
// 一直冲突时：第一次发出，再重跑 3 次
const UPDATES_WHEN_ALWAYS_CONFLICTING = 4;
const GETS_WHEN_ALWAYS_CONFLICTING = 3;
const LOCAL_ENDPOINT = { ...TEST_ENDPOINT, address: 'ws://local.test/ws', isLocal: true };
const MOVED_ENDPOINT = { ...TEST_ENDPOINT, address: 'ws://local.test:2/ws', isLocal: true };
const OTHER_HOST = hostIdSchema.parse('host-b');
const PERMISSION_DENIED = expect.objectContaining({ code: 'PERMISSION_DENIED' });

type Peer = ReturnType<typeof createTestHosts>['peer'];

const recent = defineState({
  name: 'recent',
  version: 1,
  schema: z.array(z.string()).default([]),
});
const count = defineState({ name: 'count', version: 1, schema: z.number().int().default(0) });
const updateInput = stateContract.methods.update.input;

/** 一扇窗口：真加载器装着一个用状态的插件，它的状态服务连着一台按帧脚本的假 host。 */
interface Window {
  readonly root: Context;
  readonly hosts: HostsService;
  readonly peer: Peer;
  readonly runtime: WorkbenchRuntime;
  readonly state: StateService;
  readonly cache: MemoryCache;
  /** 状态服务记的警告。 */
  readonly warnings: string[];
  /** 插件前端半 `apply` 里拿到的 ctx。 */
  readonly ctx: Context;
  /** 页签里模型的 ctx，按打开的先后。 */
  readonly models: Context[];
  /** 撤掉登记的那台 host（本机 host 没了）。 */
  removeEndpoint(): Promise<void>;
}

/** 内存里的「上次留在本地的值」。 */
interface MemoryCache {
  readonly cache: StateCache;
  /** 像上次留下的一样直接摆一份进去，不算服务写的。 */
  seed(key: StateCacheKey, record: unknown): void;
  /** 服务写过的每一份，按先后。 */
  readonly writes: readonly CachedState[];
}

const roots: Context[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => root.fiber.dispose()));
});

function storageKeyOf({ hostId, pluginId, name }: StateCacheKey): string {
  return JSON.stringify([hostId, pluginId, name]);
}

function memoryCache(): MemoryCache {
  const records = new Map<string, unknown>();
  const writes: CachedState[] = [];
  let lastHostId: HostId | undefined;
  return {
    cache: {
      lastHostId: () => lastHostId,
      setLastHostId: (hostId) => {
        lastHostId = hostId;
      },
      read: (key) => records.get(storageKeyOf(key)),
      write: (key, record) => {
        records.set(storageKeyOf(key), record);
        writes.push(record);
      },
    },
    seed: (key, record) => {
      records.set(storageKeyOf(key), record);
    },
    writes,
  };
}

/**
 * 假 host 那头的一份状态（`recent`）：照真 host 的做法回 `get`、按 revision 比较后写、给每条 `changes` 订阅推增量。
 * 两扇窗口共用一个，就是同一个 host 上的同一份状态。
 */
function fakeStateHost() {
  const watchers = new Map<Peer, number>();
  let current: StateSnapshot = { value: [], revision: 0 };
  const push = (): void => {
    for (const [peer, prevSeq] of watchers) {
      peer.event(CHANGES, { data: current, epoch: EPOCH, prevSeq, seq: prevSeq + 1 });
      watchers.set(peer, prevSeq + 1);
    }
  };
  return {
    current: (): StateSnapshot => current,
    /** 别的地方改了它（比如后台半）：每条订阅都收到。 */
    set: (snapshot: StateSnapshot): void => {
      current = snapshot;
      push();
    },
    /** 给这个连接最新的 `changes` 订阅开场。 */
    open: (peer: Peer): void => {
      peer.open(CHANGES, { data: current, epoch: EPOCH, seq: FIRST_SEQ });
      watchers.set(peer, FIRST_SEQ);
    },
    answerGets: (peer: Peer): void => {
      while (peer.requests('state.get').length > 0) {
        peer.reply('state.get', { output: current });
      }
    },
    /** 回这个连接上最早一个还没回的 `update`：对得上就写、推增量；对不上（或者让它一律拒）回 CONFLICT。 */
    write: (peer: Peer, options: { readonly isRefusing?: boolean } = {}): void => {
      const request = peer.requests('state.update')[0];
      if (request === undefined) {
        throw new Error('没有还没回的 state.update');
      }
      const input = updateInput.parse(request.input);
      const isOutdated = options.isRefusing === true || input.expectedRevision !== current.revision;
      if (isOutdated) {
        peer.reply('state.update', { error: { code: 'CONFLICT', message: '别人刚改过' } });
        return;
      }
      current = { value: input.value, revision: current.revision + 1 };
      peer.reply('state.update', { output: { revision: current.revision } });
      push();
    },
  };
}

/** 握手：`welcome` 里报 `hostId`（假 host 自带的 `accept` 只会报固定的一台）。 */
function acceptAs(peer: Peer, hostId: HostId): void {
  peer.socket().open();
  peer.socket().push({
    t: 'welcome',
    protocol: PROTOCOL_VERSION,
    hostId,
    hostEpoch: EPOCH,
    hostVersion: TEST_VERSION,
    role: CLIENT_ROLE,
    services: {},
  });
  peer.open(wireName(hostContract, 'status'), {
    data: { services: {} },
    epoch: EPOCH,
    seq: FIRST_SEQ,
  });
}

/** 这个连接上订 `changes` 的次数。 */
function countChangeWatchers(socket: { readonly received: readonly ClientFrame[] }): number {
  return socket.received.filter((frame) => frame.t === 'sub' && frame.topic === CHANGES).length;
}

/** 这个连接到现在一共发过几次某个方法。 */
function sent(peer: Peer, method: string): number {
  return peer.socket().received.filter((frame) => frame.t === 'req' && frame.method === method)
    .length;
}

/** 成败都交出来：成了是 `undefined`，败了是那个错误。 */
async function outcomeOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** 这个插件的某份状态在某台 host 上的缓存位置。 */
function keyOf(hostId: HostId, name: string): StateCacheKey {
  return { hostId, pluginId: PLUGIN, name };
}

/**
 * 开一扇窗口：插件装好；连上（报 `hostId` 的那台，默认是 {@link TEST_HOST_ID}），`isConnecting` 给 false 就先不连。
 * 摆缓存用 `seed`，它在建状态服务之前调。
 */
async function openWindow(
  options: {
    readonly hostId?: HostId;
    readonly isConnecting?: boolean;
    readonly seed?: (cache: MemoryCache) => void;
  } = {},
): Promise<Window> {
  const testHosts = createTestHosts({ endpoint: LOCAL_ENDPOINT });
  roots.push(testHosts.root);
  const warnings: string[] = [];
  testHosts.root.logger.exporter({
    export: (message) => {
      if (message.type === 'warn') {
        warnings.push(String(message.args.at(-1)));
      }
    },
  });
  const roster = new PluginRoster();
  const runtime = await startWorkbench({
    root: testHosts.root,
    roster,
    platform: createMemoryPage().platform,
    firstCanvas: { name: '状态测试', icon: 'house' },
    unreadableCanvas: { name: '读不出来', icon: 'triangle-alert' },
    app: TEST_APP,
  });
  const cache = memoryCache();
  options.seed?.(cache);
  // 跟页面入口一样：身份表由入口建，交给工作台和状态服务共用
  const state = new StateService(testHosts.root, {
    hosts: testHosts.hosts,
    roster,
    cache: cache.cache,
  });
  const seen = Promise.withResolvers<Context>();
  const models: Context[] = [];
  const views = { web: { platform: 'web' } } as const;
  await runtime.installedPlugins.install([
    testSourceOf({
      id: PLUGIN,
      inject: ['state', 'components', 'cardTypes'],
      components: [COMPONENT],
      apply(ctx) {
        seen.resolve(ctx);
        ctx.components.register(
          defineComponent({
            model: defineModel({
              type: COMPONENT,
              params: z.object({}),
              commands: {},
              create(modelCtx: Context) {
                models.push(modelCtx);
                return { state: {}, commands: {} };
              },
            }),
            views,
            tab: { title: () => '目录树', icon: () => 'house', isDirty: () => false },
          }),
        );
        ctx.cardTypes.register(
          defineCardType({
            id: COMPONENT,
            title: '目录树',
            icon: 'house',
            color: 'teal',
            defaultSize: { w: 6, h: 6 },
            component: COMPONENT,
          }),
        );
      },
    }),
  ]);
  const ctx = await seen.promise;
  const isConnecting = options.isConnecting ?? true;
  if (isConnecting) {
    acceptAs(testHosts.peer, options.hostId ?? TEST_HOST_ID);
    await settle();
  }
  return {
    ...testHosts,
    runtime,
    state,
    cache,
    warnings,
    ctx,
    models,
    peer: testHosts.peer,
  };
}

/** 在这张画布上开一张这个组件的卡，等它的模型建好，交出模型的 ctx。 */
async function openModelCard(window: Window): Promise<Context> {
  const canvasId = window.runtime.canvasList.getState().activeCanvasId;
  if (canvasId === null) {
    throw new Error('没有画布');
  }
  const created = await window.runtime.createBlankCard({
    canvasId,
    at: { col: 0, row: 0 },
    viewCol: 0,
  });
  await window.runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId: COMPONENT });
  const model = window.models[0];
  if (model === undefined) {
    throw new Error('模型的 ctx 没交出来');
  }
  return model;
}

describe('连上之前', () => {
  test('给上次那台本机 host 留在缓存里的值；没留过、声明的版本变了，就是默认值', async () => {
    const window = await openWindow({
      isConnecting: false,
      seed: (cache) => {
        cache.cache.setLastHostId(TEST_HOST_ID);
        cache.seed(keyOf(TEST_HOST_ID, 'recent'), { version: 1, value: ['上次打开的'] });
        cache.seed(keyOf(TEST_HOST_ID, 'count'), { version: 2, value: 9 });
      },
    });
    expect(window.ctx.state.get(recent)).toEqual(['上次打开的']);
    expect(window.ctx.state.get(count)).toBe(0);
  });

  test('没记过上次的本机 host（第一次打开）：只能给默认值，不猜一台去读缓存', async () => {
    const window = await openWindow({
      isConnecting: false,
      seed: (cache) => {
        cache.seed(keyOf(TEST_HOST_ID, 'recent'), { version: 1, value: ['不知道是谁的'] });
      },
    });
    expect(window.ctx.state.get(recent)).toEqual([]);
  });

  test('update：UNAVAILABLE，不发请求', async () => {
    const window = await openWindow({ isConnecting: false });
    const outcome = await outcomeOf(
      window.ctx.state.update(recent, (folders) => [...folders, 'x']),
    );
    expect(outcome).toMatchObject({ code: 'UNAVAILABLE' });
    expect(sent(window.peer, 'state.update')).toBe(0);
  });
});

describe('认调用方', () => {
  test('认不出调用方的（核心代码）PERMISSION_DENIED；插件 apply 里、页签的模型里的调用认得出', async () => {
    const window = await openWindow();
    for (const call of [
      () => window.state.get(recent),
      () => window.root.state.get(recent),
      () => window.root.state.watch(recent, () => undefined),
    ]) {
      expect(call).toThrow(PERMISSION_DENIED);
    }
    const outcome = await outcomeOf(
      window.root.state.update(recent, (folders) => [...folders, 'x']),
    );
    expect(outcome).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(window.ctx.state.get(recent)).toEqual([]);
    const model = await openModelCard(window);
    expect(model.state.get(recent)).toEqual([]);
  });
});

describe('连上以后', () => {
  test('以 host 的为准、留一份在本地（不带 revision）；开场跟缓存一样不通知、不重写，不一样才替换、通知', async () => {
    const served = fakeStateHost();
    const window = await openWindow({
      isConnecting: false,
      seed: (cache) => {
        cache.cache.setLastHostId(TEST_HOST_ID);
        cache.seed(keyOf(TEST_HOST_ID, 'recent'), { version: 1, value: ['旧的'] });
      },
    });
    const listener = vi.fn<() => void>();
    window.ctx.state.watch(recent, listener);
    served.set({ value: ['旧的'], revision: 4 });
    acceptAs(window.peer, TEST_HOST_ID);
    await settle();
    served.open(window.peer);
    expect(listener).not.toHaveBeenCalled();
    expect(window.cache.writes).toEqual([]);

    served.set({ value: ['新的'], revision: 5 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(window.ctx.state.get(recent)).toEqual(['新的']);
    expect(window.cache.writes).toEqual([{ version: 1, value: ['新的'] }]);
  });

  test('host 的值不合本地的声明：记一条日志，get 给默认值', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    window.ctx.state.watch(recent, () => undefined);
    served.open(window.peer);
    served.set({ value: '不是列表', revision: 1 });
    expect(window.ctx.state.get(recent)).toEqual([]);
    expect(window.warnings).toHaveLength(1);
  });

  test('手里还没有 host 给的 revision 就先 get 一次；expectedRevision 只用 host 给的，缓存里带着的 revision 不算', async () => {
    const served = fakeStateHost();
    const window = await openWindow({
      seed: (cache) => {
        cache.cache.setLastHostId(TEST_HOST_ID);
        // 重启前留下的旧缓存：值旧了，还带着一个对得上的 revision
        cache.seed(keyOf(TEST_HOST_ID, 'recent'), {
          version: 1,
          value: ['旧缓存'],
          revision: 0,
        });
      },
    });
    expect(window.ctx.state.get(recent)).toEqual(['旧缓存']);
    const outcome = outcomeOf(window.ctx.state.update(recent, (folders) => [...folders, '新']));
    await settle();
    expect(sent(window.peer, 'state.get')).toBe(1);
    expect(sent(window.peer, 'state.update')).toBe(0);
    served.answerGets(window.peer);
    await settle();
    expect(sent(window.peer, 'state.update')).toBe(1);
    const request = window.peer.requests('state.update')[0];
    // updater 拿到的是 host 上现在的（空的），不是旧缓存；比的也是 host 给的 revision。线上不带 hostId：连接已经指明了是哪台
    expect(request?.input).toEqual({
      plugin: PLUGIN,
      name: 'recent',
      value: ['新'],
      expectedRevision: 0,
    });
    served.write(window.peer);
    expect(await outcome).toBeUndefined();
    expect(window.ctx.state.get(recent)).toEqual(['新']);
    expect(window.cache.writes.at(-1)).toEqual({ version: 1, value: ['新'] });
  });

  test('updater 交回的值不合声明：INVALID_INPUT，不发 update；updater 自己抛错原样交出去', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    window.ctx.state.watch(recent, () => undefined);
    served.open(window.peer);
    const failure = new Error('算不出来');
    const wrong = outcomeOf(
      // @ts-expect-error 故意交回不合声明的值
      window.ctx.state.update(recent, () => '不是列表'),
    );
    expect(await wrong).toMatchObject({ code: 'INVALID_INPUT' });
    const thrown = await outcomeOf(
      window.ctx.state.update(recent, () => {
        throw failure;
      }),
    );
    expect(thrown).toBe(failure);
    expect(sent(window.peer, 'state.update')).toBe(0);
  });

  test('冲突后取最新的重算：最多重跑 3 次（请求最多发 4 次），还冲突把 CONFLICT 抛给调用方', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    window.ctx.state.watch(recent, () => undefined);
    served.open(window.peer);
    const updater = vi.fn<(folders: string[]) => string[]>((folders) => [...folders, 'x']);
    const outcome = outcomeOf(window.ctx.state.update(recent, updater));
    await settle();
    for (let attempt = 0; attempt < UPDATES_WHEN_ALWAYS_CONFLICTING; attempt += 1) {
      served.answerGets(window.peer);
      await vi.waitFor(() => expect(window.peer.requests('state.update')).toHaveLength(1));
      served.write(window.peer, { isRefusing: true });
      await settle();
    }
    expect(await outcome).toMatchObject({ code: 'CONFLICT' });
    expect(updater).toHaveBeenCalledTimes(UPDATES_WHEN_ALWAYS_CONFLICTING);
    expect(sent(window.peer, 'state.update')).toBe(UPDATES_WHEN_ALWAYS_CONFLICTING);
    expect(sent(window.peer, 'state.get')).toBe(GETS_WHEN_ALWAYS_CONFLICTING);
  });

  test('host 那边重新从第 0 次数起（文件被删过）：以 host 的为准，不攥着手里更大的 revision', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    const seen: string[][] = [];
    window.ctx.state.watch(recent, () => {
      seen.push(window.ctx.state.get(recent));
    });
    served.set({ value: ['上次留下来的'], revision: 9 });
    served.open(window.peer);
    expect(window.ctx.state.get(recent)).toEqual(['上次留下来的']);

    // 断开再连回同一台：它那边的这份状态没了，从 0 重新数
    await window.removeEndpoint();
    served.set({ value: [], revision: 0 });
    window.hosts.add(MOVED_ENDPOINT);
    acceptAs(window.peer, TEST_HOST_ID);
    await settle();
    served.open(window.peer);
    expect(window.ctx.state.get(recent)).toEqual([]);
    expect(seen).toEqual([['上次留下来的'], []]);

    const outcome = outcomeOf(window.ctx.state.update(recent, (folders) => [...folders, 'x']));
    await settle();
    served.write(window.peer);
    expect(await outcome).toBeUndefined();
    expect(window.ctx.state.get(recent)).toEqual(['x']);
    expect(served.current()).toEqual({ value: ['x'], revision: 1 });
  });

  test('两个窗口同时往列表里各加一项：一项都不丢，两边都看到对方加的；后台半改了也一样', async () => {
    const served = fakeStateHost();
    const first = await openWindow();
    const second = await openWindow();
    const onFirstChange = vi.fn<() => void>();
    const onSecondChange = vi.fn<() => void>();
    first.ctx.state.watch(recent, onFirstChange);
    second.ctx.state.watch(recent, onSecondChange);
    served.open(first.peer);
    served.open(second.peer);

    const firstUpdate = outcomeOf(first.ctx.state.update(recent, (folders) => [...folders, '甲']));
    const secondUpdate = outcomeOf(
      second.ctx.state.update(recent, (folders) => [...folders, '乙']),
    );
    await settle();
    served.write(first.peer);
    served.write(second.peer);
    await settle();
    served.answerGets(second.peer);
    await settle();
    served.write(second.peer);

    expect(await firstUpdate).toBeUndefined();
    expect(await secondUpdate).toBeUndefined();
    expect(first.ctx.state.get(recent)).toEqual(['甲', '乙']);
    expect(second.ctx.state.get(recent)).toEqual(['甲', '乙']);
    expect(served.current()).toEqual({ value: ['甲', '乙'], revision: 2 });

    served.set({ value: ['甲', '乙', '后台加的'], revision: 3 });
    expect(first.ctx.state.get(recent)).toEqual(['甲', '乙', '后台加的']);
    expect(second.ctx.state.get(recent)).toEqual(['甲', '乙', '后台加的']);
    expect(onFirstChange).toHaveBeenCalled();
    expect(onSecondChange).toHaveBeenCalled();
  });
});

describe('按 host 分', () => {
  test('本机 host 换了一台：手上的值换成那台留在缓存里的并通知，之后以新的为准；两台的缓存互不相干', async () => {
    const served = fakeStateHost();
    const window = await openWindow({
      seed: (cache) => {
        cache.cache.setLastHostId(TEST_HOST_ID);
        cache.seed(keyOf(TEST_HOST_ID, 'recent'), { version: 1, value: ['甲台的'] });
        cache.seed(keyOf(OTHER_HOST, 'recent'), { version: 1, value: ['乙台的'] });
      },
    });
    const listener = vi.fn<() => void>();
    window.ctx.state.watch(recent, listener);
    expect(window.ctx.state.get(recent)).toEqual(['甲台的']);

    await window.removeEndpoint();
    window.hosts.add(MOVED_ENDPOINT);
    served.set({ value: ['乙台上的'], revision: 7 });
    acceptAs(window.peer, OTHER_HOST);
    await settle();
    // 先换成乙台留在缓存里的，再等乙台的开场
    expect(listener).toHaveBeenCalledTimes(1);
    served.open(window.peer);
    expect(window.ctx.state.get(recent)).toEqual(['乙台上的']);
    expect(window.cache.cache.lastHostId()).toBe(OTHER_HOST);
    expect(window.cache.writes).toEqual([{ version: 1, value: ['乙台上的'] }]);
  });

  test('后一台先登记、前一台才撤掉（中间没有空档）：直接跟到后一台，原来那条订阅退掉', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    const listener = vi.fn<() => void>();
    window.ctx.state.watch(recent, listener);
    served.open(window.peer);

    window.hosts.add(MOVED_ENDPOINT);
    acceptAs(window.peer, OTHER_HOST);
    await settle();
    // 先登记的那台还在：仍然跟它
    expect(window.ctx.state.get(recent)).toEqual([]);
    await window.removeEndpoint();
    served.open(window.peer);
    served.set({ value: ['乙台上的'], revision: 3 });
    // 直接跟到了乙台：它的变化收得到，缓存也记到乙台名下
    expect(window.ctx.state.get(recent)).toEqual(['乙台上的']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(window.cache.cache.lastHostId()).toBe(OTHER_HOST);
    expect(countChangeWatchers(window.peer.socket())).toBe(1);
  });

  test('断开的期间 get 还是上次的值，update 回 UNAVAILABLE', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    window.ctx.state.watch(recent, () => undefined);
    served.open(window.peer);
    served.set({ value: ['断开前'], revision: 1 });
    await window.removeEndpoint();
    expect(window.ctx.state.get(recent)).toEqual(['断开前']);
    const outcome = await outcomeOf(
      window.ctx.state.update(recent, (folders) => [...folders, 'x']),
    );
    expect(outcome).toMatchObject({ code: 'UNAVAILABLE' });
  });
});

describe('watch', () => {
  test('返回取消函数；调用方的上下文销毁时自动取消；两条路都能调多次', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    const listener = vi.fn<() => void>();
    const cancel = window.ctx.state.watch(recent, listener);
    served.open(window.peer);
    served.set({ value: ['一'], revision: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    cancel();
    cancel();
    served.set({ value: ['二'], revision: 2 });
    expect(listener).toHaveBeenCalledTimes(1);

    const seen = Promise.withResolvers<{ cancel: () => void; fiber: Fiber }>();
    const child = window.ctx.plugin({
      apply(childCtx: Context) {
        seen.resolve({ cancel: childCtx.state.watch(recent, listener), fiber: childCtx.fiber });
      },
    });
    const watching = await seen.promise;
    await child;
    served.set({ value: ['三'], revision: 3 });
    expect(listener).toHaveBeenCalledTimes(2);
    await watching.fiber.dispose();
    served.set({ value: ['四'], revision: 4 });
    expect(listener).toHaveBeenCalledTimes(2);
    watching.cancel();
  });

  test('host 关了这条订阅（那边的插件停用了）：先放下；再 watch 的时候重新订上', async () => {
    const served = fakeStateHost();
    const window = await openWindow();
    const listener = vi.fn<() => void>();
    window.ctx.state.watch(recent, listener);
    served.open(window.peer);
    const subscription = window.peer.subscriptions(CHANGES)[0];
    if (subscription === undefined) {
      throw new Error('没有订阅');
    }
    window.peer.socket().push({
      t: 'sub.closed',
      id: subscription.id,
      error: { code: 'NOT_FOUND', message: '插件停用了' },
    });
    await settle();
    expect(window.peer.subscriptions(CHANGES)).toHaveLength(0);

    window.ctx.state.watch(recent, listener);
    expect(window.peer.subscriptions(CHANGES)).toHaveLength(1);
    served.open(window.peer);
    served.set({ value: ['启用回来了'], revision: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
