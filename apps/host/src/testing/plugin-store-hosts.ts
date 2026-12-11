// 〔服务〕层契约测试共用（需求 0250、0252、0254）：插件现打成包（系统插件、市场来的插件签上测试钥匙），直接放进临时数据目录的
// 插件仓（不走「装」），或者发到 testkit 的假插件市场上让 host 去装；在上面起真实的 host 进程（入口 example-host.ts）。临时目录、
// 假市场和进程都在这条测试结束时收掉。
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedFileOf } from '@openatelier/host-core/place-package';
import {
  packPluginFixture,
  removePluginHome,
  startHostProcess,
  startPluginMarket as startTestkitMarket,
  TEST_SIGNING_KEY_PEM,
  testTrustEnvironmentOf,
  type HostProcess,
  type PluginMarket,
  type PluginOverlay,
} from '@openatelier/testkit/node';
import { onTestFinished } from 'vitest';

const ENTRY = new URL('example-host.ts', import.meta.url);

/**
 * 这条测试用的临时目录：`home` 是数据目录（名字带中文和空格），`packages` 放现打的包。测试结束时删掉。
 */
export async function scratchPluginHome(): Promise<{ home: string; packages: string }> {
  const root = await mkdtemp(join(tmpdir(), 'oa-plugin-store-'));
  onTestFinished(() => removePluginHome(root));
  // 插件仓不替人建数据目录
  const home = join(root, '数据 目录');
  await mkdir(home);
  return { home, packages: join(root, 'packages') };
}

/**
 * 同一份源码按这个版本号（可选盖上覆盖）现打一个包，放在 `packages/<版本号>/` 下，回包的路径。`isSigned` 时签上测试钥匙
 * （系统插件、市场来的插件要）；不签的跟本地导入的个人插件一样。
 */
export async function packPlugin(
  packages: string,
  build: {
    readonly source: string;
    readonly version: string;
    readonly overlay?: PluginOverlay;
    readonly isSigned: boolean;
  },
): Promise<string> {
  const { isSigned, ...fixture } = build;
  const packed = await packPluginFixture({
    ...fixture,
    outDirectory: join(packages, build.version),
    ...(isSigned ? { signingKeyPem: TEST_SIGNING_KEY_PEM } : {}),
  });
  return packed.file;
}

/**
 * 在这个数据目录上起真实的 host 进程，认测试钥匙签的系统插件；测试结束时停掉。给了 `market`（{@link startPluginMarket}）就按
 * beta 版本起、总清单从那个假 GitHub 拉。
 * @throws {HostStartError} 没打 READY 就退出时
 */
export async function startPluginStoreHost(
  home: string,
  market?: Pick<PluginMarket, 'baseUrl'>,
): Promise<HostProcess> {
  const host = await startHostProcess({
    entry: ENTRY,
    home,
    env: testTrustEnvironmentOf(market),
  });
  onTestFinished(async () => {
    await host.stop();
  });
  return host;
}

/** 插件仓的 `installed.json` 里测试要看的几项。 */
export interface InstalledRecord {
  readonly plugins: Readonly<
    Record<
      string,
      {
        readonly current: { readonly version: string; readonly isProven: boolean };
        readonly isEnabled: boolean;
        readonly trial?: unknown;
        readonly skipped?: string;
        readonly fallback?: unknown;
        readonly problem?: unknown;
      }
    >
  >;
}

/** 读 `home` 的插件仓的 `installed.json`。 */
export async function installedIn(home: string): Promise<InstalledRecord> {
  const parsed: InstalledRecord = JSON.parse(await readFile(installedFileOf(home), 'utf8'));
  return parsed;
}

/** 起一个假插件市场（testkit 的那一份），这条测试结束时关掉。 */
export async function startPluginMarket(): Promise<PluginMarket> {
  const market = await startTestkitMarket();
  onTestFinished(() => market.close());
  return market;
}
