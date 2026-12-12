import { randomUUID } from 'node:crypto';
import { type PluginHoldAnswer, RemoteError, type PluginId } from '@openatelier/protocol';
import type { HostTimers } from '../../timers.ts';

/**
 * 一个操作现在走到哪（插件列表的 `operation.kind`）：下载中（带进度）、校验中、等你确认（带卡）、排队等换上、换上中。
 */
type OperationStep =
  | { readonly kind: 'downloading'; readonly progress: number }
  | { readonly kind: 'verifying' }
  | { readonly kind: 'awaiting-confirm'; readonly cardId: string }
  | { readonly kind: 'queued' }
  | { readonly kind: 'swapping' };

/** 进行中的一个操作：管哪几个插件、走到哪、取消它的信号。 */
export interface Operation {
  readonly id: string;
  readonly pluginIds: readonly PluginId[];
  readonly signal: AbortSignal;
  readonly step: OperationStep;
}

interface Running {
  readonly id: string;
  pluginIds: readonly PluginId[];
  readonly controller: AbortController;
  step: OperationStep;
  /** 上一次为下载进度通知时的进度和时刻；不在下载、或者还没为进度通知过是 undefined。 */
  progressNotice: { readonly progress: number; readonly at: number } | undefined;
}

/** 软件换包前关上、打开插件的操作队列（需求 0258，经 `host.sock`）；`OperationQueue` 就是它。 */
export interface PluginSwapHold {
  /** 有正在换的插件回 `busy`、不等；没有就关上回 `held`。 */
  holdForAppSwap(): PluginHoldAnswer;
  release(): void;
}

/** 关着的队列没人打开时，过这么久自己打开（设计第 10.4 节：主进程崩了也不能一直关着）。 */
export const HOLD_LIMIT_MS = 120_000;
// 下载每收一块数据（16～64 KB）报一次进度；每次都通知的话，订着插件列表的一方每块都要整份重拼。同一步里进度比上次通知多出
// 这么多、或者隔了这么久才通知；下完（到 1）照常马上通知
const PROGRESS_NOTICE_STEP = 0.01;
const PROGRESS_NOTICE_INTERVAL_MS = 250;
const PROGRESS_DONE = 1;

function busyWith(id: PluginId): RemoteError {
  return new RemoteError({ code: 'CONFLICT', message: `正在进行别的操作：${id}，等它完成` });
}

function canceled(): RemoteError {
  return new RemoteError({ code: 'CANCELED', message: '操作取消了' });
}

// 取消时就 reject 的 promise；没人等它时 reject 也不算没处理
function abortionOf(signal: AbortSignal): Promise<never> {
  const { promise, reject } = Promise.withResolvers<never>();
  promise.catch(() => undefined);
  signal.addEventListener('abort', () => reject(canceled()), { once: true });
  return promise;
}

/**
 * 一台主机一个的插件操作队列（需求 0254，设计第 10.4、10.6 节）：记着每个进行中的操作走到哪、同一个插件同时只有一个操作；
 * 换上那一步全主机排一个队，一次只换一个。软件要换包时关上（`holdForAppSwap`）：有正在换的马上回 `busy`、不等；
 * 关着时下载、校验、出卡照常，换上那一步等队列打开（出入第 7 条）。
 */
export class OperationQueue implements PluginSwapHold {
  private readonly timers: Pick<HostTimers, 'schedule' | 'now'>;
  private readonly running = new Map<string, Running>();
  private readonly listeners = new Set<() => void>();
  private swapping: Promise<void> = Promise.resolve();
  private isSwapInProgress = false;
  private hold: { readonly opened: Promise<void>; readonly open: () => void } | undefined;
  private cancelHoldLimit: (() => void) | undefined;
  private isStopped = false;

  constructor(timers: Pick<HostTimers, 'schedule' | 'now'>) {
    this.timers = timers;
  }

  /**
   * 开一个操作，管 `pluginIds` 这几个插件；马上回，操作 id 交给页面。`isAlongside` 的（卸载）不看这几个插件有没有别的操作：
   * 卸载先出卡，你确认时才取消它们（设计第 10.6 节第 13 条）。
   * @throws `CONFLICT` 其中有插件已经有操作在进行；`UNAVAILABLE` host 正在停
   */
  begin(
    pluginIds: readonly PluginId[],
    firstStep: OperationStep,
    options: { readonly isAlongside?: boolean } = {},
  ): Operation {
    if (this.isStopped) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: 'host 正在停，不开新的操作' });
    }
    const busy = pluginIds.find((id) => this.operationOf(id) !== undefined);
    if (busy !== undefined && options.isAlongside !== true) {
      throw busyWith(busy);
    }
    const running: Running = {
      id: randomUUID(),
      pluginIds: [...pluginIds],
      controller: new AbortController(),
      step: firstStep,
      progressNotice: undefined,
    };
    this.running.set(running.id, running);
    this.notify();
    return this.viewOf(running);
  }

  /**
   * 开的时候还不知道管哪几个插件的操作（本地导入要先拆开包才知道是谁，需求 0256 出入第 2 条），知道了再占上。
   * @throws `CONFLICT` 其中有插件已经有别的操作在进行；`CANCELED` 这个操作已经结束
   */
  claim(operationId: string, pluginIds: readonly PluginId[]): void {
    const running = this.runningOf(operationId);
    const busy = pluginIds.find((id) => {
      const holder = this.operationOf(id);
      return holder !== undefined && holder.id !== operationId;
    });
    if (busy !== undefined) {
      throw busyWith(busy);
    }
    running.pluginIds = [...new Set([...running.pluginIds, ...pluginIds])];
    this.notify();
  }

  /** 操作走到下一步。已经结束、取消的不理。下载进度的通知按上面的步长、间隔合并，步子本身照样记下最新的。 */
  advance(operationId: string, step: OperationStep): void {
    const running = this.running.get(operationId);
    if (running === undefined || running.controller.signal.aborted) {
      return;
    }
    running.step = step;
    if (step.kind !== 'downloading') {
      running.progressNotice = undefined;
      this.notify();
      return;
    }
    const now = this.timers.now();
    const last = running.progressNotice;
    const isWorthNotice =
      last === undefined ||
      step.progress >= PROGRESS_DONE ||
      step.progress - last.progress >= PROGRESS_NOTICE_STEP ||
      now - last.at >= PROGRESS_NOTICE_INTERVAL_MS;
    if (!isWorthNotice) {
      return;
    }
    running.progressNotice = { progress: step.progress, at: now };
    this.notify();
  }

  /** 操作结束（做完、失败、取消都算）：插件空出来。 */
  finish(operationId: string): void {
    if (this.running.delete(operationId)) {
      this.notify();
    }
  }

  /**
   * 排队换上：等前面的换完、等队列打开（软件换包前关着），再跑 `swap`。已经取消了（包括 host 在停）、排队时取消了就不跑、抛
   * `CANCELED`；换上中取消不了。
   * @throws `CANCELED` 已经取消、排队时被取消；`swap` 抛的原样抛
   */
  async swap<T>(operationId: string, swap: () => Promise<T>): Promise<T> {
    const running = this.runningOf(operationId);
    // abortionOf 只等之后的取消：进来时已经取消了的在这里挡，不然排队那一下会先赢、照样换上
    if (running.controller.signal.aborted) {
      throw canceled();
    }
    this.advance(operationId, { kind: 'queued' });
    const previous = this.swapping;
    const { promise: done, resolve: release } = Promise.withResolvers<void>();
    this.swapping = previous.then(() => done);
    let isMine = false;
    try {
      // 排队时取消马上生效；后面排着的照样等前面这一个（`this.swapping` 挂在 `previous` 后面）
      const turn = previous.then(() => this.hold?.opened);
      await Promise.race([turn, abortionOf(running.controller.signal)]);
      isMine = true;
      this.isSwapInProgress = true;
      this.advance(operationId, { kind: 'swapping' });
      return await swap();
    } finally {
      // 排队时被取消的没换过，别把正在换的那一个的标记清掉
      if (isMine) {
        this.isSwapInProgress = false;
      }
      release();
    }
  }

  /**
   * 取消一个操作（P6）：下载中、校验中、等确认、排队中都能取消，做这个操作的一方收到 `signal` 自己收拾；没有这个操作不理。
   * @throws `CONFLICT` 已经在换上了
   */
  cancel(operationId: string): void {
    const running = this.running.get(operationId);
    if (running === undefined) {
      return;
    }
    if (running.step.kind === 'swapping') {
      throw new RemoteError({ code: 'CONFLICT', message: '已经在换上了，取消不了' });
    }
    running.controller.abort(canceled());
  }

  /** 取消这个插件进行中的操作（卸载确认时，设计第 10.6 节第 13 条）；换上中的不动。 */
  cancelFor(id: PluginId, except: string): void {
    for (const running of this.running.values()) {
      const isOther = running.id !== except && running.pluginIds.includes(id);
      if (isOther && running.step.kind !== 'swapping') {
        running.controller.abort(canceled());
      }
    }
  }

  /** 这个插件进行中的操作；没有是 undefined。 */
  operationOf(id: PluginId): Operation | undefined {
    const running = [...this.running.values()].find((candidate) =>
      candidate.pluginIds.includes(id),
    );
    return running === undefined ? undefined : this.viewOf(running);
  }

  /**
   * 软件换包前关上（K19 的 `holdPlugins`）：有正在换的马上回 `busy`、不等；没有就关上回 `held`，之后排到的换上等着。
   * 关着 {@link HOLD_LIMIT_MS} 没人打开就自己打开。已经关着的再关一次，重新计时。
   */
  holdForAppSwap(): PluginHoldAnswer {
    if (this.isSwapInProgress) {
      return 'busy';
    }
    if (this.hold === undefined) {
      const { promise, resolve } = Promise.withResolvers<void>();
      this.hold = { opened: promise, open: resolve };
    }
    this.cancelHoldLimit?.();
    this.cancelHoldLimit = this.timers.schedule(() => this.release(), HOLD_LIMIT_MS);
    this.notify();
    return 'held';
  }

  /** 打开（K19 的 `releasePlugins`，或者关着太久自己开）：等着的换上接着走。没关着不理。 */
  release(): void {
    this.cancelHoldLimit?.();
    this.cancelHoldLimit = undefined;
    const hold = this.hold;
    this.hold = undefined;
    hold?.open();
    if (hold !== undefined) {
      this.notify();
    }
  }

  /** 是不是关着（插件列表出「软件正在更新」的提示）。 */
  isHeld(): boolean {
    return this.hold !== undefined;
  }

  /**
   * host 停的时候（设计第 10.6 节第 7 条：先收这一摊再停插件）：不再开新的操作，取消还没在换上的（下载、校验、等确认、排队），
   * 等正在换的那一次做完，清掉关着太久自己打开的计时。停完以后不会再有操作改 `installed.json`。
   */
  async stop(): Promise<void> {
    this.isStopped = true;
    for (const running of this.running.values()) {
      if (running.step.kind !== 'swapping') {
        running.controller.abort(canceled());
      }
    }
    this.cancelHoldLimit?.();
    this.cancelHoldLimit = undefined;
    await this.swapping;
  }

  /** 操作、开关变了就调；回取消的函数。 */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private runningOf(operationId: string): Running {
    const running = this.running.get(operationId);
    if (running === undefined) {
      throw canceled();
    }
    return running;
  }

  private viewOf(running: Running): Operation {
    return {
      id: running.id,
      pluginIds: running.pluginIds,
      signal: running.controller.signal,
      step: running.step,
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
