// 「插件」页签的端到端用的 host 进程入口（需求 0111）：读仓库的出厂清单，去掉内部引擎、换成假对话；再装页面测试构建里
// 的三个示例第三方插件（示例卡片、示例设置、后台计数），和两个故意有问题的第三方插件（后台半 apply 抛错、要的插件接口级别比本机高）。
// 页面的出厂表、示例表里的插件，这台 host 都报，状态才对得上
import { fileURLToPath } from 'node:url';
import {
  readPluginCandidates,
  readPluginDirectory,
  type PluginCandidate,
} from '@openatelier/host-core';
import { PLUGIN_API_LEVEL, PLUGIN_MANIFEST_FORMAT, readPluginManifest } from '@openatelier/sdk';
import { runHostProcess } from '../run-host.ts';
import { fakeAgentsCandidate } from './fake-agents-candidate.ts';
import { brokenCandidate, DEMO_BACKEND_DIRECTORY } from './plugin-lab.ts';
import { testCandidate } from './test-candidates.ts';

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const PLUGINS_ROOT = fileURLToPath(new URL('plugins/', REPOSITORY_ROOT));
const BUNDLED_FILE = fileURLToPath(new URL('plugins/bundled.json', REPOSITORY_ROOT));
const FIXTURES_ROOT = new URL('tests/fixtures/plugins/', REPOSITORY_ROOT);
const ENGINE_ID = 'openatelier.engine';
const EXAMPLE_PLUGIN_DIRECTORIES = ['test-cards', 'demo-settings'];

// 要的插件接口级别比本机高的第三方插件
const FUTURE_PLUGIN_ID = 'alice.future';

// 清单读得出、要第 N+1 级：host 把它标成不兼容，诊断写明要第几级、本机第几级
function futureCandidate(): PluginCandidate {
  const candidate = testCandidate({ id: FUTURE_PLUGIN_ID, name: '未来的插件', module: undefined });
  const reading = readPluginManifest({
    formatVersion: PLUGIN_MANIFEST_FORMAT,
    id: FUTURE_PLUGIN_ID,
    version: '0.0.0',
    name: '未来的插件',
    engines: { api: PLUGIN_API_LEVEL + 1 },
  });
  return { ...candidate, reading };
}

await runHostProcess(async () => {
  const bundled = await readPluginCandidates({
    bundledFile: BUNDLED_FILE,
    pluginsRoot: PLUGINS_ROOT,
  });
  const examples = await Promise.all([
    ...EXAMPLE_PLUGIN_DIRECTORIES.map((name) =>
      readPluginDirectory(fileURLToPath(new URL(`${name}/`, FIXTURES_ROOT))),
    ),
    readPluginDirectory(DEMO_BACKEND_DIRECTORY),
  ]);
  return [
    ...bundled.filter((candidate) => candidate.id !== ENGINE_ID),
    fakeAgentsCandidate,
    ...examples,
    brokenCandidate,
    futureCandidate(),
  ];
});
