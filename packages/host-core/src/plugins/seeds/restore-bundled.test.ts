// 装回软件自带的（需求 0268，业务机制第 6.3 节）：插件仓和种子是真的，插件服务换成记顺序的假的；不下载，下载地址是连不上的
import { join } from 'node:path';
import type { ConfirmCard, PluginId } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { manualTimers } from '../../fs/fs-testing.ts';
import { OperationQueue } from '../market/operation-queue.ts';
import { PendingCards } from '../market/pending-cards.ts';
import { PluginDownloads } from '../market/plugin-downloads.ts';
import { PluginNotices } from '../market/plugin-notices.ts';
import { EMPTY_CATALOG, recordingPluginService } from '../market/market-testing.ts';
import { PluginOperations } from '../market/plugin-operations.ts';
import type { BundledSeeds } from './bundled-seeds.ts';
import {
  createSeedsWorld,
  NO_DATA,
  SEEDS_TEST_KEY,
  writeSeeds,
  type SeededApp,
  type SeedsWorld,
} from './seeds-testing.ts';

const CANVAS = 'openatelier.test-canvas';
const SIDEBAR = 'openatelier.test-sidebar';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
const UNREACHABLE = 'http://127.0.0.1:9';

let world: SeedsWorld;
let app: SeededApp;

beforeEach(async () => {
  world = await createSeedsWorld();
  await writeSeeds(join(world.root, 'app'), [{ id: CANVAS, version: V1 }]);
  app = world.openApp(join(world.root, 'app'));
  await app.seed();
});

afterEach(async () => {
  await world.remove();
});

function operationsOver(seeds: BundledSeeds | undefined) {
  const steps: string[] = [];
  const queue = new OperationQueue(manualTimers());
  const cards = new PendingCards();
  const notices = new PluginNotices(() => 0);
  const operations = new PluginOperations({
    store: {
      store: app.store,
      expectation: { publicKey: SEEDS_TEST_KEY.publicKey, pluginApi: PLUGIN_API_LEVELS },
      dataLocators: NO_DATA,
      seeds,
    },
    plugins: recordingPluginService(steps),
    catalog: EMPTY_CATALOG,
    downloads: new PluginDownloads({ store: app.store, baseUrl: UNREACHABLE, agent: undefined }),
    feed: undefined,
    queue,
    cards,
    notices,
    list: { refresh: () => undefined },
    timers: { now: () => 0 },
    logger: { warn: () => undefined, info: () => undefined },
  });
  return { operations, queue, cards, notices, steps };
}

type Operations = ReturnType<typeof operationsOver>;

/** 点「装回软件自带的」，等卡出来。 */
async function restoreAndWaitForCard(context: Operations, ids: PluginId[]): Promise<ConfirmCard> {
  const { promise, resolve } = Promise.withResolvers<ConfirmCard>();
  const stop = context.cards.onChange(({ changed }) => {
    const [card] = changed;
    if (card !== undefined) {
      resolve(card);
    }
  });
  await context.operations.restoreBundled(ids);
  const card = await promise;
  stop();
  return card;
}

async function confirmAndWait(context: Operations, card: ConfirmCard): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  context.queue.onChange(() => {
    if (context.queue.operationOf(CANVAS) === undefined) {
      resolve();
    }
  });
  await context.operations.confirm(card.id, { unchecked: [] });
  await promise;
}

describe('装回软件自带的（需求 0268）', () => {
  test('自带的比现在用的旧：卡上写装回、写明现在用的是哪版；确认后换上、来源记 bundled，原来的记成跳过的', async () => {
    await world.installFromMarket(app.store, { id: CANVAS, version: V2 });
    const context = operationsOver(app.seeds);
    const card = await restoreAndWaitForCard(context, [CANVAS]);
    expect(card.problems).toEqual([]);
    expect(card.items).toHaveLength(1);
    expect(card.items[0]).toMatchObject({
      change: 'restore-bundled',
      plugin: { id: CANVAS, version: V1 },
      current: V2,
    });
    await confirmAndWait(context, card);
    const canvas = (await app.store.read()).state.plugins[CANVAS];
    expect(canvas).toMatchObject({
      origin: 'bundled',
      current: { version: V1 },
      previous: { version: V2 },
      skipped: V2,
    });
    expect(context.steps).toEqual([`换上 ${CANVAS}`]);
    expect((await app.store.verifyBeforeLoad(CANVAS, V1, SEEDS_TEST_KEY.publicKey)).ok).toBe(true);
  });

  test('现在用的就是自带的那一版、文件没坏：不出卡，回 INVALID_INPUT', async () => {
    const { operations } = operationsOver(app.seeds);
    await expect(operations.restoreBundled([CANVAS])).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  test('安装包没带它、软件没带插件包：回 NOT_FOUND', async () => {
    await expect(
      operationsOver(app.seeds).operations.restoreBundled([SIDEBAR]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      operationsOver(undefined).operations.restoreBundled([CANVAS]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('核得过的种子（需求 0271）', () => {
  test('包坏了的那个不报版本：插件列表就不给装回它（0289 发现）；核一次以后都用这一份', async () => {
    const directory = join(world.root, 'broken');
    await writeSeeds(directory, [
      { id: CANVAS, version: V1 },
      { id: SIDEBAR, version: V2, isCorrupted: true },
    ]);
    const broken = world.openApp(directory);
    const versions = await broken.seeds.verifiedVersions(broken.store);
    expect([...versions]).toEqual([[CANVAS, V1]]);
    expect(world.warnings.some((line) => line.includes(SIDEBAR))).toBe(true);
    expect(await broken.seeds.verifiedVersions(broken.store)).toBe(versions);
  });
});
