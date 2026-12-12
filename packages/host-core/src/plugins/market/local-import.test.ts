// 本地导入（需求 0256 B4、B5、B7）：插件仓是真的（临时数据目录、测试自己的废纸篓），插件服务换成记顺序的假的；包手搭，
// 几毫秒一个。整条路经真实 host 的〔服务〕测试在 apps/host 的 local-import.test.ts
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ConfirmCard, PluginEntry, PluginNotice } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { newTestSigningKey, removePluginHome } from '@openatelier/testkit/node';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { manualTimers } from '../../fs/fs-testing.ts';
import { MAX_UNPACKED_BYTES } from '../package/plugin-package.ts';
import type { LoadProblem } from '../plugin-candidates.ts';
import { PluginStore } from '../store/plugin-store.ts';
import { pluginEntryOf, writeTestPluginPackage, type TestPluginPackage } from './market-testing.ts';
import { OperationQueue } from './operation-queue.ts';
import { PendingCards } from './pending-cards.ts';
import { PluginDownloads, type DownloadedPackage } from './plugin-downloads.ts';
import { PluginNotices } from './plugin-notices.ts';
import { PluginOperations, type PluginOperationsParts } from './plugin-operations.ts';

const OUR_KEY = newTestSigningKey();
const OTHER_KEY = newTestSigningKey();
const PLATFORM = 'darwin-arm64';
const PERSONAL = 'tester.local';
const OFFICIAL = 'openatelier.local';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';

interface Context {
  readonly root: string;
  readonly home: string;
  readonly trashBin: string;
  readonly store: PluginStore;
  readonly operations: PluginOperations;
  readonly queue: OperationQueue;
  readonly cards: PendingCards;
  readonly notices: PluginNotices;
  /** 插件服务被调到的先后：「撤掉 <id>」「换上 <id> <版本>」。 */
  readonly steps: string[];
  /** 设成 true 以后移进废纸篓一律失败（没权限这种）。 */
  isTrashRefused: boolean;
  /** 插件仓这几步故意出错：挪开旧目录、放进去（放好以后才抛，像设只读失败）、记「已登记」、把挪开的那份从 trash-pending/ 移进废纸篓。 */
  readonly faults: Set<'set-aside' | 'place' | 'record' | 'trash'>;
  /** 总清单里的条目（市场装的那几条测试用）。 */
  readonly catalog: Map<string, PluginEntry>;
  /** 插件服务记的加载前没核过的（需求 0260）：测试往里放，假装那一版文件坏了。 */
  readonly loadProblems: LoadProblem[];
}

let context: Context;

// 市场装的下载一直不回、取消才结束：市场装的操作停在「下载中」，跟导入撞上（测完取消）
class HangingDownloads extends PluginDownloads {
  override download(
    _entry: PluginEntry,
    input: Parameters<PluginDownloads['download']>[1],
  ): Promise<DownloadedPackage> {
    const { promise, reject } = Promise.withResolvers<DownloadedPackage>();
    input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
    return promise;
  }
}

function failing(step: string): Promise<never> {
  return Promise.reject(new Error(`故意出错：${step}`));
}

// 真的插件仓外面包一层：`faults` 里的那几步故意出错
function faultyStore(store: PluginStore): PluginOperationsParts['store']['store'] {
  return {
    read: () => store.read(),
    apply: (events, locators) =>
      context.faults.has('record') && events.some(({ type }) => type === 'placed')
        ? failing('记「已登记」')
        : store.apply(events, locators),
    manifestOf: (id, version) => store.manifestOf(id, version),
    place: async (id, version, from) => {
      const placed = await store.place(id, version, from);
      return context.faults.has('place') ? failing('设只读') : placed;
    },
    setAside: (id, version) =>
      context.faults.has('set-aside') ? failing('挪开旧目录') : store.setAside(id, version),
    putBack: (id, version, aside) => store.putBack(id, version, aside),
    trashFromPending: (path) =>
      context.faults.has('trash')
        ? Promise.resolve({ kind: 'pending', reason: '故意出错：移进废纸篓' })
        : store.trashFromPending(path),
    paths: store.paths,
    ensureStaging: () => store.ensureStaging(),
  };
}

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), '本地 导入-'));
  const home = join(root, '数据 目录');
  const trashBin = join(root, '废纸篓');
  await mkdir(home);
  await mkdir(trashBin);
  const steps: string[] = [];
  const catalog = new Map<string, PluginEntry>();
  const store = new PluginStore({
    home,
    logger: { warn: () => undefined },
    moveToTrash: async (path) => {
      if (context.isTrashRefused) {
        throw new Error('没有权限移进废纸篓');
      }
      await rename(path, join(trashBin, `${randomUUID()}-${basename(path)}`));
    },
  });
  const queue = new OperationQueue(manualTimers());
  const cards = new PendingCards();
  const notices = new PluginNotices(() => 0);
  const operations = new PluginOperations({
    store: {
      store: faultyStore(store),
      expectation: {
        publicKey: OUR_KEY.publicKey,
        pluginApi: PLUGIN_API_LEVELS,
      },
      dataLocators: { data: [], secrets: () => [] },
      seeds: undefined,
    },
    plugins: {
      remove: async (id) => {
        steps.push(`撤掉 ${id}`);
      },
      useStoreVersion: async (id, { version }) => {
        steps.push(`换上 ${id} ${version}`);
        return { ok: true };
      },
      loadProblems: () => context.loadProblems,
    },
    catalog: { entries: () => catalog, latestOf: () => null, hasUpdate: () => false },
    downloads: new HangingDownloads({
      store,
      baseUrl: 'http://127.0.0.1:9',
      agent: undefined,
      platform: PLATFORM,
    }),
    feed: undefined,
    queue,
    cards,
    notices,
    list: { refresh: () => undefined },
    timers: { now: () => 0 },
    logger: { warn: () => undefined, info: () => undefined },
  });
  context = {
    root,
    home,
    trashBin,
    store,
    operations,
    queue,
    cards,
    notices,
    steps,
    isTrashRefused: false,
    faults: new Set(),
    catalog,
    loadProblems: [],
  };
});

afterEach(async () => {
  await removePluginHome(context.root);
});

/** 手搭一个包放在「下载/我的 插件/」里，回它的路径。 */
async function packageFile(name: string, request: TestPluginPackage): Promise<string> {
  const directory = join(context.root, '下载', '我的 插件');
  await mkdir(directory, { recursive: true });
  const file = join(directory, name);
  await writeTestPluginPackage(file, request);
  return file;
}

function personal(version: string, fingerprint = `fp-${version}`): TestPluginPackage {
  return { manifest: { id: PERSONAL, version, fingerprint } };
}

/** 等下一张卡出来。 */
function nextCard(): Promise<ConfirmCard> {
  const { promise, resolve } = Promise.withResolvers<ConfirmCard>();
  const stop = context.cards.onChange(({ changed }) => {
    const [card] = changed;
    if (card !== undefined) {
      stop();
      resolve(card);
    }
  });
  return promise;
}

/** 等出一条这个码的提示。 */
function nextNotice(code: string): Promise<PluginNotice> {
  const { promise, resolve } = Promise.withResolvers<PluginNotice>();
  const stop = context.notices.onChange(() => {
    const found = context.notices.current([]).find(({ problem }) => problem.code === code);
    if (found !== undefined) {
      stop();
      resolve(found);
    }
  });
  return promise;
}

// 插件服务记的「加载前核出文件被改过」
function tamperedAt(id: string, version: string): LoadProblem {
  return { id, version, problem: { code: 'files-tampered' }, at: '2026-12-11T00:00:00.000Z' };
}

/** 导入这个包，等卡。 */
async function importedCard(path: string): Promise<ConfirmCard> {
  const card = nextCard();
  await context.operations.importLocal({ kind: 'path', path });
  return card;
}

/** 确认这张卡，等这个插件的操作结束。 */
async function confirmed(card: ConfirmCard, id: string): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = context.queue.onChange(() => {
    if (context.queue.operationOf(id) === undefined) {
      stop();
      resolve();
    }
  });
  await context.operations.confirm(card.id, { unchecked: [] });
  await promise;
}

/** 导入、确认、等换完。 */
async function importConfirmed(path: string, id = PERSONAL): Promise<ConfirmCard> {
  const card = await importedCard(path);
  await confirmed(card, id);
  return card;
}

async function installedPlugin(id = PERSONAL) {
  return (await context.store.read()).state.plugins[id];
}

// trash-pending/ 里剩下的；一次都没挪进去过时它不在
async function pendingTrashLeft(): Promise<string[]> {
  return readdir(context.store.paths.trashPending).catch(() => []);
}

async function stagingLeft(): Promise<string[]> {
  return (await readdir(context.store.paths.staging)).filter((name) => name !== 'downloads');
}

describe('本地导入的七种比较结果各自怎么换上（需求 0256 B4）', () => {
  test('新装：卡上 import / new / 路径，个人插件带 not-official；确认后来源 local、换上；包原样留着', async () => {
    const path = await packageFile('x.oaplugin', personal(V1));
    const card = await importConfirmed(path);
    expect(card.items).toEqual([
      expect.objectContaining({
        reason: 'asked',
        change: 'import',
        imported: { comparison: 'new', path },
        plugin: expect.objectContaining({ id: PERSONAL, kind: 'personal', version: V1 }),
        trust: ['page-code', 'not-official'],
      }),
    ]);
    expect(card.problems).toEqual([]);
    expect(await installedPlugin()).toMatchObject({
      kind: 'personal',
      origin: 'local',
      current: { version: V1 },
    });
    expect(context.steps).toEqual([`换上 ${PERSONAL} ${V1}`]);
    expect(await readdir(join(context.root, '下载', '我的 插件'))).toEqual(['x.oaplugin']);
    expect(await stagingLeft()).toEqual([]);
  });

  test('升级：原来的成了上一个，不记跳过', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    const card = await importConfirmed(await packageFile('v2.oaplugin', personal(V2)));
    expect(card.items[0]).toMatchObject({ current: V1, imported: { comparison: 'upgrade' } });
    expect(await installedPlugin()).toMatchObject({
      current: { version: V2 },
      previous: { version: V1 },
    });
    expect((await installedPlugin())?.skipped).toBeUndefined();
  });

  test('版本过低：强制覆盖以后换上旧的，被换下的记成跳过的版本', async () => {
    await importConfirmed(await packageFile('v2.oaplugin', personal(V2)));
    const card = await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    expect(card.items[0]?.imported?.comparison).toBe('downgrade');
    expect(await installedPlugin()).toMatchObject({
      current: { version: V1 },
      previous: { version: V2 },
      skipped: V2,
    });
  });

  test('换通道（beta → alpha，版本号变小）：换上，不记跳过', async () => {
    await importConfirmed(await packageFile('beta.oaplugin', personal(V1)));
    const card = await importConfirmed(
      await packageFile('alpha.oaplugin', personal('0.1.0-alpha')),
    );
    expect(card.items[0]?.imported?.comparison).toBe('channel');
    expect(await installedPlugin()).toMatchObject({
      current: { version: '0.1.0-alpha' },
      previous: { version: V1 },
    });
    expect((await installedPlugin())?.skipped).toBeUndefined();
  });

  test('已经装了：卡上 problems 是 already-installed，确认回 INVALID_INPUT；取消后解开的目录删掉', async () => {
    const path = await packageFile('v1.oaplugin', personal(V1));
    await importConfirmed(path);
    const card = await importedCard(path);
    expect(card.items[0]?.imported?.comparison).toBe('installed');
    expect(card.problems).toEqual([{ id: PERSONAL, problem: { code: 'already-installed' } }]);
    await expect(context.operations.confirm(card.id, { unchecked: [] })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    const finished = Promise.withResolvers<void>();
    context.queue.onChange(() => {
      if (context.queue.operationOf(PERSONAL) === undefined) {
        finished.resolve();
      }
    });
    context.operations.cancel(card.operationId);
    await finished.promise;
    expect(await stagingLeft()).toEqual([]);
    expect(context.cards.list()).toEqual([]);
  });

  test('已经装了、可现在这一版文件坏了（需求 0260）：不报 already-installed，确认后换掉坏的那份（进废纸篓）、换上', async () => {
    const path = await packageFile('v1.oaplugin', personal(V1));
    await importConfirmed(path);
    context.loadProblems.push(tamperedAt(PERSONAL, V1));
    context.steps.length = 0;
    const card = await importConfirmed(path);
    expect(card.items[0]?.imported?.comparison).toBe('installed');
    expect(card.problems).toEqual([]);
    expect(context.steps).toEqual([`撤掉 ${PERSONAL}`, `换上 ${PERSONAL} ${V1}`]);
    expect(await readdir(context.trashBin)).toEqual([expect.stringContaining(`${PERSONAL}-${V1}`)]);
    expect(await installedPlugin()).toMatchObject({ current: { version: V1 } });
    expect((await installedPlugin())?.previous).toBeUndefined();
  });

  test('就是上一个：确认以后跟「回到上一个版本」一样（两版对调、换下的记跳过），解开的目录删掉', async () => {
    const v1 = await packageFile('v1.oaplugin', personal(V1));
    await importConfirmed(v1);
    await importConfirmed(await packageFile('v2.oaplugin', personal(V2)));
    const card = await importConfirmed(v1);
    expect(card.items[0]?.imported?.comparison).toBe('previous');
    expect(await installedPlugin()).toMatchObject({
      current: { version: V1 },
      previous: { version: V2 },
      skipped: V2,
    });
    expect(context.steps.at(-1)).toBe(`换上 ${PERSONAL} ${V1}`);
    expect(await stagingLeft()).toEqual([]);
  });

  test('同号不同内容（现在用的）：先撤掉、旧目录挪开、放新的、记新指纹、换上，再把旧的移进废纸篓；现在用的没变，不记跳过', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    context.steps.length = 0;
    const card = await importConfirmed(
      await packageFile('v1-again.oaplugin', personal(V1, 'fp-new')),
    );
    expect(card.items[0]?.imported?.comparison).toBe('replace');
    expect(context.steps).toEqual([`撤掉 ${PERSONAL}`, `换上 ${PERSONAL} ${V1}`]);
    expect(await readdir(context.trashBin)).toEqual([expect.stringContaining(`${PERSONAL}-${V1}`)]);
    expect(await installedPlugin()).toMatchObject({
      current: { version: V1, fingerprint: 'fp-new' },
    });
    expect((await context.store.manifestOf(PERSONAL, V1))?.fingerprint).toBe('fp-new');
    expect((await installedPlugin())?.skipped).toBeUndefined();
  });

  test('同号不同内容（上一个）：旧的上一个进废纸篓，新内容成了现在用的、被换下的记跳过（跟回到上一个版本一个口径，一审 S2）；不撤掉在跑的那个', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    await importConfirmed(await packageFile('v2.oaplugin', personal(V2)));
    context.steps.length = 0;
    await importConfirmed(await packageFile('v1-again.oaplugin', personal(V1, 'fp-new')));
    expect(context.steps).toEqual([`换上 ${PERSONAL} ${V1}`]);
    expect(await readdir(context.trashBin)).toHaveLength(1);
    expect(await installedPlugin()).toMatchObject({
      current: { version: V1, fingerprint: 'fp-new' },
      previous: { version: V2 },
      skipped: V2,
    });
  });

  test('同号不同内容、旧目录移不进废纸篓：挪进 trash-pending/，出「有文件夹没能移进废纸篓」', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    context.isTrashRefused = true;
    await importConfirmed(await packageFile('v1-again.oaplugin', personal(V1, 'fp-new')));
    expect(await readdir(context.store.paths.trashPending)).toHaveLength(1);
    expect(context.notices.current([]).map(({ problem }) => problem.code)).toContain(
      'pending-trash',
    );
    expect((await installedPlugin())?.current.fingerprint).toBe('fp-new');
  });
});

describe('拆不开、核不过的不出卡（需求 0256 B5）', () => {
  test.each([
    { name: '不是 zip', write: 'text', code: 'bad-package' },
    { name: '文件被改过', request: { ...personal(V1), isTampered: true }, code: 'bad-package' },
    {
      name: '签名不是我们的',
      request: { manifest: { id: OFFICIAL }, signedBy: OTHER_KEY },
      code: 'bad-signature',
    },
    { name: 'openatelier. 开头没签名', request: { manifest: { id: OFFICIAL } }, code: 'impostor' },
    {
      name: '系统插件',
      request: { manifest: { id: OFFICIAL, kind: 'system' }, signedBy: OUR_KEY },
      code: 'system-not-trusted',
    },
    {
      name: '接口级别比软件新',
      request: {
        manifest: { id: PERSONAL, pluginApi: { page: PLUGIN_API_LEVELS.page.level + 1 } },
      },
      code: 'api-too-new',
    },
    {
      name: '给别的平台打的',
      request: { manifest: { id: PERSONAL, platform: 'win32-x64', hasNative: true } },
      code: 'no-package-for-platform',
    },
  ] as const)(
    '$name：出 import-rejected（带原因码、不带插件），staging 空、插件仓没变、包还在',
    async (row) => {
      const path =
        'request' in row
          ? await packageFile('bad.oaplugin', row.request)
          : join(context.root, '不是包.oaplugin');
      if (!('request' in row)) {
        await writeFile(path, '这不是插件包');
      }
      const rejected = nextNotice('import-rejected');
      const { operationId } = await context.operations.importLocal({ kind: 'path', path });
      const notice = await rejected;
      expect(notice.pluginId).toBeUndefined();
      expect(notice.operationId).toBe(operationId);
      expect(notice.problem.params).toMatchObject({ cause: row.code });
      expect(context.cards.list()).toEqual([]);
      expect(await stagingLeft()).toEqual([]);
      expect((await context.store.read()).state.plugins).toEqual({});
      expect(await readdir(join(path, '..'))).toContain(basename(path));
    },
  );

  test('当场就挡的：不是绝对路径、不是文件 INVALID_INPUT，不在 NOT_FOUND，比解包上限大 INVALID_INPUT；不开操作', async () => {
    const importOf = (path: string) => context.operations.importLocal({ kind: 'path', path });
    await expect(importOf('下载/x.oaplugin')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(importOf(context.root)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(importOf(join(context.root, '没有.oaplugin'))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const huge = join(context.root, '太大.oaplugin');
    await writeFile(huge, '');
    await truncate(huge, MAX_UNPACKED_BYTES + 1);
    await expect(importOf(huge)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(context.notices.current([])).toEqual([]);
  });
});

describe('导入的操作和再核（需求 0256 B7）', () => {
  test('两个导入读出同一个插件：后一个结束、出 operation-failed，前一个照常出卡、能装', async () => {
    const first = nextCard();
    await context.operations.importLocal({
      kind: 'path',
      path: await packageFile('a.oaplugin', personal(V1)),
    });
    const card = await first;
    const failed = nextNotice('operation-failed');
    const second = await context.operations.importLocal({
      kind: 'path',
      path: await packageFile('b.oaplugin', personal(V2)),
    });
    expect((await failed).operationId).toBe(second.operationId);
    expect((await failed).problem.params).toMatchObject({
      cause: expect.stringContaining('正在进行别的操作'),
    });
    expect(context.cards.list().map(({ id }) => id)).toEqual([card.id]);
    await confirmed(card, PERSONAL);
    expect((await installedPlugin())?.current.version).toBe(V1);
    expect(await stagingLeft()).toEqual([]);
  });

  test('卡挂着时同号的内容被别的导入换了（比较结果变了）：确认回 CONFLICT「情况变了」、卡撤掉', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    await importConfirmed(await packageFile('v2.oaplugin', personal(V2)));
    const stale = await importedCard(await packageFile('v1-same.oaplugin', personal(V1)));
    expect(stale.items[0]?.imported?.comparison).toBe('previous');
    // 别的导入不经队列直接动不了这个插件（它被占着）：模拟别处换掉了上一个的内容，改的是 installed.json 里的指纹
    const reading = await context.store.read();
    const plugin = reading.state.plugins[PERSONAL];
    if (plugin?.previous === undefined) {
      throw new Error('上一个应该在');
    }
    plugin.previous = { ...plugin.previous, fingerprint: 'fp-other' };
    await context.store.write(reading.state);
    await expect(context.operations.confirm(stale.id, { unchecked: [] })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: '情况变了，重新点一次',
    });
    expect(context.cards.list()).toEqual([]);
  });
});

/** 等这个插件的操作结束。 */
function finishedFor(id: string): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = context.queue.onChange(() => {
    if (context.queue.operationOf(id) === undefined) {
      stop();
      resolve();
    }
  });
  return promise;
}

describe('同号不同内容出错时换回来（需求 0256 一审 M1）', () => {
  test.each(['set-aside', 'place', 'record'] as const)(
    '%s 出错：旧目录挪回原位，照原来的记录换回来，跑的还是旧内容；出 operation-failed，staging、trash-pending 不留东西',
    async (fault) => {
      await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
      context.steps.length = 0;
      context.faults.add(fault);
      const failed = nextNotice('operation-failed');
      await importConfirmed(await packageFile('v1-again.oaplugin', personal(V1, 'fp-new')));
      expect((await failed).problem.params).toMatchObject({
        cause: expect.stringContaining('故意出错'),
      });
      expect(context.steps).toEqual([`撤掉 ${PERSONAL}`, `换上 ${PERSONAL} ${V1}`]);
      expect((await installedPlugin())?.current.fingerprint).toBe(`fp-${V1}`);
      expect((await context.store.manifestOf(PERSONAL, V1))?.fingerprint).toBe(`fp-${V1}`);
      expect(await stagingLeft()).toEqual([]);
      expect(await pendingTrashLeft()).toEqual([]);
      expect(await readdir(context.trashBin)).toEqual([]);
    },
  );

  test('新的放好、记上以后挪开的那份移不进废纸篓：新内容照常换上，挪开的那份留在 trash-pending/、出 pending-trash（跟卸载一个口径）', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    context.steps.length = 0;
    context.faults.add('trash');
    const pending = nextNotice('pending-trash');
    await importConfirmed(await packageFile('v1-again.oaplugin', personal(V1, 'fp-new')));
    await pending;
    expect(context.steps).toEqual([`撤掉 ${PERSONAL}`, `换上 ${PERSONAL} ${V1}`]);
    expect((await installedPlugin())?.current.fingerprint).toBe('fp-new');
    expect((await context.store.manifestOf(PERSONAL, V1))?.fingerprint).toBe('fp-new');
    expect(await pendingTrashLeft()).toEqual([expect.stringContaining(`${PERSONAL}-${V1}`)]);
    expect(
      context.notices.current([]).filter(({ problem }) => problem.code === 'operation-failed'),
    ).toEqual([]);
  });

  test('崩在挪开以后、记上之前：下次启动整理插件仓，挪开的那份进了废纸篓，没被删（复审 M2）', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    await context.store.setAside(PERSONAL, V1);
    const restarted = new PluginStore({
      home: context.home,
      logger: { warn: () => undefined },
      moveToTrash: async (path) => {
        await rename(path, join(context.trashBin, `${randomUUID()}-${basename(path)}`));
      },
    });
    await restarted.startUp();
    expect(await pendingTrashLeft()).toEqual([]);
    const [trashed] = await readdir(context.trashBin);
    expect(trashed).toContain(`${PERSONAL}-${V1}`);
    const kept = await readdir(join(context.trashBin, trashed ?? ''));
    expect(kept).toEqual(expect.arrayContaining(['plugin.json', 'page.js']));
  });
});

describe('导入跟市场装撞上同一个插件（需求 0256 一审 S5）', () => {
  const MARKET = 'tester.market';
  const marketPackage = (): Promise<string> =>
    packageFile('m.oaplugin', { manifest: { id: MARKET, version: V1, fingerprint: 'f' } });

  test('导入先占上（等确认）：市场装回 CONFLICT「正在进行别的操作」，导入的卡照旧', async () => {
    context.catalog.set(MARKET, pluginEntryOf(MARKET, V1));
    const card = await importedCard(await marketPackage());
    await expect(context.operations.install([MARKET])).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('正在进行别的操作'),
    });
    expect(context.cards.list().map(({ id }) => id)).toEqual([card.id]);
    const finished = finishedFor(MARKET);
    context.operations.cancel(card.operationId);
    await finished;
  });

  test('市场装先开了（下载中）：导入读出同一个插件，这次导入结束、出 operation-failed；市场装照旧在下载', async () => {
    context.catalog.set(MARKET, pluginEntryOf(MARKET, V1));
    const { operationId } = await context.operations.install([MARKET]);
    const failed = nextNotice('operation-failed');
    await context.operations.importLocal({ kind: 'path', path: await marketPackage() });
    expect((await failed).problem.params).toMatchObject({
      cause: expect.stringContaining('正在进行别的操作'),
    });
    expect(context.queue.operationOf(MARKET)).toMatchObject({
      id: operationId,
      step: { kind: 'downloading' },
    });
    expect(context.cards.list()).toEqual([]);
    expect(await stagingLeft()).toEqual([]);
    const finished = finishedFor(MARKET);
    context.operations.cancel(operationId);
    await finished;
  });
});

describe('重新装一次（需求 0260）', () => {
  test('文件没坏：CONFLICT；没装：NOT_FOUND；总清单里是别的版本：INVALID_INPUT（出路是更新）；接口级别对不上不算坏', async () => {
    await expect(context.operations.reinstall(OFFICIAL)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    await expect(context.operations.reinstall(PERSONAL)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    context.loadProblems.push({ ...tamperedAt(PERSONAL, V1), problem: { code: 'api-too-new' } });
    await expect(context.operations.reinstall(PERSONAL)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    context.loadProblems.splice(0, 1, tamperedAt(PERSONAL, V1));
    await expect(context.operations.reinstall(PERSONAL)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    context.catalog.set(PERSONAL, pluginEntryOf(PERSONAL, V2));
    await expect(context.operations.reinstall(PERSONAL)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  test('坏了、总清单里正好是这一版：开一次装的操作（下载中），取消就结束、什么都没变', async () => {
    await importConfirmed(await packageFile('v1.oaplugin', personal(V1)));
    context.loadProblems.push(tamperedAt(PERSONAL, V1));
    context.catalog.set(PERSONAL, pluginEntryOf(PERSONAL, V1));
    const before = await installedPlugin();
    const { operationId } = await context.operations.reinstall(PERSONAL);
    expect(context.queue.operationOf(PERSONAL)).toMatchObject({
      id: operationId,
      step: { kind: 'downloading' },
    });
    const finished = Promise.withResolvers<void>();
    context.queue.onChange(() => {
      if (context.queue.operationOf(PERSONAL) === undefined) {
        finished.resolve();
      }
    });
    context.operations.cancel(operationId);
    await finished.promise;
    expect(await installedPlugin()).toEqual(before);
  });
});
