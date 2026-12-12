// 设置、外观的端到端连的测试 host（需求 0242、0252、0266）：要它的配置服务和配置夹具的配置分类，所以插件仓里再放现打包的
// config-toggle（它的 shared 声明配置分类 alice.config-toggle；前端部分也编在测试构建里）
import { test } from '@openatelier/testkit/e2e';
import { PLUGIN_SOURCES } from '@openatelier/testkit/node';

/** 现构建夹具、起 host 进程，机器忙时要十几秒。 */
const HOST_START_TIMEOUT_MS = 60_000;

/** 这个文件的用例：每条连的测试 host 再装上 config-toggle，时限放宽到够现打包。在文件顶上调一次。 */
export function setUpSettingsHost(): void {
  test.use({ testHostPlugins: [PLUGIN_SOURCES.configToggle] });
  test.describe.configure({ timeout: HOST_START_TIMEOUT_MS * 2 });
}
