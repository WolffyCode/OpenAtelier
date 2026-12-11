// 页面上的服务中介（需求 0252 A1、A4、A5）：门面同一个对象、状态按连接和 host 报的算、`allow` 和「亲手点」在页面这一侧核，
// 契约描述从那台 host 注册表里提供方那一条来、内核的从 KERNEL_CONTRACTS 来
import {
  pluginsContract,
  wireName,
  type RegistryEntry,
  type ServiceContractDescription,
} from '@openatelier/protocol';
import type { PagePluginContext, RulePlugin } from '@openatelier/sdk';
import { Context } from 'cordis';
import { describe, expect, test } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT, TEST_HOST_ID } from '../hosts/testing.ts';
import { PageServices } from './page-services.ts';

const PROVIDER = 'alice.provider';
const ECHO = 'alice.provider/echo';
const ECHO_DESCRIPTION: ServiceContractDescription = {
  name: ECHO,
  version: '1.2',
  methods: {
    echo: { risk: 'read' },
    wipe: { risk: 'safe', allow: ['system'] },
    launch: { risk: 'safe', requiresGesture: true },
  },
  topics: {},
};

// 提供方在那台 host 注册表里的一条：只有后台部分，清单里提供回声服务
const providerEntry: RegistryEntry = {
  id: PROVIDER,
  version: '1.0.0-alpha',
  generation: 1,
  kind: 'personal',
  origin: 'local',
  page: {
    parts: ['host'],
    registrations: {
      components: [],
      cardTypes: [],
      services: [
        { name: ECHO, version: '1.2', side: 'host', title: ECHO, contract: ECHO_DESCRIPTION },
      ],
      extensionPoints: [],
      extensions: {},
      commands: [],
      themes: [],
    },
    activation: [],
    inject: [],
    imports: {},
  },
};

const user: RulePlugin = {
  id: 'alice.user',
  kind: 'personal',
  requires: { services: { [ECHO]: '1.0', [pluginsContract.name]: '1.0' } },
};

function setUp(options: { readonly isGesture?: boolean; readonly wanted?: string } = {}) {
  // 跟页面上一样连本机 host：登记了就去连
  const { hosts, peer } = createTestHosts({ endpoint: { ...TEST_ENDPOINT, isLocal: true } });
  const plugin: RulePlugin =
    options.wanted === undefined
      ? user
      : { ...user, requires: { services: { [ECHO]: options.wanted } } };
  const broker = new PageServices({
    hosts: () => hosts,
    isUserGesture: () => options.isGesture ?? false,
    pluginOf: (id) => (id === plugin.id ? plugin : undefined),
  });
  return { broker, peer };
}

async function connected(
  peer: ReturnType<typeof createTestHosts>['peer'],
  services: Parameters<ReturnType<typeof createTestHosts>['peer']['accept']>[0] = {},
): Promise<void> {
  peer.accept({ plugins: [providerEntry], ...services });
  await settle();
}

describe('门面', () => {
  test('同一个插件对同一个名字拿到同一个对象；requires 里没写的当场抛', () => {
    const { broker } = setUp();
    expect(broker.facadeFor(user.id, ECHO)).toBe(broker.facadeFor(user.id, ECHO));
    expect(() => broker.facadeFor(user.id, 'carol.other/thing')).toThrow('没有声明要用服务');
  });

  test('状态：没连上 offline；host 没报 missing；报的版本不够 incompatible；够了照报的', async () => {
    const offline = setUp();
    expect(offline.broker.facadeFor(user.id, ECHO).status(TEST_HOST_ID)).toMatchObject({
      state: 'offline',
    });

    const missing = setUp();
    await connected(missing.peer);
    expect(missing.broker.facadeFor(user.id, ECHO).status(TEST_HOST_ID)).toMatchObject({
      state: 'missing',
    });

    const tooOld = setUp({ wanted: '2.0' });
    await connected(tooOld.peer, { services: { [ECHO]: { state: 'online', version: '1.2' } } });
    expect(tooOld.broker.facadeFor(user.id, ECHO).status(TEST_HOST_ID)).toEqual({
      state: 'incompatible',
      wanted: '2.0',
      provided: '1.2',
    });

    const online = setUp();
    await connected(online.peer, { services: { [ECHO]: { state: 'online', version: '1.2' } } });
    expect(online.broker.facadeFor(user.id, ECHO).status(TEST_HOST_ID)).toEqual({
      state: 'online',
      version: '1.2',
    });
  });
});

// 照页面加载器的做法：插件一个隔离了 services 的上下文，在它的 fiber 里拿 ctx.services；stop 停掉这个插件
async function startUser(root: Context, broker: PageServices) {
  const scope = root.isolate('services');
  broker.mount(scope, user.id);
  const captured = Promise.withResolvers<PagePluginContext['services']>();
  const started = scope.plugin({
    name: user.id,
    apply(ctx: Context) {
      captured.resolve(Reflect.get(ctx, 'services'));
    },
  });
  await started;
  return { services: await captured.promise, stop: () => started.ctx.fiber.dispose() };
}

describe('跟着使用方的 fiber 走（需求 0252）', () => {
  test('插件停了：门面上的状态监听不再调；没停的照调', async () => {
    const { broker, peer } = setUp();
    const root = new Context();
    const stopped = await startUser(root, broker);
    const running = await startUser(root, broker);
    const stoppedStates: string[] = [];
    const runningStates: string[] = [];
    stopped.services.use(ECHO).onStatus((_hostId, status) => stoppedStates.push(status.state));
    running.services.use(ECHO).onStatus((_hostId, status) => runningStates.push(status.state));

    await stopped.stop();
    await connected(peer, { services: { [ECHO]: { state: 'online', version: '1.2' } } });

    expect(stoppedStates).toEqual([]);
    expect(runningStates).toContain('online');
    await root.fiber.dispose();
  });
});

describe('没有这个服务（0252 一审建议 d）', () => {
  test('那台 host 的注册表里没人提供：NOT_FOUND，跟 host 回的一样；还没连上过：UNAVAILABLE', async () => {
    const neverConnected = setUp();
    await expect(
      neverConnected.broker.facadeFor(user.id, ECHO).call('echo', { hostId: TEST_HOST_ID }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });

    const empty = setUp();
    empty.peer.accept({ plugins: [] });
    await settle();
    await expect(
      empty.broker.facadeFor(user.id, ECHO).call('echo', { hostId: TEST_HOST_ID }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('页面这一侧核调用方（0252 出入第 2 条）', () => {
  test('allow 不收这种插件：拒、不发出去；别的方法照发、出参原样交回', async () => {
    const { broker, peer } = setUp();
    await connected(peer, { services: { [ECHO]: { state: 'online', version: '1.2' } } });
    const echo = broker.facadeFor(user.id, ECHO);

    await expect(echo.call('wipe', { hostId: TEST_HOST_ID })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(peer.requests(wireName({ name: ECHO }, 'wipe'))).toEqual([]);

    // 门面拿到的是通用的契约，入参的类型只认 hostId：别的字段照原样发
    const input = { hostId: TEST_HOST_ID, text: '你好' };
    const answer = echo.call('echo', input);
    await settle();
    peer.reply(wireName({ name: ECHO }, 'echo'), { output: { text: '你好' } });
    await expect(answer).resolves.toEqual({ text: '你好' });
  });

  test('要亲手点的方法：不在点击里拒、不发；在点击里照发', async () => {
    const refused = setUp({ isGesture: false });
    await connected(refused.peer, { services: { [ECHO]: { state: 'online', version: '1.2' } } });
    await expect(
      refused.broker.facadeFor(user.id, ECHO).call('launch', { hostId: TEST_HOST_ID }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(refused.peer.requests(wireName({ name: ECHO }, 'launch'))).toEqual([]);

    const allowed = setUp({ isGesture: true });
    await connected(allowed.peer, { services: { [ECHO]: { state: 'online', version: '1.2' } } });
    void allowed.broker.facadeFor(user.id, ECHO).call('launch', { hostId: TEST_HOST_ID });
    await settle();
    expect(allowed.peer.requests(wireName({ name: ECHO }, 'launch'))).toHaveLength(1);
  });

  test('内核的服务按 KERNEL_CONTRACTS 核：只给系统插件的，个人插件调被拒', async () => {
    const { broker, peer } = setUp();
    await connected(peer);
    const input = { hostId: TEST_HOST_ID, id: PROVIDER };
    await expect(
      broker.facadeFor(user.id, pluginsContract.name).call('activate', input),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
