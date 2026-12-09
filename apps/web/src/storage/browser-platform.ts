import {
  WORKBENCH_DATABASE,
  WORKBENCH_STORAGE_VERSION,
  type Lifecycle,
  type Scheduler,
  type StoragePlatform,
} from '@openatelier/client-core';
import { PREPARE_TO_CLOSE } from '../desktop-bridge.ts';
import { openIndexedDbStorage } from './indexed-db-storage.ts';
import { createWebLock } from './web-lock.ts';

// WebKit 没有 requestIdleCallback：退回到过一会儿再做
const IDLE_FALLBACK_MS = 1000;
// 浏览器也可能一直不给空闲期（实测无头 Chromium 点过按钮后、下一帧画出来之前就不给），
// 所以带上 timeout：到点了不管忙不忙都要跑，启动清扫不能无限推迟
const IDLE_TIMEOUT_MS = 2000;

// Scheduler 的浏览器实现：动画帧、计时器、空闲回调
const browserScheduler: Scheduler = {
  nextFrame: (callback) => {
    const frame = requestAnimationFrame(() => callback());
    return () => cancelAnimationFrame(frame);
  },
  afterDelay: (delayMs, callback) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
  whenIdle: (callback) => {
    if (typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(() => callback(), { timeout: IDLE_TIMEOUT_MS });
      return () => cancelIdleCallback(handle);
    }
    const timer = setTimeout(callback, IDLE_FALLBACK_MS);
    return () => clearTimeout(timer);
  },
};

// Lifecycle 的浏览器实现：visibilitychange 转成隐藏、pageshow 从往返缓存恢复；
// 「即将关闭」由 Mac 客户端的主进程调页面上的 PREPARE_TO_CLOSE
function createBrowserLifecycle(): Lifecycle {
  const closingListeners = new Set<() => Promise<void>>();
  globalThis[PREPARE_TO_CLOSE] = async () => {
    await Promise.all([...closingListeners].map((listener) => listener()));
  };
  return {
    onHidden: (listener) => {
      const handleChange = (): void => {
        if (document.visibilityState === 'hidden') {
          listener();
        }
      };
      document.addEventListener('visibilitychange', handleChange);
      return () => document.removeEventListener('visibilitychange', handleChange);
    },
    onBeforeClose: (listener) => {
      closingListeners.add(listener);
      return () => closingListeners.delete(listener);
    },
    onRestoredFromCache: (listener) => {
      const handleShow = (event: PageTransitionEvent): void => {
        if (event.persisted) {
          listener();
        }
      };
      window.addEventListener('pageshow', handleShow);
      return () => window.removeEventListener('pageshow', handleShow);
    },
  };
}

/** 浏览器页面和 Mac 客户端的存储平台能力：IndexedDB、Web Locks、动画帧和计时器、页面事件。 */
export async function createBrowserStoragePlatform(options: {
  readonly onError: (error: unknown) => void;
  readonly databaseName?: string;
}): Promise<StoragePlatform> {
  const storage = await openIndexedDbStorage({
    name: options.databaseName ?? WORKBENCH_DATABASE,
    version: WORKBENCH_STORAGE_VERSION,
  });
  return {
    storage,
    editLock: createWebLock({ onError: options.onError }),
    scheduler: browserScheduler,
    lifecycle: createBrowserLifecycle(),
  };
}
