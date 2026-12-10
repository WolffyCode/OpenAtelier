import {
  changeOf,
  epochOf,
  META_KEY,
  parseStashedWrites,
  StorageWriteError,
  STORE_NAMES,
  type StashedWrites,
  type StorageChange,
  type StorageFailureKind,
  type StorageOpening,
  type StorageUpdate,
  type StoredSnapshot,
  type WorkbenchStorage,
  type WriteBatch,
} from '@openatelier/client-core';
import {
  ALL_STORES,
  applyBatch,
  createStores,
  readSnapshot,
  requestResult,
  transactionDone,
} from './idb-requests.ts';

/** {@link openIndexedDbStorage} 的参数。 */
export interface IndexedDbOptions {
  /** 数据库名；测试时每个用例用自己的名字。 */
  readonly name: string;
  /** 程序要的结构版本（client-core 的 `WORKBENCH_STORAGE_VERSION`）；库的版本跟它不一样就整个删掉重建。 */
  readonly version: number;
  /** 别的页面写完的广播走哪个频道；默认跟数据库同名。 */
  readonly channelName?: string;
  /** 暂存没写进去的改动用 `sessionStorage` 的哪个键；默认是数据库名加后缀。 */
  readonly stashKey?: string;
  /** 删库被别的打开着的页面挡住时调。 */
  readonly onBlocked?: () => void;
}

const STASH_SUFFIX = ':unsaved';
const QUOTA_ERROR = 'QuotaExceededError';
// 存储那边出了故障报 UnknownError；连接已经关掉（被浏览器关掉、或者收到 versionchange 自己关的）时再开事务报 InvalidStateError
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

// 库不存在：不带版本号打开时读到的版本
const NO_DATABASE = 0;

// 删库、新建都走到这里时库都是空的（不存在或者刚删掉），所以升级只有新建表这一种
function openDatabase(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.addEventListener('upgradeneeded', () => createStores(request.result));
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

function deleteDatabase(name: string, onBlocked: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.addEventListener('blocked', onBlocked);
    request.addEventListener('success', () => resolve());
    request.addEventListener('error', () => reject(request.error));
  });
}

/** 删掉版本对不上的库；被别的打开着的页面挡住时返回 `blocked`，删除请求留着排队，那边关了就删掉。 */
async function discardDatabase(options: IndexedDbOptions): Promise<'deleted' | 'blocked'> {
  const blocked = Promise.withResolvers<'blocked'>();
  const deleted = deleteDatabase(options.name, () => {
    options.onBlocked?.();
    blocked.resolve('blocked');
  });
  const first = await Promise.race([deleted.then(() => 'deleted' as const), blocked.promise]);
  if (first === 'blocked') {
    // 挡住的删除以后照样会删掉，这边不再等它；失败了也没关系，用户刷新后再来一遍
    void deleted.catch(() => undefined);
  }
  return first;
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
    request.addEventListener('error', () => (isNew ? resolve(NO_DATABASE) : reject(request.error)));
  });
}

/**
 * 打开工作台的 IndexedDB：先不带版本号读出现在的版本。跟程序要的一样就正常打开；不一样（更旧、更新都算），
 * 存储不做兼容，整个库删掉、新建一个空的（主人 2026-12-09 定）。删库被别的页面挡住、浏览器不让用 IndexedDB，
 * 都在返回值里说明。
 */
export async function openIndexedDbStorage(options: IndexedDbOptions): Promise<StorageOpening> {
  if (typeof indexedDB === 'undefined') {
    return { status: 'unavailable', error: new Error('这个浏览器不让用 IndexedDB') };
  }
  try {
    const version = await currentVersion(options.name);
    const isMismatched = version !== NO_DATABASE && version !== options.version;
    if (isMismatched && (await discardDatabase(options)) === 'blocked') {
      return { status: 'blocked' };
    }
    const database = await openDatabase(options.name, options.version);
    return { status: 'ready', storage: new IndexedDbStorage(database, options) };
  } catch (error) {
    return { status: 'unavailable', error };
  }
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
    this.database = await openDatabase(this.options.name, this.options.version);
    this.watch(this.database);
  }

  stash(writes: StashedWrites): void {
    sessionStorage.setItem(this.stashKey(), JSON.stringify(writes));
  }

  readStash(): StashedWrites | undefined {
    const stored = sessionStorage.getItem(this.stashKey());
    if (stored === null) {
      return undefined;
    }
    try {
      return parseStashedWrites(JSON.parse(stored));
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
