import {
  changeOf,
  epochOf,
  META_KEY,
  migrateRecords,
  parseStashedWrites,
  stashedRecordOf,
  StorageWriteError,
  STORE_NAMES,
  type StashedWrites,
  type StorageChange,
  type StorageFailureKind,
  type StorageOpening,
  type StorageSchema,
  type StorageUpdate,
  type StoredSnapshot,
  type WorkbenchStorage,
  type WriteBatch,
} from '@openatelier/client-core';
import {
  ALL_STORES,
  applyBatch,
  createStores,
  openAtCurrentVersion,
  readSnapshot,
  requestResult,
  transactionDone,
} from './idb-requests.ts';

/** {@link openIndexedDbStorage} 的参数。 */
export interface IndexedDbOptions {
  /** 数据库名；测试时每个用例用自己的名字。 */
  readonly name: string;
  readonly schema: StorageSchema;
  /** 别的页面写完的广播走哪个频道；默认跟数据库同名。 */
  readonly channelName?: string;
  /** 暂存没写进去的改动用 `sessionStorage` 的哪个键；默认是数据库名加后缀。 */
  readonly stashKey?: string;
  /** 升级被别的打开着的页面挡住时调。 */
  readonly onBlocked?: () => void;
}

const STASH_SUFFIX = ':unsaved';
const QUOTA_ERROR = 'QuotaExceededError';
// WebKit 的存储进程被杀以后报 UnknownError；连接已经关掉时再开事务报 InvalidStateError
const CONNECTION_ERRORS: ReadonlySet<string> = new Set(['UnknownError', 'InvalidStateError']);

function failureKindOf(error: unknown): StorageFailureKind {
  if (error instanceof StorageWriteError) {
    return error.kind;
  }
  if (!(error instanceof DOMException)) {
    return 'failed';
  }
  if (error.name === QUOTA_ERROR) {
    return 'quota';
  }
  return CONNECTION_ERRORS.has(error.name) ? 'connection-lost' : 'failed';
}

function asWriteError(error: unknown): StorageWriteError {
  if (error instanceof StorageWriteError) {
    return error;
  }
  const kind = failureKindOf(error);
  return new StorageWriteError(kind, `写存储失败（${kind}）`, { cause: error });
}

function isStorageChange(value: unknown): value is StorageChange {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const hasCanvasIds = 'canvasIds' in value && Array.isArray(value.canvasIds);
  return hasCanvasIds && 'isMetaChanged' in value && typeof value.isMetaChanged === 'boolean';
}

/** 打开数据库的那一步出了什么事。 */
type OpenFailure = 'blocked' | 'version-too-high' | 'upgrade-failed';

class OpenError extends Error {
  readonly failure: OpenFailure;

  constructor(failure: OpenFailure, options?: ErrorOptions) {
    super(`数据库打不开：${failure}`, options);
    this.failure = failure;
  }
}

// 升级事务里按顺序跑记录迁移：读出三张表，交给纯函数，清空后写回去
async function migrateInUpgrade(
  transaction: IDBTransaction,
  fromVersion: number,
  schema: StorageSchema,
): Promise<void> {
  const snapshot = await readSnapshot(transaction);
  const migrated = migrateRecords(
    {
      meta: snapshot.meta,
      canvases: snapshot.canvases.map((entry) => entry.value),
      tabStates: snapshot.tabStates.map((entry) => entry.value),
    },
    fromVersion,
    schema,
  );
  const meta = transaction.objectStore(STORE_NAMES.meta);
  const canvases = transaction.objectStore(STORE_NAMES.canvases);
  const tabStates = transaction.objectStore(STORE_NAMES.tabStates);
  [meta, canvases, tabStates].forEach((store) => store.clear());
  if (migrated.meta !== undefined) {
    meta.put(migrated.meta, META_KEY);
  }
  migrated.canvases.forEach((record) => canvases.put(record));
  migrated.tabStates.forEach((record) => tabStates.put(record));
}

function openDatabase(
  name: string,
  options: Pick<IndexedDbOptions, 'schema' | 'onBlocked'>,
): Promise<IDBDatabase> {
  const { schema } = options;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, schema.version);
    request.addEventListener('blocked', () => options.onBlocked?.());
    request.addEventListener('upgradeneeded', (event) => {
      const transaction = request.transaction;
      if (transaction === null) {
        return;
      }
      if (event.oldVersion === 0) {
        createStores(request.result);
        return;
      }
      migrateInUpgrade(transaction, event.oldVersion, schema).catch((error: unknown) => {
        transaction.abort();
        reject(new OpenError('upgrade-failed', { cause: error }));
      });
    });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => {
      const isTooHigh = request.error?.name === 'VersionError';
      reject(
        new OpenError(isTooHigh ? 'version-too-high' : 'upgrade-failed', { cause: request.error }),
      );
    });
  });
}

// 不带版本号打开读出现在的版本；数据库还不存在时中止建库，当作第 0 版
function currentVersion(name: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let isNew = false;
    request.addEventListener('upgradeneeded', () => {
      isNew = true;
      request.transaction?.abort();
    });
    request.addEventListener('success', () => {
      const { version } = request.result;
      request.result.close();
      resolve(version);
    });
    request.addEventListener('error', () => (isNew ? resolve(0) : reject(request.error)));
  });
}

/**
 * 打开工作台的 IndexedDB：先不带版本号读出现在的版本。跟程序要的一样就正常打开；比程序要的旧，带新版本号
 * 重新打开，在升级事务里按顺序迁移；比程序要的新，只读打开。升级被别的页面挡住、迁移失败、浏览器不让用
 * IndexedDB，都在返回值里说明。
 */
export async function openIndexedDbStorage(options: IndexedDbOptions): Promise<StorageOpening> {
  if (typeof indexedDB === 'undefined') {
    return { status: 'unavailable', error: new Error('这个浏览器不让用 IndexedDB') };
  }
  try {
    const version = await currentVersion(options.name);
    if (version > options.schema.version) {
      return {
        status: 'newer',
        storage: new IndexedDbStorage(await openAtCurrentVersion(options.name), options),
      };
    }
    const blocked = Promise.withResolvers<'blocked'>();
    const opened = openDatabase(options.name, {
      schema: options.schema,
      onBlocked: () => {
        options.onBlocked?.();
        blocked.resolve('blocked');
      },
    });
    const first = await Promise.race([opened, blocked.promise]);
    if (first === 'blocked') {
      // 挡住的升级请求还在排队；以后打开了也不用它，直接关掉，用户刷新后再开
      void opened.then(
        (database) => database.close(),
        () => undefined,
      );
      return { status: 'blocked' };
    }
    return { status: 'ready', storage: new IndexedDbStorage(first, options) };
  } catch (error) {
    return openingOfError(error, options);
  }
}

async function openingOfError(error: unknown, options: IndexedDbOptions): Promise<StorageOpening> {
  if (error instanceof OpenError && error.failure === 'version-too-high') {
    return {
      status: 'newer',
      storage: new IndexedDbStorage(await openAtCurrentVersion(options.name), options),
    };
  }
  if (error instanceof OpenError) {
    return { status: 'upgrade-failed', error };
  }
  return { status: 'unavailable', error };
}

/** {@link WorkbenchStorage} 的 IndexedDB 实现，广播用 `BroadcastChannel`，暂存用 `sessionStorage`。 */
class IndexedDbStorage implements WorkbenchStorage {
  private database: IDBDatabase;
  private readonly options: IndexedDbOptions;
  private readonly channel: BroadcastChannel;
  private readonly closeListeners = new Set<
    (reason: 'version-change' | 'connection-lost') => void
  >();
  private isChannelOpen = true;

  constructor(database: IDBDatabase, options: IndexedDbOptions) {
    this.database = database;
    this.options = options;
    this.channel = new BroadcastChannel(options.channelName ?? options.name);
    this.watch(database);
  }

  async read(): Promise<StoredSnapshot> {
    const transaction = this.database.transaction(ALL_STORES, 'readonly');
    return readSnapshot(transaction);
  }

  async write(batch: WriteBatch, epoch: number): Promise<void> {
    await this.transact(async (transaction) => {
      const meta: unknown = await requestResult(
        transaction.objectStore(STORE_NAMES.meta).get(META_KEY),
      );
      assertEpoch(meta, epoch);
      return { batch, result: undefined };
    });
  }

  async update<Result>(decide: StorageUpdate<Result>, epoch?: number): Promise<Result> {
    return this.transact(async (transaction) => {
      const snapshot = await readSnapshot(transaction);
      if (epoch !== undefined) {
        assertEpoch(snapshot.meta, epoch);
      }
      return decide(snapshot);
    });
  }

  onChange(listener: (change: StorageChange) => void): () => void {
    const handleMessage = (event: MessageEvent): void => {
      const data: unknown = event.data;
      if (isStorageChange(data)) {
        listener(data);
      }
    };
    this.channel.addEventListener('message', handleMessage);
    return () => this.channel.removeEventListener('message', handleMessage);
  }

  onClosed(listener: (reason: 'version-change' | 'connection-lost') => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  async reopen(): Promise<void> {
    this.database.close();
    this.database = await openDatabase(this.options.name, this.options);
    this.watch(this.database);
  }

  stash(writes: StashedWrites): void {
    const record = stashedRecordOf(writes, this.options.schema.version);
    sessionStorage.setItem(this.stashKey(), JSON.stringify(record));
  }

  readStash(): StashedWrites | undefined {
    const stored = sessionStorage.getItem(this.stashKey());
    if (stored === null) {
      return undefined;
    }
    try {
      return parseStashedWrites(JSON.parse(stored), this.options.schema);
    } catch {
      // 暂存的不是 JSON：认不出来，跟没有一样；它只是尽力而为的补救，原始数据还在 IndexedDB 里
      return undefined;
    }
  }

  clearStash(): void {
    sessionStorage.removeItem(this.stashKey());
  }

  async requestPersistence(): Promise<boolean> {
    return (await navigator.storage?.persist?.()) ?? false;
  }

  // 在一个读写事务里：work 读出要核对的东西、定下要写的一批，这里写进去、等提交、广播给别的页面
  private async transact<Result>(
    work: (transaction: IDBTransaction) => Promise<{ batch: WriteBatch; result: Result }>,
  ): Promise<Result> {
    let transaction: IDBTransaction;
    try {
      transaction = this.database.transaction(ALL_STORES, 'readwrite');
    } catch (error) {
      throw asWriteError(error);
    }
    const done = transactionDone(transaction);
    // 中止时 done 也会失败；先接住，免得在下面抛出之前变成没人处理的失败，真正的错误由下面的 catch 抛
    done.catch(() => undefined);
    let decided: { batch: WriteBatch; result: Result };
    try {
      decided = await work(transaction);
    } catch (error) {
      abortQuietly(transaction);
      // 存储自己的毛病（读不出来、编号对不上）转成写失败；调用方算要写什么时抛的错原样抛出，
      // 它不是存储的问题，不该被当成「重试一下就好」
      throw error instanceof DOMException ? asWriteError(error) : error;
    }
    try {
      await applyBatch(transaction, decided.batch);
      await done;
      if (this.isChannelOpen) {
        this.channel.postMessage(changeOf(decided.batch));
      }
      return decided.result;
    } catch (error) {
      abortQuietly(transaction);
      throw asWriteError(error);
    }
  }

  private stashKey(): string {
    return this.options.stashKey ?? `${this.options.name}${STASH_SUFFIX}`;
  }

  private watch(database: IDBDatabase): void {
    database.addEventListener('versionchange', () => {
      database.close();
      this.closeListeners.forEach((listener) => listener('version-change'));
      // 别的页面升级了数据库，这个页面只能刷新：频道也关掉，不再广播、也不再收别人的改动
      this.isChannelOpen = false;
      this.channel.close();
    });
    // 浏览器那边把连接关掉了（比如存储进程被杀）
    database.addEventListener('close', () => {
      this.closeListeners.forEach((listener) => listener('connection-lost'));
    });
  }
}

function assertEpoch(rawMeta: unknown, epoch: number): void {
  if (epochOf(rawMeta) !== epoch) {
    throw new StorageWriteError('editor-changed', '写入权编号对不上：别的页面接管了编辑');
  }
}

function abortQuietly(transaction: IDBTransaction): void {
  try {
    transaction.abort();
  } catch {
    // 事务已经结束（提交了或者已经中止），没有可中止的了
  }
}
