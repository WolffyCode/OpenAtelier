/** 第一次重连之前等多久。照内部引擎。 */
const FIRST_RECONNECT_DELAY_MS = 1500;
/** 每多一次翻几倍。 */
const BACKOFF_FACTOR = 2;
/** 最多等这么久：翻到这里以后每次都等这么久。照内部引擎。 */
const MAX_RECONNECT_DELAY_MS = 30_000;

/**
 * 断开后第 `attempt` 次（从 0 起）重连之前等多久：照内部引擎的客户端，1.5 秒起每次翻倍，最多 30 秒，不加抖动。
 * 连上一次就从 0 重新算。
 */
export function reconnectDelay(attempt: number): number {
  return Math.min(FIRST_RECONNECT_DELAY_MS * BACKOFF_FACTOR ** attempt, MAX_RECONNECT_DELAY_MS);
}
