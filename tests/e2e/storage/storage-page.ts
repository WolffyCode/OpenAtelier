import { expect, type Locator, type Page } from '@playwright/test';
import type { TestStorageHook } from '@openatelier/testkit';
import { CARDS, WorkbenchPage, type WorldRect } from '../canvas-shell/workbench-page.ts';

/** 存储里此刻的原始内容（`meta` 和全部记录），连同隔离表。 */
type RawDump = Awaited<ReturnType<TestStorageHook['dump']>>;

/** 要整个换进存储的 `meta` 和全部记录。 */
type StorageSeed = Parameters<TestStorageHook['seed']>[0];

/** 存储里的一条原始记录。 */
type StoredRecord = StorageSeed['records'][number];

/** 存储里一类记录的一条：key 和原始的值。 */
interface StoredEntry {
  readonly key: string;
  readonly value: unknown;
}

/**
 * 存储里此刻的样子，按画布的格式摆好（需求 0281：记录按分区存，画布在 `canvas` 分区下分列表、画布、页签内容三类）：
 * 内核的 `meta`（写入权编号、长期保存的申请结果）、画布列表那一条、画布、页签内容，连同隔离表。
 */
export interface StorageDump {
  readonly meta: unknown;
  readonly list: unknown;
  readonly canvases: readonly StoredEntry[];
  readonly tabStates: readonly StoredEntry[];
  readonly quarantine: RawDump['quarantine'];
}

/** 存储会话的状况：能编辑（写入可能有问题），或者只读和只读的原因。 */
type PersistenceStatus = ReturnType<TestStorageHook['status']>;

/** 注入的写失败按什么原因失败。 */
type FailureKind = Parameters<TestStorageHook['failWrites']>[0];

/** 能编辑、写入也没问题。 */
export const EDITING: PersistenceStatus = { mode: 'editing', problem: null };

// 跟 client-core 的 WORKBENCH_DATABASE 一样：编辑的页面写完也在同名的 BroadcastChannel 上广播
const DATABASE_NAME = 'openatelier-canvas';
// 写不进去时暂存改动的 sessionStorage 键：数据库名加 `:unsaved`（apps/web 的 indexed-db-storage.ts）
const STASH_KEY = `${DATABASE_NAME}:unsaved`;
const BROADCAST_BARRIER = 'openatelier-e2e/barrier';
const BROADCAST_RECORD = 'openatelierE2eBroadcasts';
// 卡片夹具的便签、计数器的 persistedVersion
const FIXTURE_PERSISTED_VERSION = 1;
// 种进存储的 meta 用的写入权编号：比页面拿到编辑权后的编号（至少是 1）小，
// 种完到刷新之间旧页面万一还要写，核对编号就写不进去，种好的数据不会被它盖掉
const SEED_EPOCH = 0;
// 画布在存储里的分区和三类记录（client-core 的 CANVAS_PARTITION、CANVAS_COLLECTIONS）
const CANVAS_PARTITION = 'canvas';
const COLLECTIONS = { list: 'list', canvases: 'canvases', tabStates: 'tabStates' } as const;
const LIST_KEY = 'main';
// 镜头在世界原点、100% 缩放（跟 client-core 的 HOME_CAMERA 一样）
const HOME_CAMERA = { x: 0, y: 0, zoom: 1 };

function defined<Value>(value: Value | undefined): Value {
  if (value === undefined) {
    throw new Error('页面上没有测试钩子：要跑测试构建');
  }
  return value;
}

/** 种进存储的内容页签。 */
export interface SeedTab {
  readonly id: string;
  readonly kind: 'content';
  readonly component: string;
  readonly params: Readonly<Record<string, never>>;
}

/** 种进存储的一条画布记录：坏数据的用例会故意写错字段，所以除了 id（表的 keyPath）都不限类型。 */
interface SeedCanvas {
  readonly id: string;
  readonly [field: string]: unknown;
}

/** 种进存储的一条页签内容记录：坏数据的用例会故意写错内容和版本。 */
export interface SeedTabState {
  readonly tabId: string;
  readonly canvasId: string;
  readonly component: string;
  readonly version: number;
  readonly state: unknown;
}

/** 页签在哪：页签 id 和它所在的画布。 */
interface TabLocation {
  readonly tabId: string;
  readonly canvasId: string;
}

/** 一个内容页签，组件 id 跟卡片夹具的卡片类型 id 一样（见 {@link CARDS}）。 */
export function contentTab(id: string, component: string): SeedTab {
  return { id, kind: 'content', component, params: {} };
}

/** 一张卡；不给当前页签就是第一个，不给叠放的层就是最底下那层。 */
export function seedCard(card: {
  readonly id: string;
  readonly rect: WorldRect;
  readonly z?: number;
  readonly tabs: readonly SeedTab[];
  readonly activeTabId?: string;
}): Readonly<Record<string, unknown>> {
  const activeTabId = card.activeTabId ?? card.tabs[0]?.id;
  const z = card.z ?? 0;
  return { id: card.id, rect: card.rect, z, tabs: card.tabs, activeTabId };
}

/** 一条画布记录；卡片原样放进去，可以是坏的。 */
export function canvasRecord(canvas: {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly cards: readonly unknown[];
}): SeedCanvas {
  return {
    id: canvas.id,
    name: canvas.name,
    icon: canvas.icon ?? 'code',
    camera: HOME_CAMERA,
    cards: canvas.cards,
    groupCards: {},
  };
}

/** 一条好的画布列表：按 `canvasOrder` 排，当前画布默认是第一张。 */
export function listRecord(
  canvasOrder: readonly string[],
  activeCanvasId: string | undefined = canvasOrder[0],
): Readonly<Record<string, unknown>> {
  return { activeCanvasId, canvasOrder };
}

/** 便签存下来的内容：正在写的和已保存的都是 `text`。 */
export function noteState(at: TabLocation, text: string): SeedTabState {
  return {
    ...at,
    component: CARDS.note,
    version: FIXTURE_PERSISTED_VERSION,
    state: { draft: text, saved: text },
  };
}

/** 计数器存下来的数字。 */
export function counterState(at: TabLocation, count: number): SeedTabState {
  return { ...at, component: CARDS.counter, version: FIXTURE_PERSISTED_VERSION, state: { count } };
}

function canvasRecordOf(record: Omit<StoredRecord, 'partition'>): StoredRecord {
  return { partition: CANVAS_PARTITION, ...record };
}

/**
 * 把几条记录拼成要种进存储的样子；`list` 不给就是没有画布列表那一条。给了列表就连内核的 `meta` 一起种：写入权编号 0、
 * 已经申请过长期保存，启动时不再申请。
 */
export function snapshotOf(tables: {
  readonly list?: unknown;
  readonly canvases: readonly SeedCanvas[];
  readonly tabStates?: readonly SeedTabState[];
}): StorageSeed {
  const hasList = 'list' in tables;
  const list = hasList
    ? [canvasRecordOf({ collection: COLLECTIONS.list, key: LIST_KEY, value: tables.list })]
    : [];
  return {
    meta: hasList ? { editorEpoch: SEED_EPOCH, isPersistenceGranted: false } : undefined,
    records: [
      ...list,
      ...tables.canvases.map((value) =>
        canvasRecordOf({ collection: COLLECTIONS.canvases, key: value.id, value }),
      ),
      ...(tables.tabStates ?? []).map((value) =>
        canvasRecordOf({
          collection: COLLECTIONS.tabStates,
          key: value.tabId,
          value,
          group: value.canvasId,
        }),
      ),
    ],
  };
}

function entriesIn(raw: RawDump, collection: string): StoredEntry[] {
  return raw.records
    .filter((record) => record.partition === CANVAS_PARTITION && record.collection === collection)
    .map(({ key, value }) => ({ key, value }));
}

/** 存储里此刻的原始内容按画布的格式摆好。 */
function dumpOf(raw: RawDump): StorageDump {
  return {
    meta: raw.meta,
    list: entriesIn(raw, COLLECTIONS.list).find((entry) => entry.key === LIST_KEY)?.value,
    canvases: entriesIn(raw, COLLECTIONS.canvases),
    tabStates: entriesIn(raw, COLLECTIONS.tabStates),
    quarantine: raw.quarantine,
  };
}

function canvasIdOf(value: unknown): string | undefined {
  const canvasId: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'canvasId') : undefined;
  return typeof canvasId === 'string' ? canvasId : undefined;
}

/** 把读出来的样子（改过几条以后）原样换回存储要的样子：页签内容按它的画布记组。 */
export function snapshotOfDump(dump: StorageDump): StorageSeed {
  const list =
    dump.list === undefined
      ? []
      : [canvasRecordOf({ collection: COLLECTIONS.list, key: LIST_KEY, value: dump.list })];
  return {
    meta: dump.meta,
    records: [
      ...list,
      ...dump.canvases.map(({ key, value }) =>
        canvasRecordOf({ collection: COLLECTIONS.canvases, key, value }),
      ),
      ...dump.tabStates.map(({ key, value }) =>
        canvasRecordOf({ collection: COLLECTIONS.tabStates, key, value, group: canvasIdOf(value) }),
      ),
    ],
  };
}

function touchedOf(broadcast: unknown): readonly unknown[] {
  const touched: unknown =
    typeof broadcast === 'object' && broadcast !== null
      ? Reflect.get(broadcast, 'touched')
      : undefined;
  return Array.isArray(touched) ? touched : [];
}

function fieldOf(record: unknown, field: string): unknown {
  return typeof record === 'object' && record !== null ? Reflect.get(record, field) : undefined;
}

/**
 * 一次广播（一个事务）动到了画布分区的什么：哪几张画布（画布记录的 key、页签内容记的组），动没动画布列表。
 * 跟只读的页面据此按画布重读的算法一样（client-core 的 `reloadScopeOf`）。
 */
export function canvasChangeOf(broadcast: unknown): {
  readonly canvasIds: readonly unknown[];
  readonly isListChanged: boolean;
} {
  const touched = touchedOf(broadcast).filter(
    (record) => fieldOf(record, 'partition') === CANVAS_PARTITION,
  );
  const canvasIds = touched.flatMap((record) => {
    const collection = fieldOf(record, 'collection');
    if (collection === COLLECTIONS.canvases) {
      return [fieldOf(record, 'key')];
    }
    const group = fieldOf(record, 'group');
    return collection === COLLECTIONS.tabStates && group !== undefined ? [group] : [];
  });
  return {
    canvasIds: [...new Set(canvasIds)],
    isListChanged: touched.some((record) => fieldOf(record, 'collection') === COLLECTIONS.list),
  };
}

/** 存储里某张画布的原始记录；没有时是 `undefined`。 */
export function storedCanvas(dump: StorageDump, canvasId: string): unknown {
  return dump.canvases.find((entry) => entry.key === canvasId)?.value;
}

/** 存储里某个页签内容的原始记录；没有时是 `undefined`。 */
export function storedTabState(dump: StorageDump, tabId: string): unknown {
  return dump.tabStates.find((entry) => entry.key === tabId)?.value;
}

/**
 * 端到端测试操作工作台存储的入口：在 {@link WorkbenchPage} 上加了读存储的真实内容、把存储种成要的样子、
 * 注入写失败、刷新、开第二个标签页、录下页面之间的广播。
 */
export class StoragePage extends WorkbenchPage {
  /** 页面打到控制台上的警告：存储修了坏数据会在这里留一条。 */
  readonly consoleWarnings: string[] = [];

  constructor(page: Page) {
    super(page);
    page.on('console', (message) => {
      if (message.type() === 'warning') {
        this.consoleWarnings.push(message.text());
      }
    });
  }

  /** 在同一个浏览器上下文里再开一个标签页：Web Locks、BroadcastChannel、IndexedDB 只在同一个上下文的页面之间共享。 */
  async openAnotherTab(): Promise<StoragePage> {
    const other = new StoragePage(await this.page.context().newPage());
    await other.open();
    return other;
  }

  /** 刷新页面，等工作台重新启动好。 */
  async reload(): Promise<void> {
    await this.page.reload();
    await expect(this.page.locator('body')).toHaveAttribute('data-ready', 'true');
  }

  /** 刷新页面，等它拿到编辑权（见 {@link expectEditor}）。 */
  async reloadAsEditor(): Promise<void> {
    await this.reload();
    await this.expectEditor();
  }

  async status(): Promise<PersistenceStatus> {
    return defined(await this.page.evaluate(() => globalThis.openatelierTest?.storage.status()));
  }

  /** 等存储会话到 `status`。 */
  async expectStatus(status: PersistenceStatus): Promise<void> {
    await expect.poll(() => this.status(), { message: '存储会话一直没到要的状况' }).toEqual(status);
  }

  /**
   * 等这个页面能编辑、当前画布打开了。刚刷新、刚打开的页面可能先抢不到编辑锁（旧页面的锁还没放掉），
   * 只读一下再接手；接手时整个工作台按存储重建，画布要重新打开。
   */
  async expectEditor(): Promise<void> {
    await this.expectStatus(EDITING);
    const isActiveCanvasOpen = async (): Promise<boolean> => {
      const { activeCanvasId } = await this.canvasList();
      if (activeCanvasId === null) {
        return true;
      }
      return this.page.evaluate(
        (id) => globalThis.openatelierTest?.canvas(id) !== undefined,
        activeCanvasId,
      );
    };
    await expect.poll(isActiveCanvasOpen, { message: '当前画布一直没打开' }).toBe(true);
  }

  async flush(): Promise<void> {
    await this.page.evaluate(() => globalThis.openatelierTest?.storage.flush());
  }

  async dump(): Promise<StorageDump> {
    return dumpOf(
      defined(await this.page.evaluate(() => globalThis.openatelierTest?.storage.dump())),
    );
  }

  async failWrites(kind: FailureKind, count: number): Promise<void> {
    await this.page.evaluate(
      ([failure, times]) => globalThis.openatelierTest?.storage.failWrites(failure, times),
      [kind, count] as const,
    );
  }

  async bumpVersion(): Promise<void> {
    await this.page.evaluate(() => globalThis.openatelierTest?.storage.bumpVersion());
  }

  /** 工作台日志里的警告。 */
  warnings(): Promise<string[]> {
    return this.page.evaluate(() => globalThis.openatelierTest?.warnings() ?? []);
  }

  /** sessionStorage 里暂存着的、还没写进存储的改动；没有时是 `null`。 */
  stash(): Promise<string | null> {
    return this.page.evaluate((key) => sessionStorage.getItem(key), STASH_KEY);
  }

  /**
   * 等这个能编辑的页面静下来：首次启动申请长期保存的结果写进了 meta，空闲时做的启动清扫做完了，
   * 没写的布局和内容都写掉了。之后它不会再自己往存储里写东西，读到的就是测试摆好的样子，
   * 注入的写失败也不会被清扫用掉。
   */
  async settle(): Promise<void> {
    await expect
      .poll(async () => (await this.dump()).meta, { message: '申请长期保存的结果一直没记进 meta' })
      .toMatchObject({ isPersistenceGranted: expect.any(Boolean) });
    // 跟页面排启动清扫的办法一样排一个空闲回调：先排的先跑，它跑的时候清扫的事务已经开了，
    // 后面 dump 的事务排在清扫后面。先等一帧：无头的 Chromium 在点击之后、下一帧画出来之前
    // 不给空闲期（实测点过画布列表后空闲回调一直不来，请求一帧就来了），不等这一帧会一直卡着
    await this.page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestIdleCallback(resolve));
    });
    await this.dump();
    await this.flush();
  }

  /** 等页面静下来，把存储整个换成 `snapshot`，再刷新：页面按种进去的数据启动，拿到编辑权。 */
  async seedAndReload(snapshot: StorageSeed): Promise<void> {
    await this.settle();
    await this.seed(snapshot);
    await this.reloadAsEditor();
  }

  /** 不经核对把存储整个换成 `snapshot`，不广播；页面要刷新才按它启动。 */
  async seed(snapshot: StorageSeed): Promise<void> {
    await this.page.evaluate((value) => globalThis.openatelierTest?.storage.seed(value), snapshot);
  }

  /** 顶上那条存储的提示条（只读、写不进去时才有）。 */
  get banner(): Locator {
    return this.page.locator('[data-warning]');
  }

  /** 卡里计数器显示的数字。 */
  counterDisplay(cardId: string): Locator {
    return this.card(cardId).getByRole('status', { name: '计数器' });
  }

  /** 卡里便签的输入框。 */
  noteBox(cardId: string): Locator {
    return this.card(cardId).getByRole('textbox', { name: '便签' });
  }

  /** 从现在起录下这个页面收到的存储广播：编辑的页面每写成一个事务广播一条。 */
  async recordBroadcasts(): Promise<void> {
    await this.page.evaluate(
      ([name, key]) => {
        const received: unknown[] = [];
        const channel = new BroadcastChannel(name);
        channel.addEventListener('message', (event: MessageEvent) => received.push(event.data));
        Reflect.set(globalThis, key, { channel, received });
      },
      [DATABASE_NAME, BROADCAST_RECORD] as const,
    );
  }

  /**
   * 从 {@link recordBroadcasts} 起收到的广播。先在同一个频道上发一条「栅栏」、等它到：同一个页面里先发的先到，
   * 栅栏之前的就是此刻已经发出的全部，不会漏掉还在路上的。
   */
  async recordedBroadcasts(): Promise<unknown[]> {
    await this.page.evaluate(([name, barrier]) => new BroadcastChannel(name).postMessage(barrier), [
      DATABASE_NAME,
      BROADCAST_BARRIER,
    ] as const);
    const read = (): Promise<unknown[]> =>
      this.page.evaluate((key) => {
        const recorded: unknown = Reflect.get(globalThis, key);
        const received: unknown =
          typeof recorded === 'object' && recorded !== null
            ? Reflect.get(recorded, 'received')
            : undefined;
        if (!Array.isArray(received)) {
          throw new Error('还没开始录广播');
        }
        const messages: unknown[] = received;
        return messages;
      }, BROADCAST_RECORD);
    await expect.poll(read, { message: '栅栏一直没到' }).toContain(BROADCAST_BARRIER);
    const received = await read();
    return received.slice(0, received.indexOf(BROADCAST_BARRIER));
  }
}
