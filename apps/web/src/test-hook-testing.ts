import {
  PluginRoster,
  ConfigService,
  createClientRoot,
  createMemoryPage,
  createTestLocalHost,
  createTestPageLoader,
  startWorkbench,
  TEST_APP,
} from '@openatelier/client-core';
import * as cardFixture from '@openatelier/plugin-test-cards';
import cardsManifest from '@openatelier/plugin-test-cards/plugin.json' with { type: 'json' };
import {
  defineCardType,
  defineComponent,
  defineModel,
  hostIdSchema,
  sourceManifestSchema,
  z,
  type Context,
} from '@openatelier/sdk';
import {
  createFakeFileService,
  createMemoryState,
  createRecordingClipboard,
  installTestPlugins,
  type TestPlugin,
  type TestPluginModule,
} from '@openatelier/testkit';
import { createStorageFaults } from './storage/test-storage.ts';
import { installTestHook } from './test-hook.ts';

// 测试钩子的单测共用的搭法（需求 0242）：真的工作台，经页面加载器装上卡片夹具，挂上测试钩子

export const TALLY = 'openatelier.test/tally';
export const HOST_ID = hostIdSchema.parse('host-test');
export const HOME = '/data/tester';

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

/** 照夹具的第 2 版源清单装：id、静态登记的组件取清单里写的。 */
export function fixturePluginOf(
  rawManifest: unknown,
  module: TestPluginModule,
  kind?: TestPlugin['kind'],
): TestPlugin {
  const manifest = sourceManifestSchema.parse(rawManifest);
  const components = (manifest.contributes?.components ?? []).map(({ type }) => type);
  return { id: manifest.id, components, module, ...(kind === undefined ? {} : { kind }) };
}

/**
 * 起工作台、登记累加器卡片、装上卡片夹具和 `plugins`，挂上测试钩子。文件服务是假的（家目录下有一个目录），插件状态在
 * 内存里，系统剪贴板只记下写了什么。
 * @throws 有插件没起来、测试钩子没挂上时
 */
export async function setUpTestHook(plugins: readonly TestPlugin[] = []) {
  const root = createClientRoot();
  const roster = new PluginRoster();
  // 假本机 host 的 ctx.hosts 顺带提供的 ctx.fs 隔开，根上的 ctx.fs 换成下面的假文件服务
  const localHost = createTestLocalHost({ root: root.isolate('fs') });
  const pages = createTestPageLoader({ root, roster, host: localHost });
  const runtime = await startWorkbench({
    roster,
    root,
    firstCanvas: { name: '画布 1', icon: 'square' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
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
  const config = new ConfigService(root, {
    hosts: localHost.hosts,
    roster: runtime.roster,
    cache: { read: () => undefined, write: () => undefined },
  });
  const files = createFakeFileService({
    hostId: HOST_ID,
    home: HOME,
    entries: { [`${HOME}/Developer/liwa`]: 'dir' },
  });
  root.provide('fs', files.proxy);
  root.provide('state', createMemoryState());
  root.provide('clipboard', createRecordingClipboard().clipboard);
  await installTestPlugins({ ...pages, host: localHost }, [
    fixturePluginOf(cardsManifest, cardFixture),
    ...plugins,
  ]);
  installTestHook(runtime, {
    logs: (type) => (type === 'error' ? ['某个错误'] : ['某个警告']),
    faults: createStorageFaults(),
    databaseName: 'openatelier-test-hook',
    hosts: localHost.hosts,
    filePicker: runtime.filePicker,
  });
  const hook = globalThis.openatelierTest;
  if (hook === undefined) {
    throw new Error('测试钩子没挂上');
  }
  return { runtime, hook, config, localHost };
}
