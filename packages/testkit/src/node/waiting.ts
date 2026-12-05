/** 等到某个状态再往下走，不写固定等待。 */
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_TIMEOUT_MS = 90_000;
const POLL_INTERVAL_MS = 100;

/** 反复探测，直到拿到一个不是 undefined 的结果；超时就抛错，写明在等什么。 */
export async function waitUntil<T>(
  probe: () => Promise<T | undefined>,
  description: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await probe();
    if (result !== undefined) {
      return result;
    }
    if (Date.now() > deadline) {
      throw new Error(`等了 ${timeoutMs} 毫秒还没等到：${description}`);
    }
    await sleep(POLL_INTERVAL_MS);
  }
}
