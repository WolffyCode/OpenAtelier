// 卸载的先后（需求 0254 一审 M4）：插件仓和插件服务换成记顺序的假的，看先撤掉、后动盘；记不上就换回来。装、更新、退回的
// 整条路在 apps/host 的〔服务〕测试里走真实 host
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { manualTimers } from '../../fs/fs-testing.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from '../store/installed-record.ts';
import { PluginStore, type StoreChange } from '../store/plugin-store.ts';
import { OperationQueue } from './operation-queue.ts';
import { PendingCards } from './pending-cards.ts';
import { PluginDownloads } from './plugin-downloads.ts';
import { PluginNotices } from './plugin-notices.ts';
import { PluginOperations, type PluginOperationsParts } from './plugin-operations.ts';
import { CARD, contributor } from './world-testing.ts';
import { forbiddenTrash } from '../store/testing/forbidden-trash.ts';

const CARD_MANIFEST = contributor(CARD, 'official').manifest;

function installedCard(): InstalledState {
  return nextInstalled(emptyInstalled(), {
    type: 'placed',
    id: CARD,
    version: CARD_MANIFEST.version,
    fingerprint: 'f',
    kind: 'official',
    origin: 'market',
    name: CARD_MANIFEST.name,
    confirmedCapabilities: 'c',
  }).state;
}

/** 假插件仓记「卸载过」时怎样：照常记上、写盘出错抛、installed.json 读不出（之后再读是空的）。 */
type Recording = 'ok' | 'throws' | 'unreadable';

// 一个卸载要的全部：插件仓、插件服务是假的，把调到的先后记进 `steps`
function setUp(recording: Recording = 'ok') {
  const steps: string[] = [];
  let state = installedCard();
  const realStore = new PluginStore({
    home: join(tmpdir(), '不会写的 数据目录'),
    logger: { warn: () => undefined },
    moveToTrash: forbiddenTrash,
  });
  const store: PluginOperationsParts['store']['store'] = {
    read: async () => ({ state, isReadable: true }),
    apply: async (events): Promise<StoreChange> => {
      steps.push(`记 ${events.map(({ type }) => type).join('、')}`);
      if (recording === 'throws') {
        throw new Error('写不了 installed.json');
      }
      if (recording === 'unreadable') {
        state = emptyInstalled();
        return { isRecorded: false, state, runtimeEffects: [], pendingTrash: 0 };
      }
      state = events.reduce((current, event) => nextInstalled(current, event).state, state);
      return { isRecorded: true, state, runtimeEffects: [], pendingTrash: 0 };
    },
    manifestOf: async () => CARD_MANIFEST,
    place: () => Promise.reject(new Error('卸载不放东西')),
    trashFromPending: () => Promise.reject(new Error('卸载的版本目录由状态机的副作用移')),
    setAside: () => Promise.reject(new Error('卸载不替换版本目录')),
    putBack: () => Promise.reject(new Error('卸载不替换版本目录')),
    paths: realStore.paths,
    ensureStaging: () => Promise.reject(new Error('卸载不下载')),
  };
  const queue = new OperationQueue(manualTimers());
  const cards = new PendingCards();
  const notices = new PluginNotices(() => 0);
  const operations = new PluginOperations({
    store: {
      store,
      expectation: {
        publicKey: null,
        pluginApi: PLUGIN_API_LEVELS,
      },
      dataLocators: { data: [], secrets: () => [] },
      seeds: undefined,
    },
    plugins: {
      remove: async (id) => {
        steps.push(`撤掉 ${id}`);
      },
      useStoreVersion: async (id) => {
        steps.push(`换上 ${id}`);
        return { ok: true };
      },
      loadProblems: () => [],
    },
    catalog: { entries: () => new Map(), latestOf: () => null, hasUpdate: () => false },
    downloads: new PluginDownloads({
      store: realStore,
      baseUrl: 'http://127.0.0.1:9',
      agent: undefined,
    }),
    feed: undefined,
    queue,
    cards,
    notices,
    list: { refresh: () => undefined },
    timers: { now: () => 0 },
    logger: { warn: () => undefined, info: () => undefined },
  });
  return {
    steps,
    operations,
    queue,
    cards,
    notices,
    /** 别的操作改了 installed.json：直接换掉假插件仓里的记录。 */
    replaceState: (next: InstalledState) => {
      state = next;
    },
  };
}

// 卸载演示卡：等卡、确认、等操作结束。给了 `whileQueued`，确认前先关上队列（软件换包前），确认后在排队时调它，再打开
async function uninstallConfirmed(
  context: ReturnType<typeof setUp>,
  whileQueued?: () => void,
): Promise<void> {
  const { operations, queue, cards } = context;
  const { promise: carded, resolve } = Promise.withResolvers<string>();
  const stop = cards.onChange(({ changed }) => {
    const [card] = changed;
    if (card !== undefined) {
      resolve(card.id);
    }
  });
  await operations.uninstall(CARD);
  const cardId = await carded;
  stop();
  const { promise: finished, resolve: done } = Promise.withResolvers<void>();
  queue.onChange(() => {
    if (queue.operationOf(CARD) === undefined) {
      done();
    }
  });
  if (whileQueued !== undefined) {
    queue.holdForAppSwap();
  }
  await operations.confirm(cardId, { unchecked: [] });
  if (whileQueued !== undefined) {
    whileQueued();
    queue.release();
  }
  await finished;
}

describe('卸载的先后（需求 0254 一审 M4）', () => {
  test('先撤掉插件，再记「卸载过」、动盘（版本目录、密钥进废纸篓都在 apply 里）', async () => {
    const context = setUp();
    await uninstallConfirmed(context);
    expect(context.steps).toEqual([`撤掉 ${CARD}`, '记 uninstalled']);
  });

  test('记不上：把它换回来，出一条「没做完」', async () => {
    const context = setUp('throws');
    await uninstallConfirmed(context);
    expect(context.steps).toEqual([`撤掉 ${CARD}`, '记 uninstalled', `换上 ${CARD}`]);
    expect(context.notices.current([]).map(({ problem }) => problem.code)).toEqual([
      'operation-failed',
    ]);
  });

  test('installed.json 读不出（没记上）：照撤掉之前的记录把它换回来，出一条「没做完」（一审留的第 2 条）', async () => {
    const context = setUp('unreadable');
    await uninstallConfirmed(context);
    expect(context.steps).toEqual([`撤掉 ${CARD}`, '记 uninstalled', `换上 ${CARD}`]);
    expect(context.notices.current([]).map(({ problem }) => problem.code)).toEqual([
      'operation-failed',
    ]);
  });
});

describe('排到队、真换上之前再核（一审 M1 的第二个调用点）', () => {
  test('确认以后排着队（软件换包前队列关着），这期间插件变了：打开后回「情况变了」，什么都不动', async () => {
    const context = setUp();
    const stopped = nextInstalled(installedCard(), { type: 'disabled', id: CARD }).state;
    await uninstallConfirmed(context, () => context.replaceState(stopped));
    expect(context.steps).toEqual([]);
    expect(context.notices.current([])).toEqual([
      expect.objectContaining({
        pluginId: CARD,
        problem: expect.objectContaining({
          code: 'operation-failed',
          params: { cause: '情况变了，重新点一次' },
        }),
      }),
    ]);
  });
});
