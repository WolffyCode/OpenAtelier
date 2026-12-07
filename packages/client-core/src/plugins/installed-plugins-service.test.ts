import {
  defineCardType,
  defineComponent,
  defineModel,
  PLUGIN_API_LEVEL,
  PLUGIN_MANIFEST_FORMAT,
  z,
  type ConfigStore,
  type Context,
  type PluginSelf,
} from '@openatelier/sdk';
import { resolveConfig } from '@openatelier/config';
import { RemoteError } from '@openatelier/protocol';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { settle } from '../hosts/testing.ts';
import { TEST_APP } from './app-info.ts';
import { InstalledPluginsService } from './installed-plugins-service.ts';
import { PluginRoster } from './plugin-roster.ts';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import type { PluginSource } from './installed-plugins-service.ts';
import {
  createTestPlugins,
  createTestLocalHost,
  testHostReport,
  testManifestOf,
  testSourceOf,
} from './testing.ts';

const BOARD = 'alice.board/board';
const doNothing = (): void => undefined;
const OTHER = 'alice.board/other';

function componentOf(type: string) {
  return defineComponent({
    model: defineModel({
      type,
      params: z.object({}),
      commands: {},
      create: (_ctx: Context, _params: Record<string, never>) => ({ state: {}, commands: {} }),
    }),
    views: { web: { platform: 'web' } },
    tab: { title: () => type, icon: () => 'square', isDirty: () => false },
  });
}

const boardCardType = defineCardType({
  id: BOARD,
  title: '看板',
  icon: 'kanban',
  color: 'teal',
  defaultSize: { w: 6, h: 6 },
  component: BOARD,
});

function setUp() {
  const plugins = createTestPlugins();
  const components = new ComponentRegistryService(plugins.root, plugins.roster);
  const cardTypes = new CardTypeRegistryService(plugins.root, plugins.roster);
  return { ...plugins, components, cardTypes };
}

// 登记看板组件和卡片类型的插件
function boardSource(overrides: Partial<PluginSource> = {}): PluginSource {
  return {
    ...testSourceOf({
      id: 'alice.board',
      inject: ['components', 'cardTypes'],
      components: [BOARD],
      apply: (ctx) => {
        ctx.components.register(componentOf(BOARD));
        ctx.cardTypes.register(boardCardType);
      },
    }),
    ...overrides,
  };
}

function stateOf(plugins: ReturnType<typeof setUp>['plugins'], id: string) {
  return plugins.list().find((plugin) => plugin.id === id);
}

describe('按清单装插件（需求 0106）', () => {
  test('页面契约取自本地清单，停用后保留；未声明或清单无效时没有契约', async () => {
    const { plugins, host } = setUp();
    await plugins.install([
      boardSource({ manifest: { ...testManifestOf('alice.board', [BOARD]), contract: 3 } }),
      testSourceOf({ id: 'bob.no-contract', inject: [], apply: doNothing }),
      { ...testSourceOf({ id: 'carol.invalid', inject: [], apply: doNothing }), manifest: {} },
    ]);
    expect(stateOf(plugins, 'alice.board')?.contract).toBe(3);
    expect(stateOf(plugins, 'bob.no-contract')?.contract).toBeUndefined();
    expect(stateOf(plugins, 'carol.invalid')?.contract).toBeUndefined();
    host.report([testHostReport('alice.board', 'disabled')]);
    await plugins.whenReconciled();
    expect(stateOf(plugins, 'alice.board')).toMatchObject({ state: 'disabled', contract: 3 });
  });

  test('起好了：状态、完整版本、清单声明的和实际登记的；fiber 名字就是插件 id', async () => {
    const { plugins, components } = setUp();
    await plugins.install([boardSource()]);
    expect(plugins.list()).toEqual([
      {
        id: 'alice.board',
        name: 'alice.board',
        version: '0.0.0-alpha+test',
        requiredApi: 1,
        role: 'third-party',
        state: 'running',
        clientState: 'running',
        host: null,
        diagnostics: [],
        declared: { components: [{ type: BOARD }] },
        registered: { components: [BOARD], cardTypes: [BOARD] },
        inject: ['components', 'cardTypes'],
      },
    ]);
    expect(components.get(BOARD)).toBeDefined();
  });

  test('插件从 ctx.self 拿自己的 id 和完整版本；前端半读 dataDir 抛错', async () => {
    const { plugins } = setUp();
    const seen = Promise.withResolvers<PluginSelf>();
    await plugins.install([
      testSourceOf({
        id: 'alice.probe',
        inject: ['self'],
        apply: (ctx) => {
          seen.resolve(ctx.self);
        },
      }),
    ]);
    const self = await seen.promise;
    expect({ id: self.id, version: self.version }).toEqual({
      id: 'alice.probe',
      version: '0.0.0-alpha+test',
    });
    expect(() => self.dataDir).toThrow('前端半没有私有目录');
  });

  test('一个插件 import 失败、一个 apply 抛错：只它们失败，原因记进诊断，别的照常起来', async () => {
    const { plugins } = setUp();
    const brokenLoad: PluginSource = {
      ...testSourceOf({ id: 'alice.broken-load', inject: [], apply: () => undefined }),
      load: () => Promise.reject(new Error('找不到模块')),
    };
    const brokenApply = testSourceOf({
      id: 'alice.broken-apply',
      inject: [],
      apply: () => {
        throw new Error('apply 写错了');
      },
    });
    await plugins.install([brokenLoad, brokenApply, boardSource()]);
    expect(stateOf(plugins, 'alice.broken-load')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'load-failed', params: { message: '找不到模块' } }],
    });
    expect(stateOf(plugins, 'alice.broken-apply')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'apply-failed', params: { message: 'apply 写错了' } }],
    });
    expect(stateOf(plugins, 'alice.board')?.state).toBe('running');
  });

  test('入口模块形状不对：import 失败', async () => {
    const { plugins } = setUp();
    await plugins.install([
      {
        ...testSourceOf({ id: 'alice.shapeless', inject: [], apply: () => undefined }),
        load: () => Promise.resolve({ inject: 'components' }),
      },
    ]);
    expect(stateOf(plugins, 'alice.shapeless')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'load-failed' }],
    });
  });

  test('要的接口级别比本机高、清单格式比本机新：不兼容，不装、不 import', async () => {
    const { plugins } = setUp();
    const load = vi.fn<() => Promise<unknown>>();
    const tooNewApi = {
      ...boardSource({ id: 'alice.future', load }),
      manifest: { ...testManifestOf('alice.future'), engines: { api: PLUGIN_API_LEVEL + 1 } },
    };
    const tooNewFormat = {
      ...boardSource({ id: 'alice.format', load }),
      manifest: { ...testManifestOf('alice.format'), formatVersion: PLUGIN_MANIFEST_FORMAT + 1 },
    };
    await plugins.install([tooNewApi, tooNewFormat]);
    expect(stateOf(plugins, 'alice.future')).toMatchObject({
      state: 'incompatible',
      diagnostics: [{ code: 'api-too-new', params: { required: PLUGIN_API_LEVEL + 1 } }],
    });
    expect(stateOf(plugins, 'alice.format')).toMatchObject({
      state: 'incompatible',
      diagnostics: [{ code: 'format-too-new' }],
    });
    expect(load).not.toHaveBeenCalled();
  });

  test('第三方插件用 openatelier. 开头的 id：不装；出厂插件可以', async () => {
    const { plugins } = setUp();
    await plugins.install([
      testSourceOf({ id: 'openatelier.fake', inject: [], apply: doNothing }),
      testSourceOf({ id: 'openatelier.files', role: 'builtin', inject: [], apply: doNothing }),
    ]);
    expect(stateOf(plugins, 'openatelier.fake')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'reserved-namespace', params: { id: 'openatelier.fake' } }],
    });
    expect(stateOf(plugins, 'openatelier.files')?.state).toBe('running');
  });

  test('清单里的 id 跟交过来的对不上：清单写错', async () => {
    const { plugins } = setUp();
    await plugins.install([{ ...boardSource(), id: 'alice.elsewhere' }]);
    expect(stateOf(plugins, 'alice.elsewhere')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'invalid-manifest', params: { field: 'id' } }],
    });
  });

  test('要的服务本机还没有：等着；不认识的服务名另记一条', async () => {
    const { plugins } = setUp();
    await plugins.install([
      testSourceOf({
        id: 'alice.patient',
        inject: ['components', 'overlays', 'teleport'],
        apply: () => 0,
      }),
    ]);
    expect(stateOf(plugins, 'alice.patient')).toMatchObject({
      state: 'waiting',
      diagnostics: [
        { code: 'missing-service', params: { service: 'teleport' } },
        { code: 'waiting-for-service', params: { services: 'overlays' } },
      ],
    });
  });

  test('登记清单里没声明的组件：被拒，插件失败；声明了没登记的标出来', async () => {
    const { plugins, components } = setUp();
    const sneaky = testSourceOf({
      id: 'alice.board',
      inject: ['components'],
      components: [BOARD],
      apply: (ctx) => ctx.components.register(componentOf(OTHER)),
    });
    await plugins.install([sneaky]);
    expect(stateOf(plugins, 'alice.board')).toMatchObject({
      state: 'failed',
      diagnostics: [
        { code: 'apply-failed' },
        { code: 'undeclared-component', params: { kind: 'components', type: OTHER } },
      ],
    });
    expect(components.get(OTHER)).toBeUndefined();

    const lazy = testSourceOf({
      id: 'alice.lazy',
      inject: [],
      components: ['alice.lazy/never'],
      apply: () => undefined,
    });
    await plugins.install([lazy]);
    expect(stateOf(plugins, 'alice.lazy')?.diagnostics).toEqual([
      { code: 'declared-not-registered', params: { kind: 'components', type: 'alice.lazy/never' } },
    ]);
  });

  test('没变时 list 返回同一个数组，按 id 排；同一个 id 交两次报错', async () => {
    const { plugins } = setUp();
    await plugins.install([
      testSourceOf({ id: 'carol.b', inject: [], apply: doNothing }),
      testSourceOf({ id: 'alice.a', inject: [], apply: doNothing }),
    ]);
    expect(plugins.list().map((plugin) => plugin.id)).toEqual(['alice.a', 'carol.b']);
    expect(plugins.list()).toBe(plugins.list());
    await expect(
      plugins.install([testSourceOf({ id: 'alice.a', inject: [], apply: doNothing })]),
    ).rejects.toThrow('交给加载器两次');
  });

  test('declaring：按清单查出组件是哪个插件的，停用了也查得到', async () => {
    const { plugins } = setUp();
    await plugins.install([boardSource({ isDisabled: true })]);
    expect(plugins.declaring(BOARD)).toMatchObject({ id: 'alice.board', state: 'disabled' });
    expect(plugins.declaring('carol.x/y')).toBeUndefined();
  });
});

const ENGINE = 'openatelier.engine';
const SETTINGS = 'openatelier.settings';

// 只有 `plugins` 这一类、里面把这几个插件写成停用的配置：装插件前读它
function fakePluginsConfig(disabledIds: readonly string[]): ConfigStore {
  const written = Object.fromEntries(disabledIds.map((id) => [id, { enabled: false }]));
  return {
    get: (config) => resolveConfig(config, { plugins: written }),
    problems: () => [],
    watch: () => () => undefined,
    update: () => Promise.resolve(),
  };
}

describe('跟着本机 host 的插件表（需求 0111）', () => {
  test('页面装着的和只有 host 报的各一项：host 的报告原样放在 host 里，只有后台半的没有前端半的状态', async () => {
    const { plugins, host } = setUp();
    await plugins.install([boardSource()]);
    const engine = {
      ...testHostReport(ENGINE, 'running', 'system'),
      name: '引擎',
      version: '0.0.0-alpha',
      hasClient: false,
      hasHost: true,
    };
    const board = testHostReport('alice.board', 'running');
    host.report([engine, board]);
    expect(plugins.list().map((plugin) => plugin.id)).toEqual(['alice.board', ENGINE]);
    expect(stateOf(plugins, 'alice.board')).toMatchObject({
      state: 'running',
      clientState: 'running',
      host: board,
    });
    expect(stateOf(plugins, ENGINE)).toEqual({
      id: ENGINE,
      name: '引擎',
      version: '0.0.0-alpha',
      role: 'system',
      state: 'running',
      clientState: null,
      host: engine,
      diagnostics: [],
      declared: { components: [] },
      registered: {},
      inject: [],
    });
  });

  test('不另订 plugins.installed：假 host 上这条话题只有连接自己的那一份订阅', async () => {
    const { plugins, host } = setUp();
    await plugins.install([boardSource()]);
    host.report([testHostReport('alice.board', 'running')]);
    expect(host.peer.subscriptions('plugins.installed')).toHaveLength(1);
  });

  test('本机 host 的插件表变了，订阅者收到通知；host 没报表时列表只有页面装的', async () => {
    const { plugins, host } = setUp();
    await plugins.install([boardSource()]);
    expect(stateOf(plugins, 'alice.board')?.host).toBeNull();
    const listener = vi.fn<() => void>();
    plugins.subscribe(listener);
    host.report([testHostReport('alice.board', 'running')]);
    expect(listener).toHaveBeenCalled();
    expect(stateOf(plugins, 'alice.board')?.host).not.toBeNull();
  });

  test('host 报停用：前端半停下、登记撤掉；改报运行：重新起来', async () => {
    const { plugins, host, components, cardTypes } = setUp();
    await plugins.install([boardSource()]);
    expect(components.get(BOARD)).toBeDefined();

    host.report([testHostReport('alice.board', 'disabled')]);
    await plugins.whenReconciled();
    expect(stateOf(plugins, 'alice.board')).toMatchObject({
      state: 'disabled',
      clientState: 'disabled',
      registered: {},
    });
    expect(components.get(BOARD)).toBeUndefined();
    expect(cardTypes.get(BOARD)).toBeUndefined();

    host.report([testHostReport('alice.board', 'running')]);
    await plugins.whenReconciled();
    expect(stateOf(plugins, 'alice.board')?.state).toBe('running');
    expect(cardTypes.get(BOARD)).toBeDefined();
  });

  test('host 报安全模式：前端半停下，状态是 safe-mode', async () => {
    const { plugins, host, components } = setUp();
    await plugins.install([boardSource()]);
    host.report([testHostReport('alice.board', 'safe-mode')]);
    await plugins.whenReconciled();
    expect(stateOf(plugins, 'alice.board')).toMatchObject({
      state: 'safe-mode',
      clientState: 'disabled',
    });
    expect(components.get(BOARD)).toBeUndefined();
  });

  test.each(['failed', 'waiting', 'incompatible'])(
    'host 报 %s：前端半不动，合起来的状态取更差的那个',
    async (hostState) => {
      const { plugins, host, components } = setUp();
      await plugins.install([boardSource()]);
      host.report([testHostReport('alice.board', hostState)]);
      await plugins.whenReconciled();
      expect(components.get(BOARD)).toBeDefined();
      expect(stateOf(plugins, 'alice.board')).toMatchObject({
        state: hostState,
        clientState: 'running',
      });
    },
  );

  test('系统插件：host 就是报了停用，页面也不停它的前端半', async () => {
    const { plugins, host } = setUp();
    const applied = vi.fn<() => void>();
    await plugins.install([
      testSourceOf({ id: SETTINGS, role: 'system', inject: [], apply: applied }),
    ]);
    host.report([testHostReport(SETTINGS, 'disabled', 'system')]);
    await plugins.whenReconciled();
    expect(applied).toHaveBeenCalledOnce();
    expect(stateOf(plugins, SETTINGS)?.clientState).toBe('running');
  });

  test('host 报了不认识的状态：原样放在状态里，前端半不动', async () => {
    const { plugins, host, components } = setUp();
    await plugins.install([boardSource()]);
    host.report([testHostReport('alice.board', 'upgrading')]);
    await plugins.whenReconciled();
    expect(components.get(BOARD)).toBeDefined();
    expect(stateOf(plugins, 'alice.board')?.state).toBe('upgrading');
  });

  test('页面自己明确的失败不被 host 的运行盖过；两边读清单记的同一条诊断只留一条', async () => {
    const { plugins, host } = setUp();
    await plugins.install([
      testSourceOf({
        id: 'alice.broken',
        inject: [],
        apply: () => {
          throw new Error('前端半起不来');
        },
      }),
    ]);
    const unknown = { code: 'unknown-field', params: { field: 'x-extra' } };
    host.report([
      { ...testHostReport('alice.broken', 'running'), diagnostics: [unknown, unknown] },
    ]);
    const plugin = stateOf(plugins, 'alice.broken');
    expect(plugin).toMatchObject({ state: 'failed', clientState: 'failed' });
    expect(plugin?.diagnostics).toEqual([
      { code: 'apply-failed', params: { message: '前端半起不来' } },
      unknown,
    ]);
  });

  test('host 没报的插件用页面自己的默认：来源表里写了停用的一开始停着，host 报运行以后起来', async () => {
    const { plugins, host, components } = setUp();
    await plugins.install([boardSource({ isDisabled: true })]);
    expect(stateOf(plugins, 'alice.board')?.state).toBe('disabled');
    expect(components.get(BOARD)).toBeUndefined();
    host.report([testHostReport('alice.board', 'running')]);
    await plugins.whenReconciled();
    expect(components.get(BOARD)).toBeDefined();
  });

  test('装插件之前先读缓存的启用配置：写了停用的不起（系统插件除外），连上 host 以后以 host 为准', async () => {
    const root = new RootContext();
    const roster = new PluginRoster();
    const host = createTestLocalHost({ root });
    root.provide('config', fakePluginsConfig(['alice.board', SETTINGS]));
    const plugins = new InstalledPluginsService(root, { roster, app: TEST_APP });
    const components = new ComponentRegistryService(root, roster);
    const cardTypes = new CardTypeRegistryService(root, roster);
    const applied = vi.fn<() => void>();
    await plugins.install([
      boardSource(),
      testSourceOf({ id: SETTINGS, role: 'system', inject: [], apply: applied }),
    ]);
    expect(components.get(BOARD)).toBeUndefined();
    expect(stateOf(plugins, 'alice.board')?.state).toBe('disabled');
    expect(applied).toHaveBeenCalledOnce();
    host.report([testHostReport('alice.board', 'running')]);
    await plugins.whenReconciled();
    expect(components.get(BOARD)).toBeDefined();
    expect(cardTypes.get(BOARD)).toBeDefined();
  });

  test('setEnabled 经本机 host 的 plugins 服务，不自己改页面的状态；host 回的错原样抛出', async () => {
    const { plugins, host } = setUp();
    await plugins.install([boardSource()]);
    host.report([testHostReport('alice.board', 'running')]);
    const succeeded = plugins.setEnabled('alice.board', false);
    await settle();
    expect(host.peer.requests('plugins.setEnabled')[0]).toMatchObject({
      input: { id: 'alice.board', enabled: false },
    });
    host.peer.reply('plugins.setEnabled', { output: {} });
    await succeeded;
    expect(stateOf(plugins, 'alice.board')?.state).toBe('running');

    const refused = plugins.setEnabled(SETTINGS, false);
    await settle();
    host.peer.reply('plugins.setEnabled', {
      error: { code: 'CONFLICT', message: '系统插件不能停用' },
    });
    await expect(refused).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(refused).rejects.toBeInstanceOf(RemoteError);
  });

  test('host 说没有这个插件（NOT_FOUND）：原样抛出，页面的状态不动', async () => {
    const { plugins, host } = setUp();
    await plugins.install([boardSource()]);
    const missing = plugins.setEnabled('alice.board', false);
    await settle();
    host.peer.reply('plugins.setEnabled', {
      error: { code: 'NOT_FOUND', message: '这台 host 上没有插件 alice.board' },
    });
    await expect(missing).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(stateOf(plugins, 'alice.board')?.state).toBe('running');
  });

  test('没有连上本机 host 时，setEnabled 抛错；页面独有的插件仍能重新加载前端半', async () => {
    const root = new RootContext();
    const plugins = new InstalledPluginsService(root, {
      roster: new PluginRoster(),
      app: TEST_APP,
    });
    const applied = vi.fn<() => void>();
    await plugins.install([testSourceOf({ id: 'alice.solo', inject: [], apply: applied })]);
    await expect(plugins.setEnabled('alice.solo', false)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    await plugins.reload('alice.solo');
    expect(applied).toHaveBeenCalledTimes(2);
    await expect(plugins.reload('alice.nobody')).rejects.toThrow('没有插件');
  });

  test('reload：host 报了它就让 host 重起后台半，页面有它的前端半也重起', async () => {
    const { plugins, host } = setUp();
    const applied = vi.fn<() => void>();
    await plugins.install([testSourceOf({ id: 'alice.both', inject: [], apply: applied })]);
    host.report([testHostReport('alice.both', 'running')]);
    const reloading = plugins.reload('alice.both');
    await settle();
    expect(host.peer.requests('plugins.reload')[0]).toMatchObject({ input: { id: 'alice.both' } });
    host.peer.reply('plugins.reload', { output: {} });
    await reloading;
    expect(applied).toHaveBeenCalledTimes(2);
  });
});
