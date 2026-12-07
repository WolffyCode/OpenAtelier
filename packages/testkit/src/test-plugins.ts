import type { InstalledPluginsService, PluginSource } from '@openatelier/client-core';
import type { Context, PluginRole } from '@openatelier/sdk';

/** 插件的入口模块：要等的服务和入口。插件包的入口文件导出的就是这两样。 */
export interface TestPluginModule {
  readonly inject?: readonly string[];
  apply(ctx: Context): void;
}

/** 测试里装的一个插件：清单（`plugin.json` 的内容）、入口模块、角色（不写是第三方）。 */
export interface TestPlugin {
  readonly manifest: unknown;
  readonly module: TestPluginModule;
  readonly role?: PluginRole;
}

function idOf(manifest: unknown): string {
  const id: unknown =
    typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'id') : undefined;
  if (typeof id !== 'string') {
    throw new TypeError('清单里要有 id');
  }
  return id;
}

/**
 * 经加载器把这几个插件装上（跟页面上一样：按清单起名、挂身份），等它们的 `apply` 跑完（需求 0106）；返回它们的 id。
 * @throws 有插件没起来时（清单写错、`apply` 抛错、等不到服务），带上它的诊断
 */
export async function installTestPlugins(
  loader: InstalledPluginsService,
  plugins: readonly TestPlugin[],
): Promise<readonly string[]> {
  const sources: PluginSource[] = plugins.map((plugin) => ({
    id: idOf(plugin.manifest),
    role: plugin.role ?? 'third-party',
    manifest: plugin.manifest,
    load: () => Promise.resolve(plugin.module),
  }));
  await loader.install(sources);
  const ids = sources.map((source) => source.id);
  const notRunning = loader
    .list()
    .filter((each) => ids.includes(each.id) && each.state !== 'running');
  if (notRunning.length > 0) {
    throw new Error(`插件没起来：${JSON.stringify(notRunning)}`);
  }
  return ids;
}
