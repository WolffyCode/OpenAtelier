import { expect, test } from '@openatelier/testkit/e2e';
import type { Page } from '@playwright/test';
import { StoragePage } from './storage-page.ts';

test.use({ locale: 'zh-CN' });

// 跟 apps/web 的 web-lock.ts 一样：同一来源的页面抢的是同一把画布编辑锁
const EDIT_LOCK_NAME = 'openatelier-workbench-edit';
const PERSIST_REQUESTS = 'openatelierE2ePersistRequests';

/** 从页面加载起记下每次 `navigator.storage.persist()`：一调就记一笔，结果出来再填上；调的还是浏览器自己的。 */
async function recordPersistRequests(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    const requests: { isGranted?: boolean }[] = [];
    Reflect.set(globalThis, key, requests);
    const persist: unknown =
      typeof StorageManager === 'undefined'
        ? undefined
        : Reflect.get(StorageManager.prototype, 'persist');
    if (typeof persist !== 'function') {
      return;
    }
    StorageManager.prototype.persist = async function recordedPersist(this: StorageManager) {
      const request: { isGranted?: boolean } = {};
      requests.push(request);
      const result: unknown = await Reflect.apply(persist, this, []);
      request.isGranted = result === true;
      return request.isGranted;
    };
  }, PERSIST_REQUESTS);
}

/** 页面这次加载以来申请过几次长期保存，每次的结果（还没出来的是 `undefined`）。 */
function persistRequests(page: Page): Promise<(boolean | undefined)[]> {
  return page.evaluate((key) => {
    const recorded: unknown = Reflect.get(globalThis, key);
    if (!Array.isArray(recorded)) {
      throw new Error('没装上申请长期保存的记录');
    }
    return recorded.map((request: unknown) => {
      const isGranted: unknown =
        typeof request === 'object' && request !== null
          ? Reflect.get(request, 'isGranted')
          : undefined;
      return typeof isGranted === 'boolean' ? isGranted : undefined;
    });
  }, PERSIST_REQUESTS);
}

test.describe('环境', () => {
  test('页面是安全上下文，navigator.locks 能用，编辑的页面拿着画布编辑锁', async ({ page }) => {
    const storage = new StoragePage(page);
    await storage.open();
    expect(await page.evaluate(() => globalThis.isSecureContext)).toBe(true);
    expect(
      await page.evaluate(
        () => 'locks' in navigator && typeof navigator.locks.request === 'function',
      ),
    ).toBe(true);
    const heldLocks = await page.evaluate(async () => {
      const snapshot = await navigator.locks.query();
      return (snapshot.held ?? []).map((lock) => lock.name);
    });
    expect(heldLocks).toContain(EDIT_LOCK_NAME);
  });

  test('首次启动申请长期保存（navigator.storage.persist()），结果记进 meta；之后启动不再申请', async ({
    page,
  }) => {
    await recordPersistRequests(page);
    const storage = new StoragePage(page);
    await storage.open();
    await expect.poll(() => persistRequests(page)).toEqual([expect.any(Boolean)]);
    const [isGranted] = await persistRequests(page);
    await expect
      .poll(async () => (await storage.dump()).meta)
      .toMatchObject({ isPersistenceGranted: isGranted });

    // 申请是在拿到编辑权的那一刻同步发起的：拿到编辑权以后还没记到，就是没申请
    await storage.reloadAsEditor();
    expect(await persistRequests(page)).toEqual([]);
    expect((await storage.dump()).meta).toMatchObject({ isPersistenceGranted: isGranted });
  });
});
