import {
  defineCardType,
  defineComponent,
  defineModel,
  PLUGIN_API_LEVEL,
  PLUGIN_MANIFEST_FORMAT,
  z,
  type Context,
  type PluginSelf,
} from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import type { PluginSource } from './installed-plugins-service.ts';
import { createTestPlugins, testManifestOf, testSourceOf } from './testing.ts';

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
    const { plugins } = setUp();
    await plugins.install([
      boardSource({ manifest: { ...testManifestOf('alice.board', [BOARD]), contract: 3 } }),
      testSourceOf({ id: 'bob.no-contract', inject: [], apply: doNothing }),
      { ...testSourceOf({ id: 'carol.invalid', inject: [], apply: doNothing }), manifest: {} },
    ]);
    expect(stateOf(plugins, 'alice.board')?.contract).toBe(3);
    expect(stateOf(plugins, 'bob.no-contract')?.contract).toBeUndefined();
    expect(stateOf(plugins, 'carol.invalid')?.contract).toBeUndefined();
    await plugins.setEnabled('alice.board', false);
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
        role: 'third-party',
        state: 'running',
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
        inject: ['components', 'fs', 'teleport'],
        apply: () => 0,
      }),
    ]);
    expect(stateOf(plugins, 'alice.patient')).toMatchObject({
      state: 'waiting',
      diagnostics: [
        { code: 'missing-service', params: { service: 'teleport' } },
        { code: 'waiting-for-service', params: { services: 'fs' } },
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

  test('停用：登记都撤掉；启用：重新起来；一开始就停用的等启用再起；状态变了通知', async () => {
    const { plugins, components, cardTypes } = setUp();
    const listener = vi.fn<() => void>();
    plugins.subscribe(listener);
    await plugins.install([boardSource({ isDisabled: true })]);
    expect(stateOf(plugins, 'alice.board')?.state).toBe('disabled');
    expect(components.get(BOARD)).toBeUndefined();

    await plugins.setEnabled('alice.board', true);
    expect(stateOf(plugins, 'alice.board')?.state).toBe('running');
    expect(cardTypes.get(BOARD)).toBeDefined();

    await plugins.setEnabled('alice.board', false);
    expect(stateOf(plugins, 'alice.board')).toMatchObject({ state: 'disabled', registered: {} });
    expect(components.get(BOARD)).toBeUndefined();
    expect(cardTypes.get(BOARD)).toBeUndefined();
    expect(listener).toHaveBeenCalled();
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
