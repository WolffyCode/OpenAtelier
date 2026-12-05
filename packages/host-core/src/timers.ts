/** host 要用的时钟和计时器：握手超时、心跳租约。测试注入一个手动推进的，不用真等。 */
export interface HostTimers {
  /** 现在的时刻，毫秒。 */
  now(): number;
  /** 过 `delayMs` 毫秒后调一次 `callback`；返回取消函数，取消后不再调。 */
  schedule(callback: () => void, delayMs: number): () => void;
}

/** Node 自己的时钟和计时器。 */
export const SYSTEM_TIMERS: HostTimers = {
  now: () => Date.now(),
  schedule(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    return () => clearTimeout(handle);
  },
};
