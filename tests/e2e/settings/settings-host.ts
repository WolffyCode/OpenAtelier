// 设置、外观的端到端起的 host（需求 0242、0252）：要它的配置服务和配置夹具的配置分类，所以插件仓里放着现打包的 config-toggle
// （它的 shared 声明配置分类 alice.config-toggle；前端部分也编在测试构建里）
import { PLUGIN_SOURCES, startHostWithPlugins, type HostProcess } from '@openatelier/testkit/node';

// 只挂示例服务的测试入口：插件都从插件仓读
const SETTINGS_HOST_ENTRY = new URL(
  '../../../apps/host/src/testing/example-host.ts',
  import.meta.url,
);
/** 现构建夹具、起 host 进程，机器忙时要十几秒。 */
export const HOST_START_TIMEOUT_MS = 60_000;

/** 起这台 host；停的时候连数据目录一起删。 */
export function startSettingsHost(): Promise<HostProcess> {
  return startHostWithPlugins({
    entry: SETTINGS_HOST_ENTRY,
    plugins: [PLUGIN_SOURCES.configToggle],
  });
}
