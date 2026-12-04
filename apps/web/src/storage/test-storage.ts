import {
  META_KEY,
  StorageWriteError,
  STORE_NAMES,
  type QuarantineRecord,
  type StorageFailureKind,
  type StoragePlatform,
  type StoredSnapshot,
  type WorkbenchStorage,
} from '@openatelier/client-core';
import { ALL_STORES, readSnapshot, requestResult, transactionDone } from './idb-requests.ts';

// 只给测试钩子用：端到端测试经它把存储写成要的样子、读出真实内容、注入写失败

function openExisting(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

/** 存储里此刻的原始内容，连同隔离表。 */
export async function dumpDatabase(
  name: string,
): Promise<StoredSnapshot & { readonly quarantine: QuarantineRecord[] }> {
  const database = await openExisting(name);
  try {
    const transaction = database.transaction(ALL_STORES, 'readonly');
    const [snapshot, quarantine] = await Promise.all([
      readSnapshot(transaction),
      requestResult(transaction.objectStore(STORE_NAMES.quarantine).getAll()),
    ]);
    return { ...snapshot, quarantine };
  } finally {
    database.close();
  }
}

/** 不经核对，把三张表整个换成 `snapshot`（隔离表不动）。写完要刷新页面，页面才会按它启动。 */
export async function seedDatabase(name: string, snapshot: StoredSnapshot): Promise<void> {
  const database = await openExisting(name);
  try {
    const transaction = database.transaction(ALL_STORES, 'readwrite');
    const done = transactionDone(transaction);
    const meta = transaction.objectStore(STORE_NAMES.meta);
    const canvases = transaction.objectStore(STORE_NAMES.canvases);
    const tabStates = transaction.objectStore(STORE_NAMES.tabStates);
    [meta, canvases, tabStates].forEach((store) => store.clear());
    if (snapshot.meta !== undefined) {
      meta.put(snapshot.meta, META_KEY);
    }
    snapshot.canvases.forEach((entry) => canvases.put(entry.value));
    snapshot.tabStates.forEach((entry) => tabStates.put(entry.value));
    await done;
  } finally {
    database.close();
  }
}

/** 把数据库版本加一：别的页面上的连接会收到 `versionchange`，再打开时数据就「来自更新的版本」。 */
export async function bumpDatabaseVersion(name: string): Promise<void> {
  const current = await openExisting(name);
  const nextVersion = current.version + 1;
  current.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, nextVersion);
    request.addEventListener('success', () => {
      request.result.close();
      resolve();
    });
    request.addEventListener('error', () => reject(request.error));
  });
}

/** 注入写失败：接下来几次写（含 `update`）按给的原因失败。 */
export interface StorageFaults {
  failWrites(kind: StorageFailureKind, count: number): void;
  /** 给平台能力的存储套一层，注入的失败从这里出。 */
  wrap(platform: StoragePlatform): StoragePlatform;
}

/** 建一个写失败注入器。 */
export function createStorageFaults(): StorageFaults {
  const pending: { kind: StorageFailureKind; count: number } = { kind: 'failed', count: 0 };
  const failIfInjected = (): void => {
    if (pending.count > 0) {
      pending.count -= 1;
      throw new StorageWriteError(pending.kind, `测试注入的写失败：${pending.kind}`);
    }
  };
  const wrapStorage = (storage: WorkbenchStorage): WorkbenchStorage => ({
    ...bindAll(storage),
    write: async (batch, epoch) => {
      failIfInjected();
      return storage.write(batch, epoch);
    },
    update: async (decide, epoch) => {
      failIfInjected();
      return storage.update(decide, epoch);
    },
  });
  return {
    failWrites: (kind, count) => {
      pending.kind = kind;
      pending.count = count;
    },
    wrap: (platform) => {
      const opening = platform.storage;
      const isOpen = opening.status === 'ready' || opening.status === 'newer';
      return isOpen
        ? { ...platform, storage: { ...opening, storage: wrapStorage(opening.storage) } }
        : platform;
    },
  };
}

// 存储是类的实例，方法在原型上；展开之前先绑好 this
function bindAll(storage: WorkbenchStorage): WorkbenchStorage {
  return {
    read: () => storage.read(),
    write: (batch, epoch) => storage.write(batch, epoch),
    update: (decide, epoch) => storage.update(decide, epoch),
    onChange: (listener) => storage.onChange(listener),
    onClosed: (listener) => storage.onClosed(listener),
    reopen: () => storage.reopen(),
    stash: (writes) => storage.stash(writes),
    readStash: () => storage.readStash(),
    clearStash: () => storage.clearStash(),
    requestPersistence: () => storage.requestPersistence(),
  };
}
