import {
  StorageWriteError,
  type Scheduler,
  type StorageFailureKind,
  type WorkbenchStorage,
} from './platform.ts';
import { EMPTY_BATCH, isEmptyBatch, mergeBatches, type WriteBatch } from './records.ts';

/** 写不进去时顶上提示什么：改动没能保存，或者存储空间不够。 */
export type SaveProblem = 'failed' | 'quota';

const FIRST_RETRY_MS = 250;
const SECOND_RETRY_MS = 1000;
const LATER_RETRY_MS = 4000;

/** 失败后第几次重试前等多久；用完了一直按最后一个等。 */
export const RETRY_DELAYS_MS: readonly number[] = [FIRST_RETRY_MS, SECOND_RETRY_MS, LATER_RETRY_MS];

/** 连续失败几次就提示用户。 */
export const FAILURES_BEFORE_PROBLEM = 3;

/** {@link WriteQueue} 要用的东西。 */
export interface WriteQueueOptions {
  readonly storage: WorkbenchStorage;
  readonly scheduler: Scheduler;
  /** 自己的写入权编号；每次写都带上。 */
  readonly epoch: number;
  /** 要提示的写入问题变了（`null` 是好了）。 */
  readonly onProblem: (problem: SaveProblem | null) => void;
  /** 写入权编号对不上：别的页面接管了编辑。队列已经停下，没写的改动都丢掉了。 */
  readonly onEditorLost: () => void;
  readonly logError: (message: string, error: unknown) => void;
}

interface Pending {
  batch: WriteBatch;
  callbacks: (() => void)[];
}

function emptyPending(): Pending {
  return { batch: EMPTY_BATCH, callbacks: [] };
}

function failureKindOf(error: unknown): StorageFailureKind {
  return error instanceof StorageWriteError ? error.kind : 'failed';
}

/**
 * 写入队列：要写的改动先在内存里并起来，同一时间只有一个事务在写；失败了退避重试，重试前先重新打开连接；
 * 连续失败或者连接丢了就提示用户，并把还没写进去的暂存起来，刷新后补回去。
 */
export class WriteQueue {
  private readonly options: WriteQueueOptions;
  private pending: Pending = emptyPending();
  private inFlight: Pending | undefined;
  private failureCount = 0;
  private problem: SaveProblem | null = null;
  private isStopped = false;
  private isFlushScheduled = false;
  private cancelRetry: (() => void) | undefined;

  constructor(options: WriteQueueOptions) {
    this.options = options;
  }

  /** 内存里还有没写进去的改动（含正在写的）。 */
  get hasUnsaved(): boolean {
    return this.inFlight !== undefined || !isEmptyBatch(this.pending.batch);
  }

  /** 加一批要写的改动；马上排一次写（同一轮里加的会并进同一个事务）。停下以后什么都不做。 */
  enqueue(batch: WriteBatch): void {
    if (this.isStopped || isEmptyBatch(batch)) {
      return;
    }
    this.pending.batch = mergeBatches([this.pending.batch, batch]);
    if (this.problem !== null) {
      this.stashUnsaved();
    }
    this.scheduleFlush();
  }

  /** 现在排着的改动都写进去以后调 `callback`；什么都没排着就马上调。停下以后马上调。 */
  afterSaved(callback: () => void): void {
    if (this.isStopped || !this.hasUnsaved) {
      void Promise.resolve().then(callback);
      return;
    }
    this.pending.callbacks.push(callback);
  }

  /** 不等退避，马上写一次；返回的 Promise 在现在排着的改动都写进去以后结束。 */
  flushNow(): Promise<void> {
    const saved = new Promise<void>((resolve) => this.afterSaved(resolve));
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    this.scheduleFlush();
    return saved;
  }

  /** 停下：丢掉没写的改动，等着的回调都马上调（它们只是在等写完好销毁模型）。 */
  /** 把还没写进去的（正在写的和排着的）暂存进页面会话，跟写失败时一样；刷新、再拿到编辑权时补回去。 */
  stash(): void {
    this.stashUnsaved();
  }

  stop(): void {
    this.isStopped = true;
    this.cancelRetry?.();
    const callbacks = [...this.pending.callbacks, ...(this.inFlight?.callbacks ?? [])];
    this.pending = emptyPending();
    callbacks.forEach((callback) => callback());
  }

  private scheduleFlush(): void {
    if (this.isFlushScheduled || this.inFlight !== undefined || this.cancelRetry !== undefined) {
      return;
    }
    this.isFlushScheduled = true;
    // 等这一轮同步代码跑完再写：同一条命令引起的几处改动并进同一个事务
    void Promise.resolve().then(() => {
      this.isFlushScheduled = false;
      void this.flush();
    });
  }

  private async flush(): Promise<void> {
    if (this.isStopped || this.inFlight !== undefined || isEmptyBatch(this.pending.batch)) {
      this.runCallbacksIfIdle();
      return;
    }
    const writing = this.pending;
    this.inFlight = writing;
    this.pending = emptyPending();
    try {
      await this.options.storage.write(writing.batch, this.options.epoch);
    } catch (error) {
      this.inFlight = undefined;
      this.handleFailure(writing, error);
      return;
    }
    this.inFlight = undefined;
    this.handleSuccess(writing);
  }

  private runCallbacksIfIdle(): void {
    if (this.isStopped || this.hasUnsaved) {
      return;
    }
    const { callbacks } = this.pending;
    this.pending.callbacks = [];
    callbacks.forEach((callback) => callback());
  }

  private handleSuccess(written: Pending): void {
    this.failureCount = 0;
    if (this.problem !== null) {
      this.setProblem(null);
      this.options.storage.clearStash();
    }
    written.callbacks.forEach((callback) => callback());
    this.scheduleFlush();
  }

  private handleFailure(failed: Pending, error: unknown): void {
    if (this.isStopped) {
      return;
    }
    const kind = failureKindOf(error);
    // 失败的这批排回最前面，后来加的改动盖在它上面；编号对不上时也要排回来，
    // 等着它写完的回调才不会丢（stop() 会把它们都调一遍）
    this.requeue(failed);
    if (kind === 'editor-changed') {
      this.stop();
      this.options.onEditorLost();
      return;
    }
    this.options.logError('改动没能写进存储，稍后重试', error);
    this.failureCount += 1;
    const shouldTellUser = this.failureCount >= FAILURES_BEFORE_PROBLEM || kind !== 'failed';
    if (shouldTellUser) {
      this.setProblem(kind === 'quota' ? 'quota' : 'failed');
      this.stashUnsaved();
    }
    this.scheduleRetry();
  }

  private requeue(failed: Pending): void {
    this.pending = {
      batch: mergeBatches([failed.batch, this.pending.batch]),
      callbacks: [...failed.callbacks, ...this.pending.callbacks],
    };
  }

  private scheduleRetry(): void {
    const delayIndex = Math.min(this.failureCount, RETRY_DELAYS_MS.length) - 1;
    const delayMs = RETRY_DELAYS_MS[delayIndex] ?? 0;
    this.cancelRetry = this.options.scheduler.afterDelay(delayMs, () => {
      this.cancelRetry = undefined;
      this.options.storage.reopen().then(
        () => this.scheduleFlush(),
        (error: unknown) => this.handleFailure(emptyPending(), error),
      );
    });
  }

  private setProblem(problem: SaveProblem | null): void {
    if (this.problem === problem) {
      return;
    }
    this.problem = problem;
    this.options.onProblem(problem);
  }

  private stashUnsaved(): void {
    const batch = mergeBatches([this.inFlight?.batch ?? EMPTY_BATCH, this.pending.batch]);
    this.options.storage.stash({ epoch: this.options.epoch, batch });
  }
}
