// 插件仓里装着的插件变成候选（需求 0242）：只取启用着的当前版本，加载前核文件、身份和接口级别，核不过的跳过；系统插件文件坏了、
// 留着上一个的换回上一个（需求 0260）
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import type { PluginKind } from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { afterEach, describe, expect, test } from 'vitest';
import { rawPublicKeyOf, signIndex } from '../updates/release-signing.ts';
import { readStoreCandidates } from './plugin-candidates.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from './store/installed-record.ts';
import { PluginStore } from './store/plugin-store.ts';
import { forbiddenTrash } from './store/testing/forbidden-trash.ts';

const runCommand = promisify(execFile);
const VERSION = '1.0.0-beta';
const NEXT_VERSION = '2.0.0-beta';
const AT = '2026-12-11T00:00:00.000Z';
const PAGE_SOURCE = 'export function apply() {}\n';
const testKeys = generateKeyPairSync('ed25519');
const PRIVATE_KEY_PEM = testKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_KEY = rawPublicKeyOf(testKeys.privateKey);
const EXPECTATION = { publicKey: PUBLIC_KEY, pluginApi: PLUGIN_API_LEVELS };
const NO_DATA = { data: [], secrets: () => [] };
const SYSTEM_ID = 'openatelier.demo-service';

const homes: string[] = [];
afterEach(async () => {
  for (const home of homes.splice(0)) {
    // 版本目录是只读的：先放开再删（测试自己的临时目录）
    await runCommand('chmod', ['-R', 'u+rwx', home]);
    await rm(home, { recursive: true, force: true });
  }
});

interface Installing {
  readonly id: string;
  readonly kind?: PluginKind;
  readonly isSigned?: boolean;
  readonly pageApi?: number;
  readonly version?: string;
}

async function placed(store: PluginStore, plugin: Installing): Promise<void> {
  const version = plugin.version ?? VERSION;
  const directory = join(store.paths.staging, `${plugin.id}-${version}`);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'page.js'), PAGE_SOURCE);
  const manifest = testProductManifestOf({
    id: plugin.id,
    ...(plugin.kind === 'system' ? { kind: 'system' } : {}),
    pluginApi: { page: plugin.pageApi ?? PLUGIN_API_LEVELS.page.level },
    files: { 'page.js': createHash('sha256').update(PAGE_SOURCE).digest('hex') },
    fingerprint: `fp-${plugin.id}-${version}`,
    version,
  });
  const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  await writeFile(join(directory, 'plugin.json'), bytes);
  if (plugin.isSigned === true) {
    await writeFile(join(directory, 'plugin.sig'), signIndex(bytes, PRIVATE_KEY_PEM));
  }
  expect(await store.place(plugin.id, version, directory)).toBe('placed');
}

// 测试自己的废纸篓：移进 home 旁边的一个临时目录，不碰主人的
async function trashBinOf(home: string): Promise<string> {
  const trashBin = `${home}-trash`;
  homes.push(trashBin);
  await mkdir(trashBin);
  return trashBin;
}

// 设成 true 以后移进废纸篓一律失败（没权限这种）
let isTrashRefused = false;
afterEach(() => {
  isTrashRefused = false;
});

async function storeWith(plugins: readonly Installing[], disabled: readonly string[] = []) {
  const home = await mkdtemp(join(tmpdir(), 'oa-candidates-'));
  homes.push(home);
  const trashBin = await trashBinOf(home);
  const store = new PluginStore({
    home,
    logger: { warn: () => undefined },
    moveToTrash: async (path) => {
      if (isTrashRefused) {
        throw new Error('没有权限移进废纸篓');
      }
      await rename(path, join(trashBin, `${randomUUID()}-${basename(path)}`));
    },
  });
  let state: InstalledState = emptyInstalled();
  for (const plugin of plugins) {
    await placed(store, plugin);
    const version = plugin.version ?? VERSION;
    state = nextInstalled(state, {
      type: 'placed',
      id: plugin.id,
      version,
      fingerprint: `fp-${plugin.id}-${version}`,
      kind: plugin.kind ?? 'personal',
      origin: 'local',
      name: plugin.id,
      confirmedCapabilities: '',
    }).state;
  }
  for (const id of disabled) {
    state = nextInstalled(state, { type: 'disabled', id }).state;
  }
  await store.write(state);
  return { store, trashBin };
}

function readFrom(store: PluginStore) {
  return readShadowing(store, new Set());
}

// 读插件仓时写的警告
let warnings: string[] = [];
afterEach(() => {
  warnings = [];
});
const RECORDING_LOGGER: Pick<Logger, 'warn'> = {
  warn: (format: unknown, ...params: unknown[]) => {
    warnings.push([format, ...params].map(String).join(' '));
  },
};

function readShadowing(store: PluginStore, shadowed: ReadonlySet<string>) {
  return readStoreCandidates(
    { store, expectation: EXPECTATION, dataLocators: NO_DATA, logger: RECORDING_LOGGER },
    { at: AT, shadowed },
  );
}

// 版本目录装好就是只读的：先改回能写，模拟有人动过它
async function tamper(store: PluginStore, id: string, version = VERSION): Promise<void> {
  const file = join(store.versionDirectory(id, version), 'page.js');
  await chmod(file, 0o644);
  await writeFile(file, 'changed');
}

describe('插件仓里的候选（需求 0242）', () => {
  test('启用着的当前版本：种类、来源照 installed.json，代数从 1 起，目录是版本目录', async () => {
    const { store } = await storeWith([
      { id: 'tester.greeter' },
      { id: 'openatelier.demo-card', kind: 'official', isSigned: true },
    ]);
    const { candidates, problems } = await readFrom(store);
    expect(problems).toEqual([]);
    expect(candidates).toEqual([
      expect.objectContaining({
        id: 'tester.greeter',
        kind: 'personal',
        origin: 'local',
        generation: 1,
        directory: store.versionDirectory('tester.greeter', VERSION),
      }),
      expect.objectContaining({ id: 'openatelier.demo-card', kind: 'official' }),
    ]);
  });

  test('种类按签名重算（设计第 10.6 节）：installed.json 记的不一样时按算出来的加载、写一条日志，记录不回写', async () => {
    const { store } = await storeWith([
      // 不是 openatelier. 开头、签着我们的名：官方插件，记录却写着个人插件
      { id: 'tester.signed', kind: 'personal', isSigned: true },
      // 记录写着官方插件，签名没了（plugin.sig 被删了这种）：按个人插件跑，allow 照个人插件核
      { id: 'tester.unsigned', kind: 'official' },
    ]);
    const { candidates, problems } = await readFrom(store);
    expect(problems).toEqual([]);
    expect(candidates.map(({ id, kind }) => ({ id, kind }))).toEqual([
      { id: 'tester.signed', kind: 'official' },
      { id: 'tester.unsigned', kind: 'personal' },
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('tester.signed');
    const { state } = await store.read();
    expect(state.plugins['tester.signed']?.kind).toBe('personal');
    expect(state.plugins['tester.unsigned']?.kind).toBe('official');
  });

  test('停用着的不取；什么都没装过就是空的', async () => {
    const { store } = await storeWith([{ id: 'tester.greeter' }], ['tester.greeter']);
    expect(await readFrom(store)).toEqual({ candidates: [], problems: [], pendingTrash: 0 });
    const emptyHome = await mkdtemp(join(tmpdir(), 'oa-candidates-'));
    homes.push(emptyHome);
    const empty = new PluginStore({
      home: emptyHome,
      logger: { warn: () => undefined },
      moveToTrash: forbiddenTrash,
    });
    expect(await readFrom(empty)).toEqual({ candidates: [], problems: [], pendingTrash: 0 });
  });

  test('openatelier. 开头没有我们的签名（plugin.sig 被删了）：跳过，记 impostor 和版本、时间', async () => {
    const { store } = await storeWith([{ id: 'openatelier.demo-card', kind: 'official' }]);
    expect(await readFrom(store)).toEqual({
      candidates: [],
      problems: [
        { id: 'openatelier.demo-card', version: VERSION, problem: { code: 'impostor' }, at: AT },
      ],
      pendingTrash: 0,
    });
  });

  test('文件被改过：跳过，记 files-tampered；不是系统插件的 installed.json 不动', async () => {
    const { store } = await storeWith([{ id: 'tester.greeter' }]);
    const before = await store.read();
    await tamper(store, 'tester.greeter');
    const { problems } = await readFrom(store);
    expect(problems).toEqual([
      {
        id: 'tester.greeter',
        version: VERSION,
        problem: expect.objectContaining({ code: 'files-tampered' }),
        at: AT,
      },
    ]);
    expect(await store.read()).toEqual(before);
  });

  test('用的接口级别比软件新：跳过，记 api-too-new', async () => {
    const tooNew = PLUGIN_API_LEVELS.page.level + 1;
    const { store } = await storeWith([{ id: 'tester.greeter', pageApi: tooNew }]);
    const { problems } = await readFrom(store);
    expect(problems).toEqual([
      expect.objectContaining({
        id: 'tester.greeter',
        problem: expect.objectContaining({ code: 'api-too-new' }),
      }),
    ]);
  });
});

describe('开发版里被仓库插件顶替的（需求 0260，设计第 14.4 节 shadowedBy）', () => {
  test('不读、不核、不换回：文件坏了也不记没核过；系统插件的 installed.json 不动、坏的那份不进废纸篓', async () => {
    const service = { id: SYSTEM_ID, kind: 'system', isSigned: true } as const;
    const { store, trashBin } = await storeWith([
      { id: 'tester.greeter' },
      { ...service, version: VERSION },
      { ...service, version: NEXT_VERSION },
    ]);
    await tamper(store, 'tester.greeter');
    await tamper(store, SYSTEM_ID, NEXT_VERSION);
    const before = await store.read();
    const shadowed = new Set(['tester.greeter', SYSTEM_ID]);
    expect(await readShadowing(store, shadowed)).toEqual({
      candidates: [],
      problems: [],
      pendingTrash: 0,
    });
    expect(await store.read()).toEqual(before);
    expect(await readdir(trashBin)).toEqual([]);
  });
});

describe('系统插件现在这一版文件坏了（需求 0260）', () => {
  const v1 = { id: SYSTEM_ID, kind: 'system', isSigned: true, version: VERSION } as const;
  const v2 = { ...v1, version: NEXT_VERSION } as const;

  test('留着上一个：换回它登记；记 fallback、不记跳过的版本，坏的那份进废纸篓', async () => {
    const { store, trashBin } = await storeWith([v1, v2]);
    await tamper(store, SYSTEM_ID, NEXT_VERSION);
    const { candidates, problems } = await readFrom(store);
    expect(problems).toEqual([]);
    expect(candidates).toEqual([
      expect.objectContaining({
        id: SYSTEM_ID,
        directory: store.versionDirectory(SYSTEM_ID, VERSION),
      }),
    ]);
    const plugin = (await store.read()).state.plugins[SYSTEM_ID];
    expect(plugin?.current.version).toBe(VERSION);
    expect(plugin?.previous).toBeUndefined();
    expect(plugin?.skipped).toBeUndefined();
    expect(plugin?.fallback).toEqual({
      bad: NEXT_VERSION,
      now: 'previous',
      problem: {
        code: 'files-tampered',
        params: { reason: 'file-hash', file: 'page.js' },
        at: AT,
      },
    });
    expect(await readdir(trashBin)).toEqual([expect.stringContaining(NEXT_VERSION)]);
  });

  test('坏的那份移不进废纸篓（一审 S4）：挪进 trash-pending/、不直接删，个数带出来给启动时的提示', async () => {
    const { store, trashBin } = await storeWith([v1, v2]);
    await tamper(store, SYSTEM_ID, NEXT_VERSION);
    isTrashRefused = true;
    const { candidates, pendingTrash } = await readFrom(store);
    expect(candidates).toEqual([expect.objectContaining({ id: SYSTEM_ID })]);
    expect(pendingTrash).toBe(1);
    expect(await readdir(trashBin)).toEqual([]);
    expect(await readdir(store.paths.trashPending)).toEqual([
      expect.stringContaining(NEXT_VERSION),
    ]);
  });

  test('没有上一个：跟别的插件一样跳过、记原因，installed.json 不动', async () => {
    const { store } = await storeWith([v1]);
    const before = await store.read();
    await tamper(store, SYSTEM_ID);
    const { candidates, problems } = await readFrom(store);
    expect(candidates).toEqual([]);
    expect(problems).toEqual([expect.objectContaining({ id: SYSTEM_ID, version: VERSION })]);
    expect(await store.read()).toEqual(before);
  });

  test('上一个也坏了：换回去以后记上一个那一版没核过', async () => {
    const { store } = await storeWith([v1, v2]);
    await tamper(store, SYSTEM_ID, NEXT_VERSION);
    await tamper(store, SYSTEM_ID, VERSION);
    const { candidates, problems } = await readFrom(store);
    expect(candidates).toEqual([]);
    expect(problems).toEqual([
      expect.objectContaining({
        id: SYSTEM_ID,
        version: VERSION,
        problem: expect.objectContaining({ code: 'files-tampered' }),
      }),
    ]);
  });
});
