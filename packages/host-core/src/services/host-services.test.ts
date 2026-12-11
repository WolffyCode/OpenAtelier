// host 上的服务中介（需求 0252）：门面槽的状态、`requires`、`allow`、挂实现的规矩、提供方编序号的话题换代时剥游标。
// 插件服务怎么在装载时建槽、挂 ctx.services 见 plugin-service.test.ts
import {
  createCancellation,
  defineRpc,
  defineService,
  defineTopic,
  RemoteError,
  z,
  type Cursor,
  type HostPluginContext,
  type ServiceStatus,
  type ServiceContractDescription,
  type TopicOpening,
  type TopicSink,
  type TopicSpec,
} from '@openatelier/sdk';
import { clientIdSchema, wireName } from '@openatelier/protocol';
import { Context } from 'cordis';
import { afterEach, describe, expect, test } from 'vitest';
import { callMethod } from '../remote/call-method.ts';
import { RemoteHub } from '../remote/remote-hub.ts';
import { HostServices, type ServicePlugin } from './host-services.ts';

type PluginServices = HostPluginContext['services'];

const PROVIDER = 'alice.provider';
const ECHO = 'alice.provider/echo';
const HOST_EPOCH = 'boot-1';

const pagesSchema = z.object({ items: z.array(z.string()) });

const echoContract = defineService(ECHO, {
  version: '1.2',
  methods: {
    echo: defineRpc({
      input: z.object({ text: z.string() }),
      output: z.object({ text: z.string() }),
      risk: 'read',
      describe: '原样还回去',
    }),
    wipe: defineRpc({
      input: z.object({}),
      output: z.void(),
      risk: 'safe',
      allow: ['system'],
      describe: '只给系统插件用',
    }),
  },
  topics: {
    lines: defineTopic({
      args: z.object({}),
      snapshot: pagesSchema,
      event: z.string(),
      sequence: 'source',
      describe: '由提供方编序号的行',
    }),
  },
});

// 产物清单里记的契约描述：跟打包记录器写的同一个形状
const ECHO_DESCRIPTION: ServiceContractDescription = {
  name: ECHO,
  version: '1.2',
  methods: { echo: { risk: 'read' }, wipe: { risk: 'safe', allow: ['system'] } },
  topics: { lines: { sequence: 'source' } },
};

const roots: Context[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => root.fiber.dispose()));
});

function isPluginServices(value: unknown): value is PluginServices {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'use') === 'function' &&
    typeof Reflect.get(value, 'provide') === 'function'
  );
}

function pluginOf(id: string, parts: Partial<ServicePlugin> = {}): ServicePlugin {
  return { id, kind: 'personal', generation: 1, ...parts };
}

// 照插件服务的做法：每个插件一个隔离了 services 的上下文，在它的 fiber 里拿 ctx.services；stop 停掉这个插件
async function startPlugin(root: Context, broker: HostServices, id: string) {
  const scope = root.isolate('services');
  broker.mount(scope, id);
  const captured = Promise.withResolvers<PluginServices>();
  const started = scope.plugin({
    name: id,
    apply(ctx: Context) {
      const services: unknown = Reflect.get(ctx, 'services');
      if (!isPluginServices(services)) {
        throw new Error('插件的上下文上没有 ctx.services');
      }
      captured.resolve(services);
    },
  });
  await started;
  return { services: await captured.promise, stop: () => started.ctx.fiber.dispose() };
}

function setUp() {
  const root = new Context();
  roots.push(root);
  const hub = new RemoteHub();
  const broker = new HostServices(hub, { hostEpoch: HOST_EPOCH, logger: root.logger('services') });
  broker.register(pluginOf(PROVIDER), [ECHO_DESCRIPTION]);
  return { root, hub, broker };
}

// 提供方的实现：echo 原样还；lines 记下每次订阅拿到的游标，开场的位置用提供方自己的 epoch
function echoImplementation(cursors: (Cursor | undefined)[] = []) {
  return {
    methods: {
      echo: ({ text }: { text: string }) => Promise.resolve({ text }),
      wipe: () => Promise.resolve(),
    },
    topics: {
      lines: (
        _args: unknown,
        request: { readonly cursor: Cursor | undefined },
        _sink: TopicSink<TopicSpec>,
      ) => {
        cursors.push(request.cursor);
        const opening: TopicOpening<TopicSpec> = {
          mode: 'snapshot',
          data: { items: ['一'] },
          position: { epoch: SOURCE_EPOCH, seq: 1 },
        };
        return Promise.resolve({ opening, dispose: () => undefined });
      },
    },
  };
}

const SOURCE_EPOCH = 'src-a';
const USER = pluginOf('alice.user', { requires: { services: { [ECHO]: '1.0' } } });

describe('门面槽的状态（需求 0252 A3、A7）', () => {
  test('注册了没跑 offline；在起 starting；挂上 online；能力没有 unavailable；插件停了回 offline', async () => {
    const { root, hub, broker } = setUp();
    expect(hub.statuses()[ECHO]).toMatchObject({ state: 'offline' });
    broker.markStarting(PROVIDER);
    expect(hub.statuses()[ECHO]).toEqual({ state: 'starting' });

    const provider = await startPlugin(root, broker, PROVIDER);
    const provided = provider.services.provide(echoContract, echoImplementation());
    expect(hub.statuses()[ECHO]).toEqual({ state: 'online', version: '1.2' });
    provided.setCapability({ available: false, reason: { 'zh-CN': '缺东西', en: 'Missing' } });
    expect(hub.statuses()[ECHO]).toMatchObject({ state: 'unavailable' });
    await provider.stop();
    expect(hub.statuses()[ECHO]).toMatchObject({ state: 'offline' });
  });

  test('换代：先报 updating，新一代挂上回 online；使用方的门面是同一个对象，调得通新一代', async () => {
    const { root, hub, broker } = setUp();
    broker.register(USER, []);
    const user = await startPlugin(root, broker, USER.id);
    const facade = user.services.use(ECHO);
    const first = await startPlugin(root, broker, PROVIDER);
    first.services.provide(echoContract, echoImplementation());

    broker.markUpdating(PROVIDER);
    await first.stop();
    expect(facade.status()).toEqual({ state: 'updating', version: '1.2' });
    broker.register(pluginOf(PROVIDER, { generation: 2 }), [ECHO_DESCRIPTION]);
    const second = await startPlugin(root, broker, PROVIDER);
    second.services.provide(echoContract, echoImplementation());

    expect(hub.statuses()[ECHO]).toEqual({ state: 'online', version: '1.2' });
    expect(user.services.use(ECHO)).toBe(facade);
    await expect(facade.call('echo', { text: '在' })).resolves.toEqual({ text: '在' });
  });

  test('换代时整串状态：online → updating → online，新一代在起时照旧报 updating，不经过 starting', async () => {
    const { root, broker } = setUp();
    broker.register(USER, []);
    const user = await startPlugin(root, broker, USER.id);
    const facade = user.services.use(ECHO);
    broker.markStarting(PROVIDER);
    const first = await startPlugin(root, broker, PROVIDER);
    first.services.provide(echoContract, echoImplementation());
    broker.markSettled(PROVIDER);
    const states: ServiceStatus['state'][] = [];
    facade.onStatus((status) => states.push(status.state));

    broker.markUpdating(PROVIDER);
    await first.stop();
    broker.register(pluginOf(PROVIDER, { generation: 2 }), [ECHO_DESCRIPTION]);
    broker.markStarting(PROVIDER);
    const second = await startPlugin(root, broker, PROVIDER);
    second.services.provide(echoContract, echoImplementation());
    broker.markSettled(PROVIDER);

    expect(states).toEqual(['updating', 'online']);
  });

  test('旧的一代没起过（没被触发）：换代后是 offline，不报 updating', () => {
    const { hub, broker } = setUp();

    broker.markUpdating(PROVIDER);
    broker.register(pluginOf(PROVIDER, { generation: 2 }), [ECHO_DESCRIPTION]);

    expect(hub.statuses()[ECHO]).toMatchObject({ state: 'offline' });
  });

  test('起完了却没挂实现：从 starting 回到 offline', () => {
    const { hub, broker } = setUp();
    broker.markStarting(PROVIDER);

    broker.markSettled(PROVIDER);

    expect(hub.statuses()[ECHO]).toMatchObject({ state: 'offline' });
  });
});

describe('挂实现（需求 0252 A3）', () => {
  test('清单里没声明的服务、版本跟清单不一样、已经挂着的，都挂不上', async () => {
    const { root, broker } = setUp();
    const provider = await startPlugin(root, broker, PROVIDER);
    const other = defineService('alice.provider/other', {
      version: '1.0',
      methods: {},
      topics: {},
    });
    expect(() => provider.services.provide(other, { methods: {}, topics: {} })).toThrow(
      '清单里没有声明提供服务 alice.provider/other',
    );
    broker.register(pluginOf('bob.stranger'), []);
    const stranger = await startPlugin(root, broker, 'bob.stranger');
    expect(() => stranger.services.provide(echoContract, echoImplementation())).toThrow(
      '清单里没有声明提供服务',
    );
    const older = defineService(ECHO, { version: '1.1', methods: {}, topics: {} });
    expect(() => provider.services.provide(older, { methods: {}, topics: {} })).toThrow(
      '契约版本是 1.1，清单里写的是 1.2',
    );
    provider.services.provide(echoContract, echoImplementation());
    expect(() => provider.services.provide(echoContract, echoImplementation())).toThrow(
      '已经挂着实现',
    );
  });
});

describe('使用方（需求 0252 A2、A4、A5）', () => {
  test('requires 里没写、也不是自己名下的，use 当场抛；可选的没人提供回门面、状态 missing；版本不够 incompatible', async () => {
    const { root, broker } = setUp();
    const stranger = pluginOf('bob.stranger', {
      requires: {
        services: {
          'carol.absent/thing': { version: '1.0', optional: true },
          [ECHO]: '2.0',
        },
      },
    });
    broker.register(stranger, []);
    const plugin = await startPlugin(root, broker, stranger.id);
    expect(() => plugin.services.use('carol.other/thing')).toThrow(
      '没有声明要用服务 carol.other/thing',
    );
    expect(plugin.services.use('carol.absent/thing').status()).toMatchObject({ state: 'missing' });
    const provider = await startPlugin(root, broker, PROVIDER);
    provider.services.provide(echoContract, echoImplementation());
    const wanted: ServiceStatus = { state: 'incompatible', wanted: '2.0', provided: '1.2' };
    expect(plugin.services.use(ECHO).status()).toEqual(wanted);
  });

  test('allow 按调用方种类在进程内核：个人插件调只给系统插件的方法被拒，别的照调', async () => {
    const { root, broker } = setUp();
    broker.register(USER, []);
    const provider = await startPlugin(root, broker, PROVIDER);
    provider.services.provide(echoContract, echoImplementation());
    const user = await startPlugin(root, broker, USER.id);
    const echo = user.services.use<typeof echoContract>(ECHO);

    await expect(echo.call('echo', { text: '你好' })).resolves.toEqual({ text: '你好' });
    const refusal = await echo.call('wipe', {}).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(RemoteError);
    expect(refusal).toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('进程内调内核服务带上调用方（0252 一审 M4）', () => {
  test('方法、话题的实现都拿到壳子填的调用方：只有 id 和种类', async () => {
    const { root, hub, broker } = setUp();
    const kernel = defineService('openatelier.shell/probe', {
      version: '1.0',
      allow: ['system', 'official', 'personal'],
      methods: {
        who: defineRpc({
          input: z.object({}),
          output: z.unknown(),
          risk: 'read',
          describe: '谁在调',
        }),
      },
      topics: {
        whoTopic: defineTopic({
          args: z.object({}),
          snapshot: z.unknown(),
          event: z.unknown(),
          sequence: 'host',
          describe: '谁在订',
        }),
      },
    });
    hub.provide(kernel, {
      methods: { who: async (_input, call) => call.caller },
      topics: {
        whoTopic: async (_args, request) => ({
          opening: { mode: 'snapshot', data: request.caller },
          dispose: () => undefined,
        }),
      },
    });
    const prober = pluginOf('alice.prober', { requires: { services: { [kernel.name]: '1.0' } } });
    broker.register(prober, []);
    const { services } = await startPlugin(root, broker, prober.id);
    const facade = services.use<typeof kernel>(kernel.name);
    const opened = Promise.withResolvers<unknown>();

    facade.subscribe(
      'whoTopic',
      {},
      { onOpening: ({ data }) => opened.resolve(data), onEvent: () => undefined },
    );

    const expected = { id: 'alice.prober', kind: 'personal' };
    await expect(facade.call('who', {})).resolves.toEqual(expected);
    await expect(opened.promise).resolves.toEqual(expected);
  });
});

describe('要亲手点的方法（需求 0254 出入第 8 条）', () => {
  const gestureContract = defineService('openatelier.shell/gesture-probe', {
    version: '1.0',
    allow: ['system'],
    methods: {
      press: defineRpc({
        input: z.object({}),
        output: z.object({}),
        risk: 'privileged',
        requiresGesture: true,
        describe: '要亲手点',
      }),
      peek: defineRpc({
        input: z.object({}),
        output: z.object({}),
        risk: 'read',
        describe: '看看',
      }),
    },
    topics: {},
  });

  test('插件的后台部分调 requiresGesture 的方法一律拒（系统插件也一样）；没写的照 allow 走', async () => {
    const { root, hub, broker } = setUp();
    hub.provide(gestureContract, {
      methods: { press: async () => ({}), peek: async () => ({}) },
      topics: {},
    });
    const requires = { services: { [gestureContract.name]: '1.0' } };
    const system = pluginOf('openatelier.gesture-system', { kind: 'system', requires });
    const personal = pluginOf('alice.gesture-personal', { requires });
    broker.register(system, []);
    broker.register(personal, []);
    const fromSystem = (await startPlugin(root, broker, system.id)).services.use<
      typeof gestureContract
    >(gestureContract.name);
    const fromPersonal = (await startPlugin(root, broker, personal.id)).services.use<
      typeof gestureContract
    >(gestureContract.name);

    await expect(fromSystem.call('press', {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: expect.stringContaining('要你亲手点'),
    });
    await expect(fromSystem.call('peek', {})).resolves.toEqual({});
    await expect(fromPersonal.call('peek', {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: expect.stringContaining('不给 personal 插件用'),
    });
  });

  test('内核自己在进程里调（不经插件的门面）不受影响', async () => {
    const { hub } = setUp();
    hub.provide(gestureContract, {
      methods: { press: async () => ({}), peek: async () => ({}) },
      topics: {},
    });
    const result = await callMethod(hub, {
      method: wireName(gestureContract, 'press'),
      input: {},
      call: { clientId: clientIdSchema.parse('kernel'), signal: createCancellation().signal },
      logger: new Context().logger('test'),
    });
    expect(result).toEqual({ ok: true, output: {} });
  });
});

describe('跟着使用方的 fiber 走（需求 0252）', () => {
  test('使用方停了：门面上的订阅退掉（提供方那边 dispose）、状态监听不再调', async () => {
    const { root, broker } = setUp();
    broker.register(USER, []);
    const provider = await startPlugin(root, broker, PROVIDER);
    const disposed = Promise.withResolvers<void>();
    const opened = Promise.withResolvers<void>();
    const implementation = echoImplementation();
    const provided = provider.services.provide(echoContract, {
      ...implementation,
      topics: {
        lines: async (...args: Parameters<typeof implementation.topics.lines>) => {
          const subscription = await implementation.topics.lines(...args);
          opened.resolve();
          return { ...subscription, dispose: () => disposed.resolve() };
        },
      },
    });
    const user = await startPlugin(root, broker, USER.id);
    const facade = user.services.use(ECHO);
    const states: ServiceStatus['state'][] = [];
    facade.onStatus((status) => states.push(status.state));
    facade.subscribe('lines', {}, { onOpening: () => undefined, onEvent: () => undefined });
    await opened.promise;

    await user.stop();

    // 能力变了也会关订阅：先等到退订，再改能力看监听
    await disposed.promise;
    provided.setCapability({ available: false, reason: { 'zh-CN': '缺东西', en: 'Missing' } });
    expect(states).toEqual([]);
  });
});

describe('提供方编序号的话题（需求 0252 A7）', () => {
  test('游标的 epoch 带上 hostEpoch、提供方和代数；同一代重订拆开交给提供方，换了代剥掉、原因 epoch-changed', async () => {
    const { root, broker } = setUp();
    broker.register(USER, []);
    const cursors: (Cursor | undefined)[] = [];
    const first = await startPlugin(root, broker, PROVIDER);
    const provided = first.services.provide(echoContract, echoImplementation(cursors));
    const user = await startPlugin(root, broker, USER.id);
    const openings: { cursor: Cursor; reason?: string | undefined }[] = [];
    user.services.use<typeof echoContract>(ECHO).subscribe(
      'lines',
      {},
      {
        onOpening: ({ cursor, reason }) => openings.push({ cursor, reason }),
        onEvent: () => undefined,
      },
    );
    await expect.poll(() => openings.length).toBe(1);
    const tag = `${HOST_EPOCH}~${PROVIDER}~1~`;
    expect(openings[0]?.cursor).toEqual({ epoch: `${tag}${SOURCE_EPOCH}`, seq: 1 });

    // 同一代：能力没了再有，订阅关了重订，带着游标
    provided.setCapability({ available: false, reason: { 'zh-CN': '暂停', en: 'Paused' } });
    provided.setCapability({ available: true });
    await expect.poll(() => openings.length).toBe(2);
    expect(cursors[1]).toEqual({ epoch: SOURCE_EPOCH, seq: 1 });
    expect(openings[1]?.reason).toBeUndefined();

    // 换代：游标是上一代的，剥掉
    broker.markUpdating(PROVIDER);
    await first.stop();
    broker.register(pluginOf(PROVIDER, { generation: 2 }), [ECHO_DESCRIPTION]);
    const second = await startPlugin(root, broker, PROVIDER);
    second.services.provide(echoContract, echoImplementation(cursors));
    await expect.poll(() => openings.length).toBe(3);
    expect(cursors[2]).toBeUndefined();
    expect(openings[2]).toMatchObject({
      reason: 'epoch-changed',
      cursor: { epoch: `${HOST_EPOCH}~${PROVIDER}~2~${SOURCE_EPOCH}` },
    });
  });
});
