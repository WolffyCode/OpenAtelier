import {
  PluginTable,
  ConfigService,
  createClientRoot,
  createPluginTestApis,
  createMemoryPage,
  startWorkbench,
} from '@openatelier/client-core';
import {
  createTestLocalHost,
  createTestPageLoader,
  TEST_APP,
} from '@openatelier/client-core/testing';
import * as configFixture from '@openatelier/plugin-config-toggle';
import configManifest from '@openatelier/plugin-config-toggle/plugin.json' with { type: 'json' };
import * as cardFixture from '@openatelier/plugin-test-cards';
import cardsManifest from '@openatelier/plugin-test-cards/plugin.json' with { type: 'json' };
import {
  defineCardType,
  defineComponent,
  defineModel,
  sourceManifestSchema,
  z,
  type Context,
} from '@openatelier/sdk';
import {
  createMemoryState,
  createRecordingClipboard,
  installTestPlugins,
  type TestPlugin,
  type TestPluginModule,
} from '@openatelier/testkit';
import { createStorageFaults } from './storage/test-storage.ts';
import { installTestHook } from './test-hook.ts';

// 测试钩子的单测共用的搭法（需求 0242、0252）：真的工作台，经页面加载器装上卡片夹具和配置夹具，挂上测试钩子

export const TALLY = 'openatelier.test/tally';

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

/** 照夹具的第 2 版源清单装：id、静态登记的组件和卡片种类取清单里写的。 */
function fixturePluginOf(rawManifest: unknown, module: TestPluginModule): TestPlugin {
  const manifest = sourceManifestSchema.parse(rawManifest);
  const components = (manifest.contributes?.components ?? []).map(({ type }) => type);
  const cardTypes = manifest.contributes?.cardTypes ?? [];
  return { id: manifest.id, components, cardTypes, module };
}

/**
 * 起工作台、登记累加器卡片、装上卡片夹具和 `plugins`，挂上测试钩子。插件状态在内存里，系统剪贴板只记下写了什么。
 * @throws 有插件没起来、测试钩子没挂上时
 */
export async function setUpTestHook(plugins: readonly TestPlugin[] = []) {
  const root = createClientRoot();
  const pluginTable = new PluginTable();
  const localHost = createTestLocalHost({ root });
  const pluginTestApis = createPluginTestApis();
  const pages = createTestPageLoader({
    root,
    pluginTable,
    host: localHost,
    testing: pluginTestApis,
  });
  const runtime = await startWorkbench({
    pluginTable,
    root,
    firstCanvas: { name: '画布 1', icon: 'square' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
  });
  const tab = { title: () => '累加器', icon: () => 'checks', isDirty: () => false };
  runtime.components.register(
    defineComponent({ model: tallyModel, views: { web: { platform: 'web' } }, tab }),
  );
  runtime.cardTypes.register(
    defineCardType({
      id: TALLY,
      title: '累加器',
      icon: 'checks',
      color: 'blue',
      defaultSize: { w: 5, h: 5 },
      component: TALLY,
    }),
  );
  const config = new ConfigService(root, {
    hosts: localHost.hosts,
    pluginTable: runtime.pluginTable,
    cache: { read: () => undefined, write: () => undefined },
  });
  root.provide('state', createMemoryState());
  root.provide('clipboard', createRecordingClipboard().clipboard);
  await installTestPlugins({ ...pages, host: localHost }, [
    fixturePluginOf(cardsManifest, cardFixture),
    fixturePluginOf(configManifest, configFixture),
    ...plugins,
  ]);
  installTestHook(runtime, {
    logs: (type) => (type === 'error' ? ['某个错误'] : ['某个警告']),
    faults: createStorageFaults(),
    databaseName: 'openatelier-test-hook',
    hosts: localHost.hosts,
    pluginTestApis,
  });
  const hook = globalThis.openatelierTest;
  if (hook === undefined) {
    throw new Error('测试钩子没挂上');
  }
  return { runtime, hook, config, localHost };
}
