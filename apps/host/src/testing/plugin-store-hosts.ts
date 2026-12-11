// 〔服务〕层契约测试共用（需求 0250、0252、0254）：插件现打成包（系统插件、市场来的插件签上测试钥匙），直接放进临时数据目录的
// 插件仓（不走「装」），或者发到假 GitHub 上让 host 去装；在上面起真实的 host 进程（入口 example-host.ts）。临时目录、假 GitHub
// 和进程都在这条测试结束时收掉。
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { installedFileOf } from '@openatelier/host-core/place-package';
import { rawPublicKeyOf, signIndex } from '@openatelier/host-core/release-signing';
import {
  pluginEntrySchema,
  RELEASE_REPOSITORY,
  type PluginEntry,
  type ReleaseIndex,
} from '@openatelier/protocol';
import {
  packPluginFixture,
  removePluginHome,
  startFakeGitHubReleases,
  startHostProcess,
  type HostProcess,
  type PluginOverlay,
} from '@openatelier/testkit/node';
import { onTestFinished } from 'vitest';
import { z } from 'zod';

const runFile = promisify(execFile);

const ENTRY = new URL('example-host.ts', import.meta.url);
// 条目照流水线的做法用仓库里的脚本现生成（测试不能 import 脚本，起子进程跑）
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const PLUGIN_ENTRY_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/plugin-entry.ts', import.meta.url),
);
/** 测试里市场上的插件都按这个最低软件版本发，host 用 {@link MARKET_APP_VERSION}。 */
const MARKET_MIN_APP = '0.0.1-beta';
/** 测 host 装、更新插件时的软件版本：beta 通道，共用检查才会拉总清单。 */
const MARKET_APP_VERSION = '0.1.0-beta';
const PUBLISHED_AT = '2026-12-11T00:00:00.000Z';

// SHA-1 指纹是 40 个十六进制字符
const SHA1_HEX_LENGTH = 40;
const signingKey = generateKeyPairSync('ed25519').privateKey;
const SIGNING_KEY_PEM = signingKey.export({ type: 'pkcs8', format: 'pem' }).toString();
// 系统插件要我们的签名才加载：host 认的公钥跟软件更新同一把，经主进程交来的更新上下文给（alpha 通道照样不查更新）
function updateContextOf(baseUrl: string): string {
  return JSON.stringify({
    indexPublicKey: rawPublicKeyOf(signingKey),
    certificateSha1: '0'.repeat(SHA1_HEX_LENGTH),
    baseUrl,
    appBundle: '/Applications/OpenAtelier 测试.app',
    appName: 'OpenAtelier',
    bundleId: 'com.openatelier.test',
  });
}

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
    ...(isSigned ? { signingKeyPem: SIGNING_KEY_PEM } : {}),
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
  const baseUrl = market?.baseUrl ?? 'http://127.0.0.1:9';
  const host = await startHostProcess({
    entry: ENTRY,
    home,
    env: {
      OPENATELIER_UPDATE_CONTEXT: updateContextOf(baseUrl),
      ...(market === undefined ? {} : { OPENATELIER_APP_VERSION: MARKET_APP_VERSION }),
    },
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

/**
 * 发到假市场的一个包。`minApp`、`changes` 是流水线另算的（按软件 release、git 记录），测试里按需直接给。
 */
interface PublishedPackage {
  readonly id: string;
  readonly file: string;
  readonly minApp?: string;
  readonly changes?: PluginEntry['changes'];
}

/** 假 GitHub 上的插件市场：发一批包（连同总清单），撤回。 */
export interface PluginMarket {
  readonly baseUrl: string;
  /**
   * 把这几个包发上去（每个一条预发布 release，附件就是包），再发一份新的总清单：之前发过的照留，同一个插件换成这一版。
   * `withdrawn` 写进顶层的撤回记录。
   */
  publish(
    packages: readonly PublishedPackage[],
    withdrawn?: ReleaseIndex['withdrawn']['plugins'],
  ): Promise<void>;
  /** 删掉这个插件现在这一版的 release（包下不下来了），总清单照旧。 */
  dropPackage(id: string): void;
}

// 照流水线：现在的总清单写进临时文件，跑 plugin-entry 生成这个包的条目（requires.plugins 按总清单推），再补 minApp
async function entryOf(
  published: PublishedPackage,
  index: ReleaseIndex,
  scratch: string,
): Promise<PluginEntry> {
  const { file } = published;
  const indexFile = join(scratch, `index-${String(index.sequence)}.json`);
  await writeFile(indexFile, JSON.stringify(index));
  const { stdout } = await runFile(
    process.execPath,
    [PLUGIN_ENTRY_SCRIPT, file, '--index', indexFile, '--published-at', PUBLISHED_AT],
    { cwd: REPOSITORY_ROOT },
  );
  const line = stdout.trim().split('\n').at(-1) ?? '';
  const draft = z.record(z.string(), z.unknown()).parse(JSON.parse(line));
  return pluginEntrySchema.parse({
    ...draft,
    minApp: published.minApp ?? MARKET_MIN_APP,
    ...(published.changes === undefined ? {} : { changes: published.changes }),
  });
}

/** 起一个假 GitHub 当插件市场，总清单用测试钥匙签；测试结束时关掉。 */
export async function startPluginMarket(): Promise<PluginMarket> {
  const fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
  const scratch = await mkdtemp(join(tmpdir(), 'oa-plugin-market-'));
  onTestFinished(async () => {
    await fake.close();
    await removePluginHome(scratch);
  });
  let index: ReleaseIndex = {
    format: 1,
    sequence: 1,
    generatedAt: PUBLISHED_AT,
    repository: RELEASE_REPOSITORY,
    app: { beta: null, release: null },
    plugins: {},
    withdrawn: { app: [], plugins: {} },
  };
  // 每个插件现在这一版的 release tag（总清单里插件那一格是 unknown，这里自己记）
  const tags = new Map<string, string>();
  return {
    baseUrl: fake.baseUrl,
    dropPackage(id) {
      const tag = tags.get(id);
      if (tag === undefined) {
        throw new Error(`市场上没有 ${id}`);
      }
      fake.deleteRelease(tag);
    },
    async publish(packages, withdrawn = {}) {
      const plugins = { ...index.plugins };
      for (const published of packages) {
        const { id, file } = published;
        const entry = await entryOf(published, { ...index, plugins }, scratch);
        fake.publishWithAssets(
          { tag: entry.tag, isPrerelease: true },
          {
            [basename(file)]: await readFile(file),
          },
        );
        plugins[id] = { beta: entry, release: null };
        tags.set(id, entry.tag);
      }
      index = {
        ...index,
        sequence: index.sequence + 1,
        plugins,
        withdrawn: { app: [], plugins: withdrawn },
      };
      const bytes = Buffer.from(JSON.stringify(index));
      fake.publishWithAssets(
        { tag: `index-${String(index.sequence)}` },
        { 'index.json': bytes, 'index.json.sig': signIndex(bytes, SIGNING_KEY_PEM) },
      );
    },
  };
}
