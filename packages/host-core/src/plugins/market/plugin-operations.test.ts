// 卸载的先后（需求 0254 一审 M4）：插件仓和插件服务换成记顺序的假的，看先撤掉、后动盘；记不上就换回来。装、更新、退回的
// 整条路在 apps/host 的〔服务〕测试里走真实 host
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// 一个卸载要的全部：插件仓、插件服务是假的，把调到的先后记进 `steps`
function setUp(options: { readonly isRecordBroken?: boolean } = {}) {
  const steps: string[] = [];
  let state = installedCard();
  const realStore = new PluginStore({
    home: join(tmpdir(), '不会写的 数据目录'),
    logger: { warn: () => undefined },
  });
  const store: PluginOperationsParts['store']['store'] = {
    read: async () => ({ state, isReadable: true }),
    apply: async (events): Promise<StoreChange> => {
      steps.push(`记 ${events.map(({ type }) => type).join('、')}`);
      if (options.isRecordBroken === true) {
        throw new Error('写不了 installed.json');
      }
      state = events.reduce((current, event) => nextInstalled(current, event).state, state);
      return { isRecorded: true, state, runtimeEffects: [], pendingTrash: 0 };
    },
    manifestOf: async () => CARD_MANIFEST,
    place: () => Promise.reject(new Error('卸载不放东西')),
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
        pluginApi: { host: { level: 2, minLevel: 2 }, page: { level: 2, minLevel: 2 } },
      },
      dataLocators: { data: [], secrets: () => [] },
    },
    plugins: {
      remove: async (id) => {
        steps.push(`撤掉 ${id}`);
      },
      useStoreVersion: async (id) => {
        steps.push(`换上 ${id}`);
        return { ok: true };
      },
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
    logger: { warn: () => undefined },
  });
  return { steps, operations, queue, cards, notices };
}

async function uninstallConfirmed(context: ReturnType<typeof setUp>): Promise<void> {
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
  await operations.confirm(cardId, { unchecked: [] });
  await finished;
}

describe('卸载的先后（需求 0254 一审 M4）', () => {
  test('先撤掉插件，再记「卸载过」、动盘（版本目录、密钥进废纸篓都在 apply 里）', async () => {
    const context = setUp();
    await uninstallConfirmed(context);
    expect(context.steps).toEqual([`撤掉 ${CARD}`, '记 uninstalled']);
  });

  test('记不上：把它换回来，出一条「没做完」', async () => {
    const context = setUp({ isRecordBroken: true });
    await uninstallConfirmed(context);
    expect(context.steps).toEqual([`撤掉 ${CARD}`, '记 uninstalled', `换上 ${CARD}`]);
    expect(context.notices.current([]).map(({ problem }) => problem.code)).toEqual([
      'operation-failed',
    ]);
  });
});
