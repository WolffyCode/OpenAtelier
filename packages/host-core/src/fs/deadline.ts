import type { HostTimers } from '../timers.ts';

/** 一个请求的期限：调用方取消、或者到了时间，`signal` 就取消；`isTimedOut` 分得清是哪一种。 */
export interface Deadline {
  readonly signal: AbortSignal;
  isTimedOut(): boolean;
  /** 用完了：停掉计时器、不再跟着调用方的取消。 */
  dispose(): void;
}

/** 调用方的 `signal` 加上 `timeoutMs` 的时限。 */
export function deadlineOf(signal: AbortSignal, timeoutMs: number, timers: HostTimers): Deadline {
  const controller = new AbortController();
  let isTimedOut = false;
  const followCaller = (): void => controller.abort(signal.reason);
  if (signal.aborted) {
    followCaller();
  }
  signal.addEventListener('abort', followCaller, { once: true });
  const cancelTimer = timers.schedule(() => {
    isTimedOut = true;
    controller.abort(new Error(`超过 ${timeoutMs} 毫秒`));
  }, timeoutMs);
  return {
    signal: controller.signal,
    isTimedOut: () => isTimedOut,
    dispose() {
      cancelTimer();
      signal.removeEventListener('abort', followCaller);
    },
  };
}

/**
 * 等 `promise`，`signal` 取消时不再等、以取消的原因失败。`promise` 本身不会因此停下：
 * 卡在系统调用里的读盘停不下来，调用方只是不再等它。
 */
export function waitUnlessAborted<Value>(
  promise: Promise<Value>,
  signal: AbortSignal,
): Promise<Value> {
  if (signal.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const stopWaiting = (): void => reject(signal.reason);
    signal.addEventListener('abort', stopWaiting, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', stopWaiting);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stopWaiting);
        reject(error);
      },
    );
  });
}
