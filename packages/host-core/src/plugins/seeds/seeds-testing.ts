// 测试帮手（需求 0268）：照流水线的样子手搭种子目录（包几毫秒一个，清单用测试钥匙签），临时数据目录上开一个带着它的插件仓。
// 只给测试用
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  SEEDS_FILE,
  SEEDS_SIGNATURE_FILE,
  type PluginId,
  type SeedPlugin,
  type UiRole,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { newTestSigningKey, type TestSigningKey } from '@openatelier/testkit/node';
import { signIndex } from '../../updates/release-signing.ts';
import { writeTestPluginPackage } from '../market/market-testing.ts';
import { unpackPluginPackage } from '../package/plugin-package.ts';
import type { PluginDataLocators } from '../store/disk-effects.ts';
import { PluginStore } from '../store/plugin-store.ts';
import { BundledSeeds } from './bundled-seeds.ts';
import { seedPluginStore, type SeedingReport } from './seed-store.ts';

/** 软件认的那把测试钥匙：种子清单、包都用它签。 */
export const SEEDS_TEST_KEY = newTestSigningKey();

/** 插件没有数据：状态机让数据进废纸篓时什么都不移。 */
export const NO_DATA: PluginDataLocators = { data: [], secrets: () => [] };

const runCommand = promisify(execFile);

/** 种子目录里的一个插件。 */
export interface SeedRequest {
  readonly id: PluginId;
  readonly version: string;
  /** 包写好以后改掉一个字节：sha256 跟种子清单对不上。 */
  readonly isCorrupted?: boolean;
  /** 产物清单写的界面角色（需求 0279）。 */
  readonly uiRole?: UiRole;
}

function systemManifestOf(id: PluginId, version: string, overrides: object = {}) {
  return { id, version, kind: 'system', fingerprint: `fp-${version}`, ...overrides };
}

/** 照流水线的样子搭一个种子目录：每个插件一个签了名的包，种子清单用 `key` 签。 */
export async function writeSeeds(
  directory: string,
  requests: readonly SeedRequest[],
  key: Pick<TestSigningKey, 'privateKeyPem'> = SEEDS_TEST_KEY,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const plugins: SeedPlugin[] = [];
  for (const request of requests) {
    const name = `${request.id}-${request.version}.oaplugin`;
    const zip = join(directory, name);
    await writeTestPluginPackage(zip, {
      manifest: systemManifestOf(
        request.id,
        request.version,
        request.uiRole === undefined ? {} : { uiRole: request.uiRole },
      ),
      signedBy: SEEDS_TEST_KEY,
    });
    const bytes = await readFile(zip);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (request.isCorrupted === true) {
      await writeFile(zip, Buffer.concat([bytes, Buffer.from('坏了')]));
    }
    plugins.push({
      id: request.id,
      version: request.version,
      kind: 'system',
      file: { name, size: bytes.length, sha256, fingerprint: `fp-${request.version}` },
    });
  }
  const seedsBytes = Buffer.from(`${JSON.stringify({ format: 1, app: '1.0.0-beta', plugins })}\n`);
  await writeFile(join(directory, SEEDS_FILE), seedsBytes);
  await writeFile(join(directory, SEEDS_SIGNATURE_FILE), signIndex(seedsBytes, key.privateKeyPem));
}

/** 装着某份种子的一个软件：种子、带着它的插件仓、照种子整理一遍（软件换了就再开一个）。 */
export interface SeededApp {
  readonly seeds: BundledSeeds;
  readonly store: PluginStore;
  readonly seed: () => Promise<SeedingReport>;
}

/** 一条用例的临时世界：临时目录（数据目录、废纸篓在里面）、记下的警告。 */
export interface SeedsWorld {
  readonly root: string;
  readonly home: string;
  readonly warnings: string[];
  /** 开一个装着 `seedsDirectory` 这份种子的软件。 */
  openApp(seedsDirectory: string): SeededApp;
  /** 从市场装上一版（直接放进插件仓、记成装着），`overrides` 改它的产物清单。 */
  installFromMarket(
    store: PluginStore,
    request: { readonly id: PluginId; readonly version: string; readonly overrides?: object },
  ): Promise<void>;
  /** 删掉临时目录（版本目录是只读的，先放开）。 */
  remove(): Promise<void>;
}

/** 记警告的日志：整理插件仓时记的警告，用例要看。 */
function recordingLogger(warnings: string[]) {
  return {
    info: (): void => undefined,
    warn: (...args: unknown[]): void => {
      warnings.push(args.map(String).join(' '));
    },
  };
}

function openSeededApp(
  world: Pick<SeedsWorld, 'root' | 'home' | 'warnings'>,
  seedsDirectory: string,
): SeededApp {
  const logger = recordingLogger(world.warnings);
  const seeds = new BundledSeeds({
    directory: seedsDirectory,
    publicKey: SEEDS_TEST_KEY.publicKey,
    pluginApi: PLUGIN_API_LEVELS,
    platform: 'darwin-arm64',
    logger,
  });
  const store = new PluginStore({
    home: world.home,
    logger,
    bundled: seeds,
    moveToTrash: async (path) => {
      const name = `${String(Date.now())}-${path.split('/').at(-1) ?? ''}`;
      await runCommand('mv', [path, join(world.root, 'trash', name)]);
    },
  });
  const seed = () =>
    seedPluginStore({ store, seeds, pluginApi: PLUGIN_API_LEVELS, dataLocators: NO_DATA, logger });
  return { seeds, store, seed };
}

async function installFromMarketIn(
  root: string,
  store: PluginStore,
  request: Parameters<SeedsWorld['installFromMarket']>[1],
): Promise<void> {
  const { id, version } = request;
  const zip = join(root, `${id}-${version}-market.oaplugin`);
  await writeTestPluginPackage(zip, {
    manifest: systemManifestOf(id, version, request.overrides),
    signedBy: SEEDS_TEST_KEY,
  });
  await store.ensureStaging();
  const unpacked = await unpackPluginPackage(zip, store.paths.staging);
  if (!unpacked.ok) {
    throw new Error(`拆不开：${JSON.stringify(unpacked.problem)}`);
  }
  await store.place(id, version, unpacked.directory);
  const name = { 'zh-CN': id, en: id };
  const event = { type: 'placed', id, version, fingerprint: `fp-${version}` } as const;
  await store.apply(
    [{ ...event, kind: 'system', origin: 'market', name, confirmedCapabilities: 'c' }],
    NO_DATA,
  );
}

/** 建一条用例的临时世界。 */
export async function createSeedsWorld(): Promise<SeedsWorld> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'oa-seeds-')));
  const home = join(root, 'home');
  await mkdir(home);
  await mkdir(join(root, 'trash'));
  const warnings: string[] = [];
  return {
    root,
    home,
    warnings,
    openApp: (seedsDirectory) => openSeededApp({ root, home, warnings }, seedsDirectory),
    installFromMarket: (store, request) => installFromMarketIn(root, store, request),
    remove: async () => {
      await runCommand('chmod', ['-R', 'u+rwx', root]);
      await rm(root, { recursive: true, force: true });
    },
  };
}
