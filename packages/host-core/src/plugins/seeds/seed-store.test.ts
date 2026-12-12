// 安装包带的插件包（需求 0268）：插件仓是真的（临时数据目录、测试自己的废纸篓），种子目录照流水线的样子手搭（包几毫秒一个，
// 清单用测试钥匙签）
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
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { newTestSigningKey, type TestSigningKey } from '@openatelier/testkit/node';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { signIndex } from '../../updates/release-signing.ts';
import { writeTestPluginPackage } from '../market/market-testing.ts';
import { unpackPluginPackage } from '../package/plugin-package.ts';
import type { InstalledPlugin } from '../store/installed-record.ts';
import { PluginStore } from '../store/plugin-store.ts';
import { BundledSeeds } from './bundled-seeds.ts';
import { seedActionOf, seedPluginStore } from './seed-store.ts';

const OUR_KEY = newTestSigningKey();
const OTHER_KEY = newTestSigningKey();
const CANVAS = 'openatelier.test-canvas';
const SIDEBAR = 'openatelier.test-sidebar';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
const V3 = '0.3.0-beta';
const NO_DATA = { data: [], secrets: () => [] };
const runCommand = promisify(execFile);
// 接口级别比软件认的最老一级还老：这个软件用不了
const TOO_OLD_API = { page: PLUGIN_API_LEVELS.page.minLevel - 1 };

interface SeedRequest {
  readonly id: PluginId;
  readonly version: string;
  /** 包写好以后改掉一个字节：sha256 跟种子清单对不上。 */
  readonly isCorrupted?: boolean;
}

function manifestOf(id: PluginId, version: string, overrides: Record<string, unknown> = {}) {
  return { id, version, kind: 'system', fingerprint: `fp-${version}`, ...overrides };
}

/** 照流水线的样子搭一个种子目录：每个插件一个签了名的包，种子清单用 `key` 签。 */
async function writeSeeds(
  directory: string,
  requests: readonly SeedRequest[],
  key: TestSigningKey = OUR_KEY,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const plugins: SeedPlugin[] = [];
  for (const request of requests) {
    const name = `${request.id}-${request.version}.oaplugin`;
    const zip = join(directory, name);
    await writeTestPluginPackage(zip, {
      manifest: manifestOf(request.id, request.version),
      signedBy: OUR_KEY,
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

let root: string;
let home: string;
let warnings: string[];

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'oa-seeds-')));
  home = join(root, 'home');
  await mkdir(home);
  await mkdir(join(root, 'trash'));
  warnings = [];
});

afterEach(async () => {
  // 版本目录是只读的：先放开再删（测试自己的临时目录）
  await runCommand('chmod', ['-R', 'u+rwx', root]);
  await rm(root, { recursive: true, force: true });
});

const logger = {
  info: (): void => undefined,
  warn: (...args: unknown[]): void => {
    warnings.push(args.map(String).join(' '));
  },
};

/** 一个装着这份种子的软件：种子、带着它的插件仓（软件换了就再开一个）。 */
function openApp(seedsDirectory: string) {
  const seeds = new BundledSeeds({
    directory: seedsDirectory,
    publicKey: OUR_KEY.publicKey,
    pluginApi: PLUGIN_API_LEVELS,
    platform: 'darwin-arm64',
    logger,
  });
  const store = new PluginStore({
    home,
    logger,
    bundled: seeds,
    moveToTrash: async (path) => {
      await runCommand('mv', [
        path,
        join(root, 'trash', `${Date.now()}-${path.split('/').at(-1)}`),
      ]);
    },
  });
  const seed = () =>
    seedPluginStore({ store, seeds, pluginApi: PLUGIN_API_LEVELS, dataLocators: NO_DATA, logger });
  return { seeds, store, seed };
}

/** 从市场装上一版（直接放进插件仓、记成装着），`overrides` 改它的产物清单。 */
async function installFromMarket(
  store: PluginStore,
  request: { readonly id: PluginId; readonly version: string; readonly overrides?: object },
): Promise<void> {
  const { id, version } = request;
  const overrides = { ...request.overrides };
  const zip = join(root, `${id}-${version}-market.oaplugin`);
  await writeTestPluginPackage(zip, {
    manifest: manifestOf(id, version, overrides),
    signedBy: OUR_KEY,
  });
  await store.ensureStaging();
  const unpacked = await unpackPluginPackage(zip, store.paths.staging);
  if (!unpacked.ok) {
    throw new Error('拆不开');
  }
  await store.place(id, version, unpacked.directory);
  await store.apply(
    [
      {
        type: 'placed',
        id,
        version,
        fingerprint: `fp-${version}`,
        kind: 'system',
        origin: 'market',
        name: { 'zh-CN': id, en: id },
        confirmedCapabilities: 'c',
      },
    ],
    NO_DATA,
  );
}

function installedVersionOf(version: string) {
  return {
    version,
    fingerprint: `fp-${version}`,
    isProven: true,
    name: CANVAS,
    confirmedCapabilities: 'c',
  };
}

function installed(
  current: string,
  extra: Partial<Pick<InstalledPlugin, 'skipped' | 'kind'>> & { bundled?: string } = {},
): InstalledPlugin {
  return {
    kind: extra.kind ?? 'system',
    origin: 'market',
    current: installedVersionOf(current),
    isEnabled: true,
    ...(extra.skipped === undefined ? {} : { skipped: extra.skipped }),
    ...(extra.bundled === undefined ? {} : { bundled: installedVersionOf(extra.bundled) }),
  };
}

async function pluginOf(store: PluginStore, id: PluginId): Promise<InstalledPlugin | undefined> {
  return (await store.read()).state.plugins[id];
}

describe('种子跟装着的比出来要做什么（业务机制第 6.4 节）', () => {
  const seed: SeedPlugin = {
    id: CANVAS,
    version: V2,
    kind: 'system',
    file: { name: 'x.oaplugin', size: 1, sha256: '0'.repeat(64), fingerprint: 'fp' },
  };
  const isCompatible = true;
  const cases: {
    name: string;
    plugin: InstalledPlugin | undefined;
    isCurrentCompatible: boolean;
    action: string;
  }[] = [
    { name: '没装过：装', plugin: undefined, isCurrentCompatible: isCompatible, action: 'install' },
    {
      name: '不是系统插件：不碰',
      plugin: installed(V1, { kind: 'official' }),
      isCurrentCompatible: isCompatible,
      action: 'keep',
    },
    {
      name: '现在用的就是这一版、见过：不动',
      plugin: installed(V2, { bundled: V2 }),
      isCurrentCompatible: isCompatible,
      action: 'keep',
    },
    {
      name: '现在用的就是这一版、没见过：记下',
      plugin: installed(V2),
      isCurrentCompatible: isCompatible,
      action: 'see',
    },
    {
      name: '种子变了、自带的更新：换',
      plugin: installed(V1, { bundled: V1 }),
      isCurrentCompatible: isCompatible,
      action: 'replace-newer',
    },
    {
      name: '种子没变、自带的更新（你退回去过）：不换',
      plugin: installed(V1, { bundled: V2 }),
      isCurrentCompatible: isCompatible,
      action: 'keep',
    },
    {
      name: '自带的更新、正好是跳过的那一版：只记下',
      plugin: installed(V1, { skipped: V2 }),
      isCurrentCompatible: isCompatible,
      action: 'see',
    },
    {
      name: '现在用的更新、兼容：只记下',
      plugin: installed(V3, { bundled: V1 }),
      isCurrentCompatible: isCompatible,
      action: 'see',
    },
    {
      name: '现在用的不兼容了：换（种子没变也换）',
      plugin: installed(V3, { bundled: V2 }),
      isCurrentCompatible: !isCompatible,
      action: 'replace-incompatible',
    },
  ];
  test.each(cases)('$name', ({ plugin, isCurrentCompatible, action }) => {
    expect(seedActionOf({ plugin, seed, isCurrentCompatible })).toBe(action);
  });
});

describe('启动时按种子装、换（需求 0268）', () => {
  test('第一次打开：种子都装上（origin bundled、记下自带的那一版），不出提示；再打开什么都不变', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [
      { id: CANVAS, version: V1 },
      { id: SIDEBAR, version: V1 },
    ]);
    const app = openApp(seedsDirectory);
    expect(await app.seed()).toEqual({ applied: [] });
    const canvas = await pluginOf(app.store, CANVAS);
    expect(canvas).toMatchObject({ kind: 'system', origin: 'bundled', current: { version: V1 } });
    expect(canvas?.bundled?.version).toBe(V1);
    expect((await app.store.verifyBeforeLoad(CANVAS, V1, OUR_KEY.publicKey)).ok).toBe(true);
    expect((await pluginOf(app.store, SIDEBAR))?.current.version).toBe(V1);
    const before = await readFile(app.store.paths.installedFile, 'utf8');
    await openApp(seedsDirectory).seed();
    expect(await readFile(app.store.paths.installedFile, 'utf8')).toBe(before);
    expect(warnings).toEqual([]);
  });

  test('种子清单的签名不对：一个都不装，记原因', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [{ id: CANVAS, version: V1 }], OTHER_KEY);
    const app = openApp(seedsDirectory);
    await app.seed();
    expect((await app.store.read()).state.plugins).toEqual({});
    expect(warnings.join('\n')).toContain('签名核不过');
  });

  test('没有种子清单：一个都不装，记原因', async () => {
    const app = openApp(join(root, 'nowhere'));
    await app.seed();
    expect((await app.store.read()).state.plugins).toEqual({});
    expect(warnings.join('\n')).toContain('没有种子清单');
  });

  test('坏一个包只跳过它，别的照装；下次启动包好了就补上', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [
      { id: CANVAS, version: V1, isCorrupted: true },
      { id: SIDEBAR, version: V1 },
    ]);
    await openApp(seedsDirectory).seed();
    const { state } = await openApp(seedsDirectory).store.read();
    expect(Object.keys(state.plugins)).toEqual([SIDEBAR]);
    expect(warnings.join('\n')).toContain(CANVAS);
    await rm(seedsDirectory, { recursive: true });
    await writeSeeds(seedsDirectory, [
      { id: CANVAS, version: V1 },
      { id: SIDEBAR, version: V1 },
    ]);
    await openApp(seedsDirectory).seed();
    const after = (await openApp(seedsDirectory).store.read()).state;
    expect(Object.keys(after.plugins).toSorted()).toEqual([CANVAS, SIDEBAR].toSorted());
  });

  test('软件升级、带来的更新：换上，原来的变上一个，出提示', async () => {
    await writeSeeds(join(root, 'app-1'), [{ id: CANVAS, version: V1 }]);
    await openApp(join(root, 'app-1')).seed();
    await writeSeeds(join(root, 'app-2'), [{ id: CANVAS, version: V2 }]);
    const app = openApp(join(root, 'app-2'));
    expect(await app.seed()).toEqual({
      applied: [{ id: CANVAS, name: expect.anything(), version: V2, reason: 'newer' }],
    });
    const canvas = await pluginOf(app.store, CANVAS);
    expect(canvas?.current.version).toBe(V2);
    expect(canvas?.previous?.version).toBe(V1);
    expect(canvas?.bundled?.version).toBe(V2);
  });

  test('现在用的比带来的新、又兼容：不动，只记下自带的那一版', async () => {
    await writeSeeds(join(root, 'app-1'), [{ id: CANVAS, version: V1 }]);
    const first = openApp(join(root, 'app-1'));
    await first.seed();
    await installFromMarket(first.store, { id: CANVAS, version: V3 });
    await writeSeeds(join(root, 'app-2'), [{ id: CANVAS, version: V2 }]);
    const app = openApp(join(root, 'app-2'));
    expect(await app.seed()).toEqual({ applied: [] });
    const canvas = await pluginOf(app.store, CANVAS);
    expect(canvas?.current.version).toBe(V3);
    expect(canvas?.bundled?.version).toBe(V2);
    expect(canvas?.previous?.version).toBe(V1);
  });

  test('现在用的跟这个软件不兼容了：换上自带的（更旧的记成跳过），出提示', async () => {
    await writeSeeds(join(root, 'app-1'), [{ id: CANVAS, version: V1 }]);
    const first = openApp(join(root, 'app-1'));
    await first.seed();
    await installFromMarket(first.store, {
      id: CANVAS,
      version: V3,
      overrides: { pluginApi: TOO_OLD_API },
    });
    const app = openApp(join(root, 'app-1'));
    expect((await app.seed()).applied).toEqual([
      { id: CANVAS, name: expect.anything(), version: V1, reason: 'incompatible' },
    ]);
    const canvas = await pluginOf(app.store, CANVAS);
    expect(canvas?.current.version).toBe(V1);
    expect(canvas?.previous?.version).toBe(V3);
    expect(canvas?.skipped).toBe(V3);
  });

  test('退到自带的：上一个已经没了，从种子放回来，加载前核得过', async () => {
    await writeSeeds(join(root, 'app-1'), [{ id: CANVAS, version: V1 }]);
    const app = openApp(join(root, 'app-1'));
    await app.seed();
    await installFromMarket(app.store, { id: CANVAS, version: V2 });
    await installFromMarket(app.store, { id: CANVAS, version: V3 });
    const failed = (version: string) => ({
      type: 'failed' as const,
      id: CANVAS,
      version,
      problem: { code: 'apply-failed' },
      at: '2026-12-12T08:00:00.000Z',
    });
    await app.store.apply([failed(V3)], NO_DATA);
    const change = await app.store.apply([failed(V2)], NO_DATA);
    expect(change.runtimeEffects).toEqual([{ type: 'start', id: CANVAS, version: V1 }]);
    expect((await pluginOf(app.store, CANVAS))?.fallback?.now).toBe('bundled');
    expect((await app.store.verifyBeforeLoad(CANVAS, V1, OUR_KEY.publicKey)).ok).toBe(true);
  });

  test('退到自带的，安装包里却没有那一版（软件换了、不再带它）：记一条警告，不抛', async () => {
    await writeSeeds(join(root, 'app-2'), [{ id: SIDEBAR, version: V1 }]);
    const app = openApp(join(root, 'app-2'));
    await app.store.placeBundled(CANVAS, V1);
    expect(warnings.join('\n')).toContain('安装包里没有这一版');
  });
});
