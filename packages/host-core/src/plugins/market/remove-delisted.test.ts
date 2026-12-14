import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { indexFixture } from '../../updates/release-index-testing.ts';
import { nextInstalled } from '../store/installed-record.ts';
import { PluginStore } from '../store/plugin-store.ts';
import { installedWith, pluginEntryOf, TEST_HOST } from './market-testing.ts';
import { PluginCatalog } from './plugin-catalog.ts';
import { removeDelistedSystemPlugins } from './remove-delisted.ts';

const SERVICE = 'openatelier.test-echo';
const KEPT = 'openatelier.kept';
const CARD = 'openatelier.test-echo-card';
const VERSION = '0.1.0-beta';
const runCommand = promisify(execFile);

describe('启动时移除总清单里没有的系统插件（需求 0244，验收 32）', () => {
  let fixture: Awaited<ReturnType<typeof indexFixture>>;
  let store: PluginStore;
  let trashBin: string;
  let dataOf: (id: string) => string;

  beforeEach(async () => {
    fixture = await indexFixture();
    trashBin = join(fixture.home, '..', `${fixture.home.split('/').at(-1) ?? ''}-废纸篓`);
    await mkdir(trashBin);
    store = new PluginStore({
      home: fixture.home,
      moveToTrash: async (path) => {
        await rm(path, { recursive: true });
        await writeFile(join(trashBin, path.split('/').at(-1) ?? ''), '');
      },
      logger: { warn: () => undefined },
    });
    dataOf = (id) => join(fixture.home, 'state', id);
    await store.ensureStaging();
    // 两个系统插件（回声服务、留着的那个）和一个官方插件，各放好一个版本目录、记进 installed.json，各有数据
    let state = installedWith({ [SERVICE]: VERSION, [KEPT]: VERSION });
    state = nextInstalled(state, {
      type: 'placed',
      id: CARD,
      version: VERSION,
      fingerprint: 'f',
      kind: 'official',
      origin: 'market',
      name: { 'zh-CN': '回声卡', en: 'Echo card' },
      confirmedCapabilities: 'c',
    }).state;
    for (const id of [SERVICE, KEPT, CARD]) {
      const unpacked = join(store.paths.staging, `unpack-${id}`);
      await mkdir(unpacked);
      await writeFile(join(unpacked, 'plugin.json'), '{}');
      await store.place(id, VERSION, unpacked);
      await mkdir(dataOf(id), { recursive: true });
    }
    await store.write(state);
  });
  afterEach(async () => {
    await rm(trashBin, { recursive: true, force: true });
    // 版本目录是只读的：先放开再删（测试自己的临时目录）
    await runCommand('chmod', ['-R', 'u+rwx', fixture.home]);
    await fixture.close();
  });

  async function catalogAfterCheck(): Promise<PluginCatalog> {
    const feed = fixture.createFeed();
    const catalog = new PluginCatalog({
      feed,
      channel: 'beta',
      host: TEST_HOST,
      logger: { warn: () => undefined },
    });
    catalog.start();
    await feed.check();
    return catalog;
  }

  test('撤下的系统插件被移除：记录删掉、版本目录删掉、数据进废纸篓；读不懂的条目也算还在；官方插件不管', async () => {
    fixture.publish({
      plugins: { [KEPT]: { beta: { kind: 'future-kind' }, release: null } },
    });
    const catalog = await catalogAfterCheck();
    const report = await removeDelistedSystemPlugins({
      store,
      catalog,
      bundledIds: new Set(),
      dataLocators: { data: [(id) => [dataOf(id)]], secrets: () => [] },
    });
    expect(report).toEqual({
      removed: [{ id: SERVICE, name: { 'zh-CN': SERVICE, en: SERVICE } }],
      pendingTrash: 0,
    });
    const { state } = await store.read();
    expect(Object.keys(state.plugins).toSorted()).toEqual([CARD, KEPT].toSorted());
    expect(await readdir(join(store.paths.store, SERVICE))).toEqual([]);
    expect(await readdir(trashBin)).toEqual([SERVICE]);
    expect(await readdir(join(fixture.home, 'state'))).not.toContain(SERVICE);
  });

  test('安装包带着的系统插件（需求 0268）：总清单里没有也不移除，按 id 认、不看来源', async () => {
    fixture.publish({ plugins: { [KEPT]: { beta: pluginEntryOf(KEPT, VERSION), release: null } } });
    const catalog = await catalogAfterCheck();
    const report = await removeDelistedSystemPlugins({
      store,
      catalog,
      bundledIds: new Set([SERVICE]),
      dataLocators: { data: [(id) => [dataOf(id)]], secrets: () => [] },
    });
    expect(report).toEqual({ removed: [], pendingTrash: 0 });
    expect(Object.keys((await store.read()).state.plugins)).toContain(SERVICE);
  });

  test('一份能用的总清单都没有（第一次启动就离线）：什么都不动', async () => {
    const catalog = new PluginCatalog({
      feed: fixture.createFeed(),
      channel: 'beta',
      host: TEST_HOST,
      logger: { warn: () => undefined },
    });
    catalog.start();
    const before = await readFile(store.paths.installedFile, 'utf8');
    const report = await removeDelistedSystemPlugins({
      store,
      catalog,
      bundledIds: new Set(),
      dataLocators: { data: [], secrets: () => [] },
    });
    expect(report).toEqual({ removed: [], pendingTrash: 0 });
    expect(await readFile(store.paths.installedFile, 'utf8')).toBe(before);
  });

  test('installed.json 读不出：不动，坏文件留着给后面留底', async () => {
    fixture.publish({ plugins: { [CARD]: { beta: pluginEntryOf(CARD, VERSION), release: null } } });
    const catalog = await catalogAfterCheck();
    await writeFile(store.paths.installedFile, '不是 JSON');
    const report = await removeDelistedSystemPlugins({
      store,
      catalog,
      bundledIds: new Set(),
      dataLocators: { data: [], secrets: () => [] },
    });
    expect(report.removed).toEqual([]);
    expect(await readFile(store.paths.installedFile, 'utf8')).toBe('不是 JSON');
    expect(await readdir(join(store.paths.store, SERVICE))).toEqual([VERSION]);
  });
});
