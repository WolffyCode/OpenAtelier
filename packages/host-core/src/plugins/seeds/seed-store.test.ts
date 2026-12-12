// 安装包带的插件包（需求 0268）：插件仓是真的（临时数据目录、测试自己的废纸篓），种子目录照流水线的样子手搭
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PluginId, SeedPlugin } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { newTestSigningKey } from '@openatelier/testkit/node';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { preparePluginStore } from '../plugin-startup.ts';
import type { InstalledPlugin } from '../store/installed-record.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import { seedActionOf } from './seed-store.ts';
import {
  createSeedsWorld,
  NO_DATA,
  SEEDS_TEST_KEY,
  writeSeeds,
  type SeedsWorld,
} from './seeds-testing.ts';

const OUR_KEY = SEEDS_TEST_KEY;
const OTHER_KEY = newTestSigningKey();
const CANVAS = 'openatelier.test-canvas';
const SIDEBAR = 'openatelier.test-sidebar';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
const V3 = '0.3.0-beta';
// 接口级别比软件认的最老一级还老：这个软件用不了
const TOO_OLD_API = { page: PLUGIN_API_LEVELS.page.minLevel - 1 };

let world: SeedsWorld;
let root: string;
let warnings: string[];

beforeEach(async () => {
  world = await createSeedsWorld();
  ({ root, warnings } = world);
});

afterEach(async () => {
  await world.remove();
});

function openApp(seedsDirectory: string) {
  return world.openApp(seedsDirectory);
}

function installFromMarket(
  store: PluginStore,
  request: { readonly id: PluginId; readonly version: string; readonly overrides?: object },
): Promise<void> {
  return world.installFromMarket(store, request);
}

function failed(version: string) {
  return {
    type: 'failed' as const,
    id: CANVAS,
    version,
    problem: { code: 'apply-failed' },
    at: '2026-12-12T08:00:00.000Z',
  };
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
    isCurrentPlaced?: boolean;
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
  cases.push({
    name: '现在用的就是这一版、目录却不在（退到自带的、放之前崩了）：补回目录',
    plugin: installed(V2, { bundled: V2 }),
    isCurrentCompatible: isCompatible,
    isCurrentPlaced: false,
    action: 'restore',
  });
  test.each(cases)('$name', ({ plugin, isCurrentCompatible, isCurrentPlaced, action }) => {
    expect(
      seedActionOf({ plugin, seed, isCurrentCompatible, isCurrentPlaced: isCurrentPlaced ?? true }),
    ).toBe(action);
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
    await app.store.apply([failed(V3)], NO_DATA);
    const change = await app.store.apply([failed(V2)], NO_DATA);
    expect(change.runtimeEffects).toEqual([{ type: 'start', id: CANVAS, version: V1 }]);
    expect((await pluginOf(app.store, CANVAS))?.fallback?.now).toBe('bundled');
    expect((await app.store.verifyBeforeLoad(CANVAS, V1, OUR_KEY.publicKey)).ok).toBe(true);
  });

  test('退到自带的那一刻种子读不出、目录没放成：下次启动从种子补回来（一审 M1）', async () => {
    await writeSeeds(join(root, 'app-1'), [{ id: CANVAS, version: V1 }]);
    const app = openApp(join(root, 'app-1'));
    await app.seed();
    await installFromMarket(app.store, { id: CANVAS, version: V2 });
    await installFromMarket(app.store, { id: CANVAS, version: V3 });
    // 这一次的软件读不到种子：退到自带的只写了记录，place-bundled 只记一条警告
    const broken = openApp(join(root, 'nowhere'));
    await broken.store.apply([failed(V3), failed(V2)], NO_DATA);
    expect((await pluginOf(app.store, CANVAS))?.current.version).toBe(V1);
    expect(await app.store.hasVersion(CANVAS, V1)).toBe(false);
    await openApp(join(root, 'app-1')).seed();
    expect((await app.store.verifyBeforeLoad(CANVAS, V1, OUR_KEY.publicKey)).ok).toBe(true);
    expect((await pluginOf(app.store, CANVAS))?.fallback?.now).toBe('bundled');
  });

  test('installed.json 格式对不上（需求 0278）：启动整理时旧记录和装过的版本进废纸篓，从空的重来，种子照常装上', async () => {
    await writeSeeds(join(root, 'app-1'), [{ id: CANVAS, version: V1 }]);
    const app = openApp(join(root, 'app-1'));
    await app.seed();
    await installFromMarket(app.store, { id: CANVAS, version: V2 });
    // 0268 以前的记录：自动换回过、fallback 没有 step
    const oldRecord = JSON.parse(await readFile(app.store.paths.installedFile, 'utf8'));
    oldRecord.plugins[CANVAS].fallback = {
      bad: V2,
      now: 'previous',
      problem: { code: 'apply-failed' },
    };
    await writeFile(app.store.paths.installedFile, JSON.stringify(oldRecord));
    const prepared = await preparePluginStore({
      store: app.store,
      seeds: app.seeds,
      feed: undefined,
      app: { version: '1.0.0-beta', channel: 'beta' },
      downloads: { baseUrl: 'https://github.invalid', proxy: undefined },
      dataLocators: NO_DATA,
      logger: {
        info: () => undefined,
        warn: (...args: unknown[]) => warnings.push(args.join(' ')),
      },
      timers: { now: () => 0 },
    });
    prepared.catalog.stop();
    expect(prepared).toMatchObject({ isReadable: true, isReset: true });
    const canvas = await pluginOf(app.store, CANVAS);
    expect(canvas).toMatchObject({ origin: 'bundled', current: { version: V1 } });
    expect(canvas?.previous).toBeUndefined();
    expect((await app.store.verifyBeforeLoad(CANVAS, V1, OUR_KEY.publicKey)).ok).toBe(true);
    expect(await app.store.hasVersion(CANVAS, V2)).toBe(false);
    const trash = await readdir(join(root, 'trash'));
    expect(trash.filter((name) => name.endsWith('installed.json'))).toHaveLength(1);
    expect(trash.filter((name) => name.endsWith(V2))).toHaveLength(1);
    expect(warnings.some((line) => line.includes('从空的重来'))).toBe(true);
  });

  test('退到自带的，安装包里却没有那一版（软件换了、不再带它）：记一条警告，不抛', async () => {
    await writeSeeds(join(root, 'app-2'), [{ id: SIDEBAR, version: V1 }]);
    const app = openApp(join(root, 'app-2'));
    await app.store.placeBundled(CANVAS, V1);
    expect(warnings.join('\n')).toContain('安装包里没有这一版');
  });
});

describe('这个软件要哪些角色（需求 0279）', () => {
  test('种子包产物清单里的 uiRole，按画布、侧边栏、设置排；不担角色的不算；读一次以后都是这一份', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [
      { id: 'openatelier.test-settings', version: V1, uiRole: 'settings' },
      { id: CANVAS, version: V1, uiRole: 'canvas' },
      { id: 'openatelier.test-service', version: V1 },
    ]);
    const app = openApp(seedsDirectory);
    const roles = await app.seeds.requiredRoles(app.store);
    expect(roles).toEqual(['canvas', 'settings']);
    await rm(seedsDirectory, { recursive: true });
    expect(await app.seeds.requiredRoles(app.store)).toBe(roles);
    expect(await readdir(app.store.paths.staging)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test('一个包的 sha256 对不上：不算它，记一条警告，别的照算', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [
      { id: CANVAS, version: V1, uiRole: 'canvas', isCorrupted: true },
      { id: SIDEBAR, version: V1, uiRole: 'sidebar' },
    ]);
    const app = openApp(seedsDirectory);
    expect(await app.seeds.requiredRoles(app.store)).toEqual(['sidebar']);
    expect(
      warnings.some((line) => line.includes(CANVAS) && line.includes('package-mismatch')),
    ).toBe(true);
  });

  test('暂存目录建不了（plugins/ 没权限这类）：不挡 host 起来，记一条警告，当什么都不缺（一审 S3）', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [{ id: CANVAS, version: V1, uiRole: 'canvas' }]);
    const app = openApp(seedsDirectory);
    const unwritable = {
      paths: app.store.paths,
      ensureStaging: async (): Promise<void> => {
        throw Object.assign(new Error('EACCES: 没权限'), { code: 'EACCES' });
      },
    };
    expect(await app.seeds.requiredRoles(unwritable)).toEqual([]);
    expect(warnings.some((line) => line.includes('EACCES'))).toBe(true);
  });

  test('种子清单的签名不对：当没有种子，什么都不算缺', async () => {
    const seedsDirectory = join(root, 'app-1');
    await writeSeeds(seedsDirectory, [{ id: CANVAS, version: V1, uiRole: 'canvas' }], OTHER_KEY);
    const app = openApp(seedsDirectory);
    expect(await app.seeds.requiredRoles(app.store)).toEqual([]);
  });
});
