// host 起插件之前整理插件仓（需求 0242 接线，顺序是 0244 定的）：撤下的系统插件移除、上次留下的 trial 判起不来（0250）、
// staging 清掉，读候选时已经看不到它们
import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { indexFixture } from '../updates/release-index-testing.ts';
import { installedWith, pluginEntryOf } from './market/market-testing.ts';
import { preparePluginStore } from './plugin-startup.ts';
import { nextInstalled } from './store/installed-record.ts';
import { PluginStore } from './store/plugin-store.ts';

const DELISTED = 'openatelier.demo-service';
const KEPT = 'openatelier.kept';
const VERSION = '0.1.0-beta';
const runCommand = promisify(execFile);

let fixture: Awaited<ReturnType<typeof indexFixture>>;
let store: PluginStore;
const trashed: string[] = [];

beforeEach(async () => {
  fixture = await indexFixture();
  store = new PluginStore({
    home: fixture.home,
    moveToTrash: async (path) => {
      trashed.push(path);
      await rm(path, { recursive: true });
    },
    logger: { warn: () => undefined },
  });
  await store.ensureStaging();
  for (const id of [DELISTED, KEPT]) {
    const unpacked = join(store.paths.staging, `unpack-${id}`);
    await mkdir(unpacked);
    await writeFile(join(unpacked, 'plugin.json'), '{}');
    await store.place(id, VERSION, unpacked);
  }
  await store.write(installedWith({ [DELISTED]: VERSION, [KEPT]: VERSION }));
  // 上次崩在解包和放好之间留下的
  await mkdir(join(store.paths.staging, 'unpack-crashed'));
});

afterEach(async () => {
  trashed.length = 0;
  // 版本目录是只读的：先放开再删（测试自己的临时目录）
  await runCommand('chmod', ['-R', 'u+rwx', fixture.home]);
  await fixture.close();
});

test('有共用检查：移除总清单里没有的系统插件、清掉 staging 里的残留，回跟着共用检查的检索', async () => {
  fixture.publish({ plugins: { [KEPT]: { beta: pluginEntryOf(KEPT, VERSION), release: null } } });
  const feed = fixture.createFeed();
  await feed.check();
  const infos: string[] = [];
  const { catalog } = await preparePluginStore({
    store,
    seeds: undefined,
    feed,
    app: { version: '1.0.0-beta', channel: 'beta' },
    downloads: { baseUrl: 'https://github.invalid', proxy: undefined },
    dataLocators: { data: [], secrets: () => [] },
    timers: { now: () => 0 },
    logger: { info: (...args: unknown[]) => infos.push(args.join(' ')), warn: () => undefined },
  });
  const { state } = await store.read();
  expect(Object.keys(state.plugins)).toEqual([KEPT]);
  expect(await readdir(join(store.paths.store, DELISTED))).toEqual([]);
  expect(await readdir(store.paths.staging)).toEqual([]);
  expect(catalog.isListed(KEPT)).toBe(true);
  expect(infos.some((line) => line.includes(DELISTED))).toBe(true);
  catalog.stop();
});

test('没有共用检查（开发版、alpha、测试 host）：什么都不移除，staging 照样清', async () => {
  const { catalog } = await preparePluginStore({
    store,
    seeds: undefined,
    feed: undefined,
    app: { version: '0.0.0-alpha', channel: 'alpha' },
    downloads: { baseUrl: 'https://github.invalid', proxy: undefined },
    dataLocators: { data: [], secrets: () => [] },
    timers: { now: () => 0 },
    logger: { info: () => undefined, warn: () => undefined },
  });
  const { state } = await store.read();
  expect(Object.keys(state.plugins).toSorted()).toEqual([DELISTED, KEPT].toSorted());
  expect(await readdir(store.paths.staging)).toEqual([]);
  expect(catalog.hasUsableIndex()).toBe(false);
});

test('installed.json 读盘出错：只记警告、不移除任何东西，回读不出（这次不登记插件仓里的插件），staging 照样清', async () => {
  fixture.publish({ plugins: {} });
  const feed = fixture.createFeed();
  await feed.check();
  await rm(store.paths.installedFile);
  // 换成同名目录：读它是 EISDIR，跟没权限一样是读盘出错，不是「内容坏了」
  await mkdir(store.paths.installedFile);
  const warnings: string[] = [];
  const { catalog, isReadable } = await preparePluginStore({
    store,
    seeds: undefined,
    feed,
    app: { version: '1.0.0-beta', channel: 'beta' },
    downloads: { baseUrl: 'https://github.invalid', proxy: undefined },
    dataLocators: { data: [], secrets: () => [] },
    timers: { now: () => 0 },
    logger: { info: () => undefined, warn: (...args: unknown[]) => warnings.push(args.join(' ')) },
  });
  expect(isReadable).toBe(false);
  expect(warnings.some((line) => line.includes('EISDIR'))).toBe(true);
  expect(trashed).toEqual([]);
  expect(await readdir(join(store.paths.store, DELISTED))).toEqual([VERSION]);
  expect(await readdir(store.paths.staging)).toEqual([]);
  catalog.stop();
});

test('上次留下的「试用中」：判成崩在试用中（第 8 条），trial 删掉、记下换回的结果', async () => {
  const { state } = await store.read();
  const onTrial = nextInstalled(state, {
    type: 'trial-started',
    id: KEPT,
    version: VERSION,
    generation: 1,
    at: '2026-12-11T00:00:00.000Z',
  }).state;
  await store.write(onTrial);
  const warnings: string[] = [];
  await preparePluginStore({
    store,
    seeds: undefined,
    feed: undefined,
    app: { version: '0.0.0-alpha', channel: 'alpha' },
    downloads: { baseUrl: 'https://github.invalid', proxy: undefined },
    dataLocators: { data: [], secrets: () => [] },
    timers: { now: () => Date.parse('2026-12-11T01:00:00.000Z') },
    logger: { info: () => undefined, warn: (...args: unknown[]) => warnings.push(args.join(' ')) },
  });
  const after = (await store.read()).state.plugins[KEPT];
  expect(after?.trial).toBeUndefined();
  // 系统插件没有上一版：记下「没得换」，等更新软件
  expect(after?.fallback).toEqual({
    bad: VERSION,
    now: 'none',
    problem: { code: 'crashed-during-trial', at: '2026-12-11T01:00:00.000Z' },
    step: 0,
  });
});
