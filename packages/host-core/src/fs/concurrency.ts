import { setImmediate as nextTurn } from 'node:timers/promises';

/**
 * 对 `items` 的每一项调 `task`，同一时间最多 `concurrency` 个在跑；结果按原来的顺序。
 * 每开始一项前查 `signal`，取消了就不再开始新的，已经在跑的等它们结束后整体以取消的原因失败。
 */
export async function mapConcurrently<Item, Result>(
  items: readonly Item[],
  options: { readonly concurrency: number; readonly signal: AbortSignal },
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results = Array.from<Result>({ length: items.length });
  // 几个 worker 共用一个迭代器，谁空了谁取下一项
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) {
      options.signal.throwIfAborted();
      results[index] = await task(item);
    }
  };
  const workerCount = Math.min(options.concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

/** 让出事件循环一次：长循环里每隔一批调一下，别的连接的帧和计时器才不被饿着。 */
export function yieldToEventLoop(): Promise<void> {
  return nextTurn();
}

/** 限流：同一时间最多几个调用在跑，多的排队。 */
export type CallLimiter = <Value>(call: () => Promise<Value>) => Promise<Value>;

/** 同一时间最多 `concurrency` 个调用在跑的限流。 */
export function createCallLimiter(concurrency: number): CallLimiter {
  let running = 0;
  const waiting: (() => void)[] = [];
  const release = (): void => {
    running -= 1;
    waiting.shift()?.();
  };
  return async (call) => {
    if (running >= concurrency) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    running += 1;
    try {
      return await call();
    } finally {
      release();
    }
  };
}

/** 同一个键还没返回的调用共用一次，所有调用经同一个限流。 */
export class SharedCalls<Value> {
  private readonly limiter: CallLimiter;
  private readonly pending = new Map<string, Promise<Value>>();

  constructor(limiter: CallLimiter) {
    this.limiter = limiter;
  }

  /** 这个键已经有调用在跑就等它，没有就经限流开一个。 */
  run(key: string, call: () => Promise<Value>): Promise<Value> {
    const pending = this.pending.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const started = this.limiter(call).finally(() => this.pending.delete(key));
    this.pending.set(key, started);
    return started;
  }
}
