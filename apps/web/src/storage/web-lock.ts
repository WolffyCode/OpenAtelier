import type { EditLock, LockMode } from '@openatelier/client-core';

// 画布编辑锁的名字：同一来源的页面抢的是同一把（端到端测试里 tests/e2e/storage/platform.spec.ts 也写了这个名字）
const EDIT_LOCK_NAME = 'openatelier-workbench-edit';

/** {@link createWebLock} 的参数。 */
interface WebLockOptions {
  readonly name?: string;
  /** 锁请求意外失败（不是被抢走、也不是被取消）时调；这时当作没拿到。 */
  readonly onError: (error: unknown) => void;
}

// 拿到锁以后一直不放：锁的回调返回一个等着被放掉的 Promise。被别的页面用 steal 抢走时，这边请求返回的
// Promise 以 AbortError 失败；还没拿到就以 AbortError 失败，是被下一次 acquire 或 release 取消了
class WebLock implements EditLock {
  private readonly name: string;
  private readonly onError: (error: unknown) => void;
  private readonly lostListeners = new Set<() => void>();
  private releaseHeld: (() => void) | undefined;
  private cancelPending: (() => void) | undefined;

  constructor(options: WebLockOptions) {
    this.name = options.name ?? EDIT_LOCK_NAME;
    this.onError = options.onError;
  }

  acquire(mode: LockMode): Promise<boolean> {
    this.cancelPending?.();
    if (this.releaseHeld !== undefined) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => this.request(mode, resolve));
  }

  release(): void {
    this.cancelPending?.();
    this.cancelPending = undefined;
    this.releaseHeld?.();
    this.releaseHeld = undefined;
  }

  onLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  private request(mode: LockMode, resolve: (isAcquired: boolean) => void): void {
    const abort = new AbortController();
    this.cancelPending = () => abort.abort();
    // signal 不能跟 ifAvailable、steal 一起用，只有排队等的时候才给
    const lockOptions: LockOptions =
      mode === 'wait'
        ? { signal: abort.signal }
        : { ifAvailable: mode === 'if-available', steal: mode === 'steal' };
    let ownRelease: (() => void) | undefined;
    navigator.locks
      .request(this.name, lockOptions, (lock) => {
        this.cancelPending = undefined;
        if (lock === null) {
          resolve(false);
          return undefined;
        }
        return new Promise<void>((release) => {
          ownRelease = release;
          this.releaseHeld = release;
          resolve(true);
        });
      })
      .catch((error: unknown) => {
        const wasStolen = ownRelease !== undefined && this.releaseHeld === ownRelease;
        if (wasStolen) {
          this.releaseHeld = undefined;
          this.lostListeners.forEach((listener) => listener());
          return;
        }
        resolve(false);
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          this.onError(error);
        }
      });
  }
}

/** {@link EditLock} 的 Web Locks 实现。 */
export function createWebLock(options: WebLockOptions): EditLock {
  return new WebLock(options);
}
