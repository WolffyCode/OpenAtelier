import type { Context, PluginRole } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { TEST_APP } from './app-info.ts';
import { InstalledPluginsService, type PluginSource } from './installed-plugins-service.ts';
import { PluginRoster } from './plugin-roster.ts';

/** 测试里要装的一个插件：id、角色（不写是第三方）、要等的服务、清单里声明的组件、入口。 */
export interface TestPluginSpec {
  readonly id: string;
  readonly role?: PluginRole;
  readonly inject: readonly string[];
  readonly components?: readonly string[];
  readonly apply: (ctx: Context) => unknown;
}

/** 照这个插件造一份最小的清单原文：测试里装一个没有 `plugin.json` 的假插件时用。 */
export function testManifestOf(
  id: string,
  components: readonly string[] = [],
): Record<string, unknown> {
  return {
    formatVersion: 1,
    id,
    version: '0.0.0',
    name: id,
    engines: { api: 1 },
    contributes: { components: components.map((type) => ({ type })) },
  };
}

/** 造一份插件来源，交给加载器装。只给 client-core 自己的测试用。 */
export function testSourceOf(spec: TestPluginSpec): PluginSource {
  const module = { inject: spec.inject, apply: spec.apply };
  return {
    id: spec.id,
    role: spec.role ?? 'third-party',
    manifest: testManifestOf(spec.id, spec.components),
    load: () => Promise.resolve(module),
  };
}

/** 一个只有身份表和加载器的根上下文：登记表由调用方建，构造时把 `roster` 交给它们。 */
export function createTestPlugins() {
  const root = new RootContext();
  const roster = new PluginRoster();
  const plugins = new InstalledPluginsService(root, { roster, app: TEST_APP });
  const install = async (spec: TestPluginSpec): Promise<() => Promise<void>> => {
    await plugins.install([testSourceOf(spec)]);
    return () => plugins.setEnabled(spec.id, false);
  };
  return { root, roster, plugins, install };
}
