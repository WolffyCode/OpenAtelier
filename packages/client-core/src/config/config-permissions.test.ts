import {
  appearanceConfig,
  defineComponent,
  defineConfig,
  defineModel,
  generalConfig,
  keybindingsConfig,
  z,
  type Context,
} from '@openatelier/sdk';
import type { PluginKind } from '@openatelier/protocol';
import { afterEach, expect, test } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT } from '../hosts/testing.ts';
import { createModelInstance } from '../models/model-instance.ts';
import { PluginTable } from '../plugins/plugin-table.ts';
import { startTestPlugin } from '../plugins/testing.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import { ConfigService } from './config-service.ts';

const OWN = defineConfig({
  category: 'alice.settings',
  scope: 'device',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});
const OTHER = defineConfig({
  category: 'bob.settings',
  scope: 'device',
  version: 1,
  schema: z.object({}),
});
const roots: Context[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => root.fiber.dispose()));
});

async function setup(kind: PluginKind) {
  const testHosts = createTestHosts({ endpoint: { ...TEST_ENDPOINT, isLocal: true } });
  const { root } = testHosts;
  roots.push(root);
  const pluginTable = new PluginTable();
  const config = new ConfigService(root, {
    hosts: testHosts.hosts,
    pluginTable,
    cache: { read: () => undefined, write: () => undefined },
  });
  const registry = new ComponentRegistryService(root, pluginTable);
  const model = defineModel({
    type: `${OWN.category}/settings`,
    params: z.object({}),
    commands: {},
    create(ctx: Context, _params: Record<string, never>) {
      expect(ctx.config.get(OWN)).toEqual({ isOn: false });
      expect(() => ctx.config.get(OTHER)).toThrow('不能读取');
      return { state: {}, commands: {} };
    },
  });
  const pluginContext = await startTestPlugin(root, pluginTable, {
    id: OWN.category,
    kind,
    inject: ['config', 'components'],
    components: [model.type],
    apply(ctx) {
      ctx.components.register(
        defineComponent({
          model,
          views: { web: { platform: 'web' } },
          tab: { title: () => '设置', icon: () => 'house', isDirty: () => false },
        }),
      );
    },
  });
  const component = registry.get(model.type);
  if (component === undefined) {
    throw new Error('插件没登记');
  }
  const instance = await createModelInstance({
    parent: root,
    id: 'settings-instance',
    definition: model,
    params: {},
    prepareContext: (context) => pluginTable.adopt(context, component.id),
  });
  return { ...testHosts, config, pluginContext, modelContext: instance.context };
}

test.each(['system', 'official', 'personal'] as const)(
  '%s 插件和外壳创建的模型都不能读取或修改别人的配置',
  async (kind) => {
    const { pluginContext, modelContext, peer } = await setup(kind);
    for (const ctx of [pluginContext, modelContext]) {
      expect(ctx.config.get(generalConfig)).toEqual({ startup: 'last-canvas' });
      expect(ctx.config.get(OWN)).toEqual({ isOn: false });
      for (const read of [
        () => ctx.config.get(OTHER),
        () => ctx.config.problems(OTHER),
        () => ctx.config.watch(OTHER, () => undefined),
      ]) {
        expect(read).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
      }
      await expect(ctx.config.update(OTHER, [])).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    }
    expect(peer.requests('openatelier.shell/config.update')).toHaveLength(0);
  },
);

const CORE_SETTINGS = [
  [generalConfig, 'language'],
  [keybindingsConfig, 'overrides'],
  [appearanceConfig, 'theme'],
] as const;

test('system 模型能写通用、快捷键和外观配置', async () => {
  const { modelContext, peer } = await setup('system');
  peer.accept();
  for (const [config, key] of CORE_SETTINGS) {
    const writing = modelContext.config.update(config, [{ op: 'remove', path: [key] }]);
    await settle();
    expect(peer.requests('openatelier.shell/config.update')).toHaveLength(1);
    peer.reply('openatelier.shell/config.update', { output: {} });
    await expect(writing).resolves.toBeUndefined();
  }
});

test.each(['official', 'personal'] as const)('%s 模型写核心配置被拒，不发请求', async (kind) => {
  const { modelContext, peer } = await setup(kind);
  peer.accept();
  for (const [config, key] of CORE_SETTINGS) {
    await expect(
      modelContext.config.update(config, [{ op: 'remove', path: [key] }]),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  }
  expect(peer.requests('openatelier.shell/config.update')).toHaveLength(0);
});
