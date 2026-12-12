// 整次端到端运行打一次的界面系统插件包（需求 0266）：`globalSetup` 把仓库里带 `uiRole` 的系统插件用这次运行的测试钥匙打好，
// 连同这几个包的种子目录（需求 0283）经环境变量交给 worker；worker 里每台测试 host 都放进这些包、带上种子，页面的画布、侧边栏、
// 设置照真的路从本机 host 取，跟正式安装包一样：接假市场也不删它们，版本组要它们担的角色
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isPackedPlugin, packPluginFixture, type PackedPlugin } from './plugin-fixtures.ts';
import {
  shareSigningKeyWithWorkers,
  TEST_MARKET_APP_VERSION,
  TEST_SIGNING_KEY_PEM,
} from './test-signing.ts';

const runFile = promisify(execFile);

const REPOSITORY_PLUGINS = fileURLToPath(new URL('../../../../plugins/', import.meta.url));
/** 打包时用的版本号：跟 0265 的假界面系统插件一样按 beta 版本打。 */
const RUN_PACKAGE_VERSION = '0.1.0-beta';
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const WRITE_SEEDS_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/testing/write-seeds-fixture.ts', import.meta.url),
);
const KEY_FILE_MODE = 0o600;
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
 * 把打好的包写成一个种子目录（`scratch` 下的 `seeds/`），用这个进程的测试钥匙签，回种子目录。写法跟发版同一个函数，经
 * `write-seeds-fixture.ts` 子进程调（testkit 不能 import 脚本）。
 * @throws 写不了、签好的核不过时
 */
export async function writeTestSeeds(
  packages: readonly PackedPlugin[],
  scratch: string,
): Promise<string> {
  const listFile = join(scratch, 'seed-packages.json');
  const keyFile = join(scratch, 'seeds-signing-key.pem');
  const seedsDirectory = join(scratch, 'seeds');
  await writeFile(listFile, JSON.stringify(packages));
  await writeFile(keyFile, TEST_SIGNING_KEY_PEM, { mode: KEY_FILE_MODE });
  await runFile(
    process.execPath,
    [
      WRITE_SEEDS_SCRIPT,
      listFile,
      '--app',
      TEST_MARKET_APP_VERSION,
      '--sign-key-file',
      keyFile,
      '--out',
      seedsDirectory,
    ],
    { cwd: REPOSITORY_ROOT },
  );
  return seedsDirectory;
}

/** 这次运行开头打好的界面系统插件：包，和它们的种子目录（没有带 `uiRole` 的系统插件时没有种子）。 */
export interface UiSystemPluginsOfRun {
  readonly packages: readonly PackedPlugin[];
  readonly seedsDirectory: string | undefined;
}

/**
 * 端到端的 `globalSetup`：打一次包、写好它们的种子目录，把清单和签名钥匙交给之后起的 worker；回收尾函数，跑完删掉这些包（测试自己的
 * 临时目录）。
 * @throws 打包、写种子没过时
 */
export async function prepareUiSystemPluginsForRun(): Promise<() => Promise<void>> {
  const directory = await mkdtemp(join(tmpdir(), 'openatelier-e2e-ui-plugins-'));
  const removeDirectory = () => rm(directory, { recursive: true, force: true });
  try {
    const packages = await packUiSystemPlugins(directory);
    // 种子清单至少要有一个包才像安装包；一个都没有时 host 不带种子，跟开发版一样
    const seedsDirectory = packages.length === 0 ? null : await writeTestSeeds(packages, directory);
    const listFile = join(directory, PACKAGE_LIST_FILE);
    await writeFile(listFile, JSON.stringify({ packages, seedsDirectory }));
    process.env[PACKAGE_LIST_VARIABLE] = listFile;
  } catch (error) {
    // 打到一半没过：Playwright 不调收尾，已经打好的包在这里收掉
    await removeDirectory();
    throw error;
  }
  shareSigningKeyWithWorkers();
  return removeDirectory;
}

function isRunList(
  value: unknown,
): value is { readonly packages: readonly PackedPlugin[]; readonly seedsDirectory: string | null } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const packages: unknown = Reflect.get(value, 'packages');
  const seedsDirectory: unknown = Reflect.get(value, 'seedsDirectory');
  const hasPackages = Array.isArray(packages) && packages.every((item) => isPackedPlugin(item));
  return hasPackages && (seedsDirectory === null || typeof seedsDirectory === 'string');
}

/**
 * 这次运行开头打好的界面系统插件包和种子目录。
 * @throws 没经 `globalSetup` 打包时（端到端配置漏了它）
 */
export async function uiSystemPluginsOfRun(): Promise<UiSystemPluginsOfRun> {
  const listFile = process.env[PACKAGE_LIST_VARIABLE];
  if (listFile === undefined) {
    throw new Error(
      '这次运行没打界面系统插件的包：端到端配置要带 globalSetup（tests/e2e/global-setup.ts）',
    );
  }
  const run: unknown = JSON.parse(await readFile(listFile, 'utf8'));
  if (!isRunList(run)) {
    throw new Error(`界面系统插件的包清单不对：${listFile}`);
  }
  return { packages: run.packages, seedsDirectory: run.seedsDirectory ?? undefined };
}
