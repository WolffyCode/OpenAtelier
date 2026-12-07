// 「插件」页签和停用、启用插件的端到端共用（需求 0111）：起一台读真实出厂清单、带示例第三方插件和两个有问题的第三方
// 插件的 host，手改 `config/plugins.json`，等页面上插件的状态跟上
import { expect, type Page } from '@playwright/test';
import { startHostProcess, type HostProcess } from '@openatelier/testkit/node';
import { writeConfigFile } from './config-files.ts';

// 不带内部引擎：起一次要好几秒，页面和 host 的插件表对得上就行
const PLUGINS_HOST_ENTRY = new URL(
  '../../../apps/host/src/testing/installed-plugins-host.ts',
  import.meta.url,
);
/** 示例卡片插件、示例设置页签插件：测试构建里页面装的两个第三方插件，这台 host 也报。 */
export const DEMO_CARDS_PLUGIN = 'alice.demo-cards';
export const DEMO_SETTINGS_PLUGIN = 'alice.demo-settings';
/** 要的插件接口级别比本机高的第三方插件。 */
export const FUTURE_PLUGIN = 'alice.future';
/** 后台半起不来的第三方插件，和它的后台半抛的错。 */
export const BROKEN_PLUGIN = { id: 'alice.broken', message: '示例：后台半起不来' };
/** 手改文件存盘后，host 报出新状态、页面跟上要等多久。 */
export const PLUGIN_STATE_WAIT = { timeout: 5000 };

/** {@link startPluginsHost} 的选项。 */
interface PluginsHostOptions {
  /** 按安全模式起（第三方插件一个都不起）。 */
  readonly isSafeMode?: boolean;
  /** 用这个数据目录（不给就用临时的、停的时候删）：先后起两台 host、看配置带不带过去时给。调用方自己收拾它。 */
  readonly home?: string;
}

/** 起这台 host。 */
export function startPluginsHost(options: PluginsHostOptions = {}): Promise<HostProcess> {
  const env = options.isSafeMode === true ? { OPENATELIER_SAFE_MODE: '1' } : {};
  return startHostProcess({
    entry: PLUGINS_HOST_ENTRY,
    env,
    ...(options.home === undefined ? {} : { home: options.home }),
  });
}

/** 像用户手改那样写 `config/plugins.json`：这几个插件停用，别的不写。 */
export function disablePluginsInFile(
  host: HostProcess,
  pluginIds: readonly string[],
): Promise<void> {
  const plugins = Object.fromEntries(pluginIds.map((id) => [id, { enabled: false }]));
  return writeConfigFile(host, 'plugins', JSON.stringify({ version: 1, plugins }));
}

/** 页面上这个插件现在的状态（`ctx.installedPlugins`）。 */
function pluginStateOf(page: Page, pluginId: string): Promise<string | undefined> {
  return page.evaluate(
    (id) => globalThis.openatelierTest?.plugins.list().find((plugin) => plugin.id === id)?.state,
    pluginId,
  );
}

/** 等页面上这个插件到了这个状态：host 的报告推过来、页面把前端半起停完。 */
export async function expectPluginState(
  page: Page,
  pluginId: string,
  state: string,
): Promise<void> {
  await expect.poll(() => pluginStateOf(page, pluginId), PLUGIN_STATE_WAIT).toBe(state);
}
