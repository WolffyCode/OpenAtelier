import type { HostTimers } from '../timers.ts';
import { releaseAgentOf, type ReleaseRequest } from './release-http.ts';
import {
  type CachedReleaseIndex,
  fetchLatestIndex,
  type LatestIndex,
  readCachedIndex,
  type ReleaseSourceOptions,
} from './release-source.ts';

const FIRST_CHECK_DELAY_MS = 5000;
const CHECK_INTERVAL_MS = 14_400_000;
const STOPPED: LatestIndex = { ok: false, problem: '更新检查已停止' };
const TIMED_OUT: LatestIndex = { ok: false, problem: '检查超时，稍后再试' };
const CHECK_FAILED: LatestIndex = { ok: false, problem: '检查时出了错，稍后再试' };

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

interface PendingCheck {
  readonly controller: AbortController;
  isManual: boolean;
  isPublishing: boolean;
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
    this.#pending?.controller.abort();
    this.#listeners.clear();
  }

  latest(): CachedReleaseIndex | undefined {
    return this.#latest;
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 时限只限制当前调用者等待，不取消软件、插件共同需要的那一轮。 */
  check(options: CheckOptions = {}): Promise<LatestIndex> {
    if (this.#isStopped) {
      return Promise.resolve(STOPPED);
    }
    const result = this.#joinCheck(options.isManual ?? false);
    return options.timeoutMs === undefined
      ? result
      : this.#withinTimeout(result, options.timeoutMs);
  }

  #joinCheck(isManual: boolean): Promise<LatestIndex> {
    const pending = this.#pending ?? this.#beginCheck(isManual);
    // 已经开始通知的是上一轮。后来才点的检查不能拿一份已经按「自动」处理完的结果充当手动反馈。
    if (pending.isPublishing) {
      return pending.result.then(() => this.check({ isManual }));
    }
    pending.isManual ||= isManual;
    return pending.result;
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
    const pending: PendingCheck = {
      controller,
      isManual,
      isPublishing: false,
      result: this.#fetch(controller.signal)
        .then(async (result) => {
          pending.isPublishing = true;
          await this.#publish(result, pending.isManual);
          return result;
        })
        .finally(() => {
          this.#pending = undefined;
        }),
    };
    this.#pending = pending;
    return pending;
  }

  async #fetch(signal: AbortSignal): Promise<LatestIndex> {
    try {
      return await fetchLatestIndex(this.#options.source, { ...this.#request, signal }, () =>
        this.#options.timers.now(),
      );
    } catch (error) {
      this.#options.log(`检查总清单出错：${detailOf(error)}`);
      return CHECK_FAILED;
    }
  }

  async #publish(result: LatestIndex, isManual: boolean): Promise<void> {
    if (this.#isStopped) {
      return;
    }
    const checkedAt = new Date(this.#options.timers.now()).toISOString();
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

  async #withinTimeout(result: Promise<LatestIndex>, timeoutMs: number): Promise<LatestIndex> {
    let cancel: (() => void) | undefined;
    const timeout = new Promise<LatestIndex>((resolve) => {
      cancel = this.#options.timers.schedule(() => resolve(TIMED_OUT), timeoutMs);
    });
    try {
      return await Promise.race([result, timeout]);
    } finally {
      cancel?.();
    }
  }
}
