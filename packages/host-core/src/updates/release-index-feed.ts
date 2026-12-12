import type { HostTimers } from '../timers.ts';
import { releaseAgentOf, type ReleaseRequest } from './release-http.ts';
import {
  type CachedReleaseIndex,
  fetchLatestIndex,
  type LatestIndex,
  readCachedIndex,
  type ReleaseSourceOptions,
} from './release-source.ts';

/** 照 yyvpn，主人 2026-12-10 定：启动后 5 秒，之后每 4 小时。 */
const FIRST_CHECK_DELAY_MS = 5000;
const CHECK_INTERVAL_MS = 14_400_000;
const STOPPED: LatestIndex = { ok: false, kind: 'stopped', problem: '更新检查已停止' };
const TIMED_OUT: LatestIndex = { ok: false, kind: 'network', problem: '检查超时，稍后再试' };
const CHECK_FAILED: LatestIndex = {
  ok: false,
  kind: 'internal',
  problem: '检查时出了错，稍后再试',
};

interface ReleaseIndexFeedOptions {
  readonly source: ReleaseSourceOptions;
  readonly proxy: string | undefined;
  readonly timers: HostTimers;
  readonly log: (message: string) => void;
}

interface CheckOptions {
  readonly isManual?: boolean;
  readonly timeoutMs?: number;
}

export interface ReleaseIndexCheck {
  readonly result: LatestIndex;
  readonly isManual: boolean;
  readonly checkedAt: string;
}

type Listener = (check: ReleaseIndexCheck) => void | Promise<void>;
type CheckingListener = (isChecking: boolean) => void;

interface CheckWaiter {
  finish(result: LatestIndex): void;
  cancelDeadline(): void;
}

interface PendingCheck {
  readonly controller: AbortController;
  isManual: boolean;
  isPublishing: boolean;
  isAbandoned: boolean;
  readonly checkedAt: string;
  readonly waiters: Set<CheckWaiter>;
  readonly result: Promise<LatestIndex>;
}

function detailOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 一台 host 一份：软件与插件共用定时、在途请求、签名和防回退记录（需求 0240）。 */
export class ReleaseIndexFeed {
  readonly #options: ReleaseIndexFeedOptions;
  readonly #request: ReleaseRequest;
  readonly #listeners = new Set<Listener>();
  readonly #checkingListeners = new Set<CheckingListener>();
  #latest: CachedReleaseIndex | undefined;
  #pending: PendingCheck | undefined;
  #cancelTimer: (() => void) | undefined;
  #isStopped = false;
  #start: Promise<void> | undefined;

  constructor(options: ReleaseIndexFeedOptions) {
    this.#options = options;
    this.#request = { agent: releaseAgentOf(options.proxy) };
  }

  start(): Promise<void> {
    this.#start ??= this.#restore();
    return this.#start;
  }

  stop(): void {
    this.#isStopped = true;
    this.#cancelTimer?.();
    const pending = this.#pending;
    if (pending !== undefined) {
      pending.isAbandoned = true;
      pending.controller.abort();
      for (const waiter of pending.waiters) {
        waiter.finish(STOPPED);
      }
    }
    this.#listeners.clear();
    this.#checkingListeners.clear();
  }

  latest(): CachedReleaseIndex | undefined {
    return this.#latest;
  }

  /** 有没有一次检查正在拉（插件列表的 `index.isChecking`，需求 0244）。 */
  isChecking(): boolean {
    return this.#pending !== undefined;
  }

  /** 开始拉、拉完（结果已经通知过订阅者）时各调一次；回取消的函数。 */
  onCheckingChange(listener: CheckingListener): () => void {
    this.#checkingListeners.add(listener);
    return () => this.#checkingListeners.delete(listener);
  }

  /** check 会等待监听器完成。监听器不能调用 check（包括 await），新的检查由外部事件发起。 */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 时限只管拉取；通知已经开始就等它完成。无人再等的拉取会中止，且不会发布。 */
  check(options: CheckOptions = {}): Promise<LatestIndex> {
    if (this.#isStopped) {
      return Promise.resolve(STOPPED);
    }
    const pending = this.#pending ?? this.#beginCheck(options.isManual ?? false);
    // 已通知的结果不能再充当新点的手动检查；中止的轮次也不能复用。
    if (pending.isPublishing || pending.isAbandoned) {
      return pending.result.then(() => this.check(options));
    }
    pending.isManual ||= options.isManual ?? false;
    return this.#waitFor(pending, options.timeoutMs);
  }

  #waitFor(pending: PendingCheck, timeoutMs: number | undefined): Promise<LatestIndex> {
    return new Promise<LatestIndex>((resolve) => {
      let cancelDeadline: (() => void) | undefined;
      let isFinished = false;
      const waiter: CheckWaiter = {
        cancelDeadline: () => cancelDeadline?.(),
        finish(result) {
          if (isFinished) {
            return;
          }
          isFinished = true;
          cancelDeadline?.();
          pending.waiters.delete(waiter);
          resolve(result);
        },
      };
      pending.waiters.add(waiter);
      if (timeoutMs !== undefined) {
        cancelDeadline = this.#options.timers.schedule(() => {
          waiter.finish(TIMED_OUT);
          if (pending.waiters.size === 0) {
            pending.isAbandoned = true;
            pending.controller.abort();
          }
        }, timeoutMs);
      }
      void pending.result.then((result) => waiter.finish(result));
    });
  }

  async #restore(): Promise<void> {
    const cached = await readCachedIndex(this.#options.source);
    if (this.#isStopped) {
      return;
    }
    // start 读盘期间手动检查已成功时，不用盘上的旧快照盖掉它。
    this.#latest ??= cached;
    this.#schedule(FIRST_CHECK_DELAY_MS);
  }

  #schedule(delayMs: number): void {
    if (this.#isStopped) {
      return;
    }
    this.#cancelTimer?.();
    this.#cancelTimer = this.#options.timers.schedule(() => {
      void this.check().finally(() => this.#schedule(CHECK_INTERVAL_MS));
    }, delayMs);
  }

  #beginCheck(isManual: boolean): PendingCheck {
    const controller = new AbortController();
    const checkedAt = new Date(this.#options.timers.now()).toISOString();
    const pending: PendingCheck = {
      controller,
      isManual,
      checkedAt,
      waiters: new Set(),
      isPublishing: false,
      isAbandoned: false,
      result: this.#fetch(controller.signal, checkedAt)
        .then(async (result) => {
          if (pending.isAbandoned || this.#isStopped) {
            return STOPPED;
          }
          pending.isPublishing = true;
          for (const waiter of pending.waiters) {
            waiter.cancelDeadline();
          }
          await this.#publish(result, pending);
          return result;
        })
        .finally(() => {
          this.#pending = undefined;
          this.#announceChecking(false);
        }),
    };
    this.#pending = pending;
    this.#announceChecking(true);
    return pending;
  }

  #announceChecking(isChecking: boolean): void {
    for (const listener of this.#checkingListeners) {
      try {
        listener(isChecking);
      } catch (error) {
        this.#options.log(`检查状态的订阅者处理失败：${detailOf(error)}`);
      }
    }
  }

  async #fetch(signal: AbortSignal, checkedAt: string): Promise<LatestIndex> {
    try {
      return await fetchLatestIndex(
        this.#options.source,
        { ...this.#request, signal },
        {
          checkedAt,
          log: this.#options.log,
        },
      );
    } catch (error) {
      this.#options.log(`检查总清单出错：${detailOf(error)}`);
      return CHECK_FAILED;
    }
  }

  async #publish(result: LatestIndex, pending: PendingCheck): Promise<void> {
    const { isManual, checkedAt } = pending;
    if (result.ok) {
      this.#latest = { index: result.index, checkedAt };
    }
    await Promise.all(
      [...this.#listeners].map(async (listener) => {
        try {
          await listener({ result, isManual, checkedAt });
        } catch (error) {
          this.#options.log(`总清单订阅者处理失败：${detailOf(error)}`);
        }
      }),
    );
  }
}
