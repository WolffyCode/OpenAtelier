// 页面上的服务中介（需求 0252 A1、A4、A5）：门面同一个对象、状态按连接和 host 报的算、`allow` 和「亲手点」在页面这一侧核，
// 契约描述从那台 host 注册表里提供方那一条来、内核的从 KERNEL_CONTRACTS 来；页面侧的内核服务（需求 0264）门面就是接口本身
import {
  pluginsContract,
  shellAvoidRules,
  shellClientConfigRules,
  shellComponentsRules,
  shellShortcutsRules,
  wireName,
  type PluginKind,
  type RegistryEntry,
  type ServiceContractDescription,
} from '@openatelier/protocol';
import {
  clientAppUpdateContract,
  createTabId,
  defineConfig,
  pageContractOf,
  type ComponentMountInput,
  type ConfigScope,
  type ConfigStore,
  type PageContract,
  type ScopedConfigStore,
  type ShellCommand,
  type ComponentRelease,
  type MountedComponent,
  type PagePluginContext,
  type TabId,
} from '@openatelier/sdk';
import { Context } from 'cordis';
import { z } from 'zod';
import { describe, expect, test } from 'vitest';
import { testRegistrationsOf } from '@openatelier/protocol/testing';
import { createTestHosts, settle, TEST_ENDPOINT, TEST_HOST_ID } from '../hosts/testing.ts';
import { appUpdateFacadeOf } from './kernel-facades.ts';
import { PageServices, type PagePlugin } from './page-services.ts';
import { callerScoped, ShellServices, type ShellCaller } from './shell-services.ts';

const PROVIDER = 'alice.provider';
const PLUGIN_VERSION = '1.0.0';
const CANVAS_ID = 'openatelier.test-canvas';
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
    registrations: testRegistrationsOf({
      services: [
        { name: ECHO, version: '1.2', side: 'host', title: ECHO, contract: ECHO_DESCRIPTION },
      ],
    }),
    activation: [],
    inject: [],
    imports: {},
  },
};

const user: PagePlugin = {
  id: 'alice.user',
  kind: 'personal',
  version: PLUGIN_VERSION,
  generation: 1,
  requires: { services: { [ECHO]: '1.0', [pluginsContract.name]: '1.0' } },
};

function setUp(
  options: {
    readonly isGesture?: boolean;
    readonly wanted?: string;
    readonly shell?: ShellServices;
  } = {},
) {
  // 跟页面上一样连本机 host：登记了就去连
  const { hosts, peer } = createTestHosts({ endpoint: { ...TEST_ENDPOINT, isLocal: true } });
  const plugin: PagePlugin =
    options.wanted === undefined
      ? user
      : { ...user, requires: { services: { [ECHO]: options.wanted } } };
  const broker = new PageServices({
    hosts: () => hosts,
    isUserGesture: () => options.isGesture ?? false,
    pluginOf: (id) => (id === plugin.id ? plugin : undefined),
    shell: () => options.shell,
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
async function startUser(root: Context, broker: PageServices, id: string = user.id) {
  const scope = root.isolate('services');
  broker.mount(scope, id);
  const captured = Promise.withResolvers<PagePluginContext['services']>();
  const started = scope.plugin({
    name: id,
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

// 页面侧的契约只有规则；测试里配一个只有这几个方法的接口
interface TestAvoid {
  report(update: { readonly isHidden: boolean }): void;
  current(): { readonly isHidden: boolean };
  subscribe(listener: () => void): () => void;
}
const testAvoidContract = pageContractOf<TestAvoid>(shellAvoidRules);

function testAvoid(): TestAvoid {
  let isHidden = false;
  return {
    report: (update) => {
      isHidden = update.isHidden;
    },
    current: () => ({ isHidden }),
    subscribe: () => () => undefined,
  };
}

function shellOn(root = new Context()): ShellServices {
  return new ShellServices(root);
}

describe('页面侧的内核服务（需求 0264）', () => {
  test('壳子拿到的门面就是接口：同步调到实现，同一个契约同一个对象', () => {
    const shell = shellOn();
    shell.provide(testAvoidContract, testAvoid());
    const avoid = shell.kernelFacade(testAvoidContract);
    avoid.report({ isHidden: true });
    expect(avoid.current()).toEqual({ isHidden: true });
    expect(shell.kernelFacade(testAvoidContract)).toBe(avoid);
  });

  test('提供方撤了：调用抛 UNAVAILABLE，状态从 online 变成 missing 并通知', () => {
    const shell = shellOn();
    const withdraw = shell.provide(testAvoidContract, testAvoid());
    const avoid = shell.kernelFacade(testAvoidContract);
    const seen: string[] = [];
    avoid.onStatus((status) => seen.push(status.state));
    expect(avoid.status()).toEqual({ state: 'online' });
    withdraw();
    expect(() => avoid.current()).toThrow(expect.objectContaining({ code: 'UNAVAILABLE' }));
    expect(avoid.status().state).toBe('missing');
    expect(seen).toEqual(['missing']);
  });

  test('只收内核页面侧的契约、一个契约只挂一份实现', () => {
    const shell = shellOn();
    const hostSide = { ...shellAvoidRules, name: pluginsContract.name };
    expect(() => shell.provide(pageContractOf<TestAvoid>(hostSide), testAvoid())).toThrow(
      '不是内核页面侧的服务',
    );
    shell.provide(testAvoidContract, testAvoid());
    expect(() => shell.provide(testAvoidContract, testAvoid())).toThrow('已经有实现了');
  });

  test('插件经中介拿：requires 里没写的当场抛；allow 不收的种类调被拒', () => {
    const shell = shellOn();
    shell.provide(testAvoidContract, testAvoid());
    const { broker } = setUp({ shell });
    expect(() => broker.pageFacadeFor('alice.user', testAvoidContract)).toThrow('没有声明');

    // 个人插件声明了也调不到只给系统插件的服务
    const withAvoid = new PageServices({
      hosts: () => undefined,
      isUserGesture: () => false,
      pluginOf: () => avoidUser('alice.user', 'personal'),
      shell: () => shell,
    });
    const avoid = withAvoid.pageFacadeFor('alice.user', testAvoidContract);
    expect(() => avoid.current()).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
  });

  test('系统插件经中介拿到同一个门面，调到实现', () => {
    const shell = shellOn();
    shell.provide(testAvoidContract, testAvoid());
    const broker = new PageServices({
      hosts: () => undefined,
      isUserGesture: () => false,
      pluginOf: () => avoidUser('openatelier.test-sidebar', 'system'),
      shell: () => shell,
    });
    const avoid = broker.pageFacadeFor('openatelier.test-sidebar', testAvoidContract);
    avoid.report({ isHidden: true });
    expect(avoid.current()).toEqual({ isHidden: true });
    expect(broker.pageFacadeFor('openatelier.test-sidebar', testAvoidContract)).toBe(avoid);
  });
});

// 记下每次建实现时交来的调用方；实现的 current 回建它的那个调用方是谁
function scopedAvoid() {
  const built: ShellCaller[] = [];
  const provider = callerScoped((caller): TestAvoid => {
    built.push(caller);
    return { ...testAvoid(), current: () => ({ isHidden: caller?.kind !== 'system' }) };
  });
  return { built, provider };
}

// 声明了要用避让区的一个插件，第几代
function avoidUser(id: string, kind: PluginKind, generation = 1): PagePlugin {
  return {
    id,
    kind,
    version: PLUGIN_VERSION,
    generation,
    requires: { services: { [shellAvoidRules.name]: '1.0' } },
  };
}

// 插件表就是 plugins 这张：测试改它就是插件换了种类、换了一代
function brokerOf(shell: ShellServices, plugins: Map<string, PagePlugin>): PageServices {
  return new PageServices({
    hosts: () => undefined,
    isUserGesture: () => false,
    pluginOf: (id) => plugins.get(id),
    shell: () => shell,
  });
}

describe('按调用方建实现（需求 0284）', () => {
  test('两个插件调同一个服务：实现看到的是各自的身份；同一个调用方只建一次；内核自己调时没有调用方', () => {
    const shell = shellOn();
    const { built, provider } = scopedAvoid();
    shell.provide(testAvoidContract, provider);
    const canvas = avoidUser('openatelier.test-canvas', 'system');
    const sidebar = avoidUser('openatelier.test-sidebar', 'system');
    const broker = brokerOf(shell, new Map([canvas, sidebar].map((each) => [each.id, each])));
    broker.pageFacadeFor('openatelier.test-canvas', testAvoidContract).current();
    broker.pageFacadeFor('openatelier.test-canvas', testAvoidContract).current();
    broker.pageFacadeFor('openatelier.test-sidebar', testAvoidContract).current();
    shell.kernelFacade(testAvoidContract).current();
    expect(built).toEqual([
      { id: canvas.id, kind: 'system', version: PLUGIN_VERSION, generation: 1 },
      { id: sidebar.id, kind: 'system', version: PLUGIN_VERSION, generation: 1 },
      undefined,
    ]);
  });

  test('插件换了一代、种类变了：按新的那一代重建；提供方换了也重建', () => {
    // 放宽到官方插件也能用：才看得到换了种类以后实现跟着重建
    const openAvoid = pageContractOf<TestAvoid>({
      ...shellAvoidRules,
      allow: ['system', 'official'],
    });
    const shell = shellOn();
    const first = scopedAvoid();
    const withdraw = shell.provide(openAvoid, first.provider);
    const plugins = new Map([[CANVAS_ID, avoidUser(CANVAS_ID, 'system')]]);
    const avoid = brokerOf(shell, plugins).pageFacadeFor(CANVAS_ID, openAvoid);
    expect(avoid.current()).toEqual({ isHidden: false });
    plugins.set(CANVAS_ID, avoidUser(CANVAS_ID, 'official', 2));
    expect(avoid.current()).toEqual({ isHidden: true });
    withdraw();
    const second = scopedAvoid();
    shell.provide(openAvoid, second.provider);
    avoid.current();
    expect(first.built.map((caller) => caller?.kind)).toEqual(['system', 'official']);
    expect(second.built).toEqual([
      { id: CANVAS_ID, kind: 'official', version: PLUGIN_VERSION, generation: 2 },
    ]);
  });

  test('种类没变、换了一代（停了再起、升了一版）：也按新的那一代重建（审核 C1）', () => {
    const shell = shellOn();
    const { built, provider } = scopedAvoid();
    shell.provide(testAvoidContract, provider);
    const plugins = new Map([[CANVAS_ID, avoidUser(CANVAS_ID, 'system')]]);
    const avoid = brokerOf(shell, plugins).pageFacadeFor(CANVAS_ID, testAvoidContract);
    avoid.current();
    plugins.set(CANVAS_ID, avoidUser(CANVAS_ID, 'system', 2));
    avoid.current();
    plugins.set(CANVAS_ID, { ...avoidUser(CANVAS_ID, 'system', 2), version: '1.1.0' });
    avoid.current();
    expect(built.map((caller) => `${caller?.version ?? ''}~${String(caller?.generation)}`)).toEqual(
      [`${PLUGIN_VERSION}~1`, `${PLUGIN_VERSION}~2`, '1.1.0~2'],
    );
  });
});

// 组件宿主测试里只用到挂和读：挂着的记在表里，撤的时候记下怎么撤的
interface TestComponents {
  mount(input: ComponentMountInput): MountedComponent;
  model(tabId: TabId): string | undefined;
}
const testComponentsContract = pageContractOf<TestComponents>(shellComponentsRules);

function testComponents() {
  const mounted = new Map<TabId, string>();
  const released: ComponentRelease[] = [];
  const components: TestComponents = {
    mount: ({ tabId, componentId }) => {
      if (mounted.has(tabId)) {
        throw new Error(`${tabId} 已经挂着了`);
      }
      mounted.set(tabId, componentId);
      return {
        setActive: () => undefined,
        release: (how) => {
          released.push(how);
          mounted.delete(tabId);
        },
      };
    },
    model: (tabId) => mounted.get(tabId),
  };
  return { components, released };
}

const SETTINGS_ID = 'openatelier.test-settings';
const NO_HOST_CALLBACKS: ComponentMountInput['host'] = {
  open: {
    request: () => Promise.resolve({ status: 'rejected', reason: 'no-acceptor' }),
    locate: () => [],
    focus: () => Promise.resolve({ status: 'rejected', reason: 'not-found' }),
  },
};

const NOTE_ID = 'alice.notes/note';

function mountInput(tabId: TabId): ComponentMountInput {
  return { tabId, componentId: NOTE_ID, params: null, host: NO_HOST_CALLBACKS };
}

// 起一个声明了这项服务的系统插件，服务是记账的假实现；回插件拿到的门面
async function systemPluginUsing<Api extends object>(
  contract: PageContract<Api>,
  implementation: Api,
) {
  const shell = shellOn();
  shell.provide(contract, implementation);
  const settings: PagePlugin = {
    id: SETTINGS_ID,
    kind: 'system',
    version: PLUGIN_VERSION,
    generation: 1,
    requires: { services: { [contract.name]: contract.version } },
  };
  const root = new Context();
  const broker = brokerOf(shell, new Map([[SETTINGS_ID, settings]]));
  const plugin = await startUser(root, broker, SETTINGS_ID);
  return { shell, root, plugin, facade: plugin.services.use(contract) };
}

async function settingsWithComponents() {
  const { components, released } = testComponents();
  return { released, ...(await systemPluginUsing(testComponentsContract, components)) };
}

describe('组件宿主挂的内容跟着挂的插件撤（需求 0269）', () => {
  test('插件停了：它挂的内容按「关掉」撤，宿主上读不到了', async () => {
    const { shell, root, released, plugin, facade } = await settingsWithComponents();
    const tabId = createTabId();
    facade.mount(mountInput(tabId));
    expect(shell.kernelFacade(testComponentsContract).model(tabId)).toBe(NOTE_ID);

    await plugin.stop();

    expect(shell.kernelFacade(testComponentsContract).model(tabId)).toBeUndefined();
    expect(released).toEqual(['closed']);
    await root.fiber.dispose();
  });

  test('挂的一方先撤了：照它给的撤法撤一次，插件再停不重撤；同一个 id 能再挂', async () => {
    const { root, released, plugin, facade } = await settingsWithComponents();
    const tabId = createTabId();
    facade.mount(mountInput(tabId)).release('reload');
    facade.mount(mountInput(tabId));

    await plugin.stop();

    expect(released).toEqual(['reload', 'closed']);
    await root.fiber.dispose();
  });

  test('挂不上（id 已经挂着）：照样抛给调用方，fiber 上不留一笔', async () => {
    const { root, released, plugin, facade } = await settingsWithComponents();
    const tabId = createTabId();
    facade.mount(mountInput(tabId));
    expect(() => facade.mount(mountInput(tabId))).toThrow('已经挂着了');

    await plugin.stop();

    expect(released).toEqual(['closed']);
    await root.fiber.dispose();
  });

  test('内核自己挂的不套：插件停了不动它', async () => {
    const { shell, root, released, plugin } = await settingsWithComponents();
    const tabId = createTabId();
    shell.kernelFacade(testComponentsContract).mount(mountInput(tabId));

    await plugin.stop();

    expect(shell.kernelFacade(testComponentsContract).model(tabId)).toBe(NOTE_ID);
    expect(released).toEqual([]);
    await root.fiber.dispose();
  });
});

// 命令登记表只用到登记：登记着的命令名记在表里
interface TestCommands {
  registerCommands(commands: readonly ShellCommand[]): () => void;
}
const testCommandsContract = pageContractOf<TestCommands>(shellShortcutsRules);

const SEARCH_COMMAND: ShellCommand = {
  name: 'searchSettings',
  title: { 'zh-CN': '在设置里搜索', en: 'Search in settings' },
  layer: 'global',
  keys: ['Meta+F'],
};

function testCommands() {
  const registered = new Set<string>();
  const commands: TestCommands = {
    registerCommands: (list) => {
      list.forEach((command) => registered.add(command.name));
      return () => list.forEach((command) => registered.delete(command.name));
    },
  };
  return { commands, registered };
}

function unused(): never {
  throw new Error('测试里用不到');
}

function recordingWatch<Scope extends ConfigScope>(
  listeners: Set<() => void>,
): ScopedConfigStore<Scope>['watch'] {
  return (_config, listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
}

// 配置只用到 watch 和 forHost：订的回调记在表里，fire 一下就是配置变了
function testConfig() {
  const listeners = new Set<() => void>();
  const store: ConfigStore = {
    get: unused,
    problems: unused,
    update: unused,
    watch: recordingWatch(listeners),
    forHost: () => ({
      get: unused,
      problems: unused,
      update: unused,
      watch: recordingWatch(listeners),
    }),
  };
  return { store, fire: () => listeners.forEach((listener) => listener()) };
}
const testConfigContract = pageContractOf<ConfigStore>(shellClientConfigRules);
const DEVICE_CONFIG = defineConfig({
  category: 'openatelier.test-settings',
  scope: 'device',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});
const HOST_CONFIG = defineConfig({
  category: 'openatelier.test-settings-host',
  scope: 'host',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});

describe('插件在 apply 里登记的跟着插件撤（需求 0269）', () => {
  test('登记的命令：插件停了撤掉', async () => {
    const { commands, registered } = testCommands();
    const { root, plugin, facade } = await systemPluginUsing(testCommandsContract, commands);
    facade.registerCommands([SEARCH_COMMAND]);
    expect([...registered]).toEqual([SEARCH_COMMAND.name]);

    await plugin.stop();

    expect(registered.size).toBe(0);
    await root.fiber.dispose();
  });

  test('配置的 watch（含 forHost 回的那份）：插件停了以后改配置，回调不再被调', async () => {
    const { store, fire } = testConfig();
    const { root, plugin, facade } = await systemPluginUsing(testConfigContract, store);
    const calls: string[] = [];
    facade.watch(DEVICE_CONFIG, () => calls.push('device'));
    facade.forHost(TEST_HOST_ID).watch(HOST_CONFIG, () => calls.push('host'));
    fire();
    expect(calls).toEqual(['device', 'host']);

    await plugin.stop();
    fire();

    expect(calls).toEqual(['device', 'host']);
    await root.fiber.dispose();
  });

  test('软件更新的订阅（需求 0291）：插件停了以后状态再变，回调不再被调', async () => {
    const listeners = new Set<() => void>();
    const update = appUpdateFacadeOf({
      service: {
        current: unused,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        check: unused,
        download: unused,
        cancelDownload: unused,
        retry: unused,
        skip: unused,
        dismiss: unused,
      },
      actions: undefined,
      onOpenRequest: undefined,
    });
    const { root, plugin, facade } = await systemPluginUsing(clientAppUpdateContract, update);
    const calls: string[] = [];
    facade.subscribe(() => calls.push('changed'));
    listeners.forEach((listener) => listener());
    expect(calls).toEqual(['changed']);

    await plugin.stop();

    expect(listeners.size).toBe(0);
    await root.fiber.dispose();
  });

  test('配置的 watch：调用方自己先退订了就不再调', async () => {
    const { store, fire } = testConfig();
    const { root, facade } = await systemPluginUsing(testConfigContract, store);
    const calls: string[] = [];
    const stop = facade.watch(DEVICE_CONFIG, () => calls.push('device'));
    stop();
    fire();

    expect(calls).toEqual([]);
    await root.fiber.dispose();
  });
});
