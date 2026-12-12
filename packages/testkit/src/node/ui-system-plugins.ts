// 整次端到端运行打一次的界面系统插件包（需求 0266）：`globalSetup` 把仓库里带 `uiRole` 的系统插件用这次运行的测试钥匙打好，
// 经环境变量交给 worker；worker 里每台测试 host 都放进这些包，页面的画布、侧边栏、设置照真的路从本机 host 取
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPackedPlugin, packPluginFixture, type PackedPlugin } from './plugin-fixtures.ts';
import { shareSigningKeyWithWorkers, TEST_SIGNING_KEY_PEM } from './test-signing.ts';

const REPOSITORY_PLUGINS = fileURLToPath(new URL('../../../../plugins/', import.meta.url));
/** 打包时用的版本号：跟 0265 的假界面系统插件一样按 beta 版本打。 */
const RUN_PACKAGE_VERSION = '0.1.0-beta';
const PACKAGE_LIST_FILE = 'ui-system-plugins.json';
/** 放这次运行那份包清单的环境变量：`globalSetup` 写，worker 读。 */
const PACKAGE_LIST_VARIABLE = 'OPENATELIER_E2E_UI_SYSTEM_PLUGINS';

async function isUiSystemPlugin(directory: string): Promise<boolean> {
  const manifestFile = join(directory, 'plugin.json');
  if (!existsSync(manifestFile)) {
    return false;
  }
  const manifest: unknown = JSON.parse(await readFile(manifestFile, 'utf8'));
  if (typeof manifest !== 'object' || manifest === null) {
    return false;
  }
  const isSystem = Reflect.get(manifest, 'kind') === 'system';
  return isSystem && typeof Reflect.get(manifest, 'uiRole') === 'string';
}

/** `root` 下每个 `kind: system`、带 `uiRole` 的插件目录。 */
async function uiSystemPluginsIn(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name));
  const checks = await Promise.all(directories.map((directory) => isUiSystemPlugin(directory)));
  return directories.filter((_, index) => checks[index] === true);
}

/**
 * 把 `root`（不给就是仓库的 `plugins/`）下带 `uiRole` 的系统插件用这个进程的测试钥匙打进 `outDirectory`，回打好的包。
 * @throws 打包、签名没过时
 */
export async function packUiSystemPlugins(
  outDirectory: string,
  root: string = REPOSITORY_PLUGINS,
): Promise<readonly PackedPlugin[]> {
  const packed: PackedPlugin[] = [];
  for (const source of await uiSystemPluginsIn(root)) {
    packed.push(
      await packPluginFixture({
        source,
        version: RUN_PACKAGE_VERSION,
        outDirectory,
        signingKeyPem: TEST_SIGNING_KEY_PEM,
      }),
    );
  }
  return packed;
}

/**
 * 端到端的 `globalSetup`：打一次包，把包清单和签名钥匙交给之后起的 worker；回收尾函数，跑完删掉这些包（测试自己的临时目录）。
 * @throws 打包没过时
 */
export async function prepareUiSystemPluginsForRun(): Promise<() => Promise<void>> {
  const directory = await mkdtemp(join(tmpdir(), 'openatelier-e2e-ui-plugins-'));
  const removeDirectory = () => rm(directory, { recursive: true, force: true });
  try {
    const packed = await packUiSystemPlugins(directory);
    const listFile = join(directory, PACKAGE_LIST_FILE);
    await writeFile(listFile, JSON.stringify(packed));
    process.env[PACKAGE_LIST_VARIABLE] = listFile;
  } catch (error) {
    // 打到一半没过：Playwright 不调收尾，已经打好的包在这里收掉
    await removeDirectory();
    throw error;
  }
  shareSigningKeyWithWorkers();
  return removeDirectory;
}

function isPackedList(value: unknown): value is readonly PackedPlugin[] {
  return Array.isArray(value) && value.every((item) => isPackedPlugin(item));
}

/**
 * 这次运行开头打好的界面系统插件包。
 * @throws 没经 `globalSetup` 打包时（端到端配置漏了它）
 */
export async function uiSystemPluginsOfRun(): Promise<readonly PackedPlugin[]> {
  const listFile = process.env[PACKAGE_LIST_VARIABLE];
  if (listFile === undefined) {
    throw new Error(
      '这次运行没打界面系统插件的包：端到端配置要带 globalSetup（tests/e2e/global-setup.ts）',
    );
  }
  const packed: unknown = JSON.parse(await readFile(listFile, 'utf8'));
  if (!isPackedList(packed)) {
    throw new Error(`界面系统插件的包清单不对：${listFile}`);
  }
  return packed;
}
