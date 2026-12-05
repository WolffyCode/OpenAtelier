/** 第一次重连之前等多久。 */
const FIRST_RECONNECT_DELAY_MS = 500;
/** 每多一次翻几倍。 */
const BACKOFF_FACTOR = 2;
/** 最多等这么久：翻到这里以后每次都等这么久。 */
const MAX_RECONNECT_DELAY_MS = 10_000;

/** 抖动的幅度：在基准上下各浮动这么多，免得一批客户端在 host 重启后同时涌上来。 */
const JITTER_RATIO = 0.2;

/**
 * 断开后第 `attempt` 次（从 0 起）重连之前等多久：0.5、1、2、4、8、10 秒，之后都是 10 秒，
 * 每档上下浮动 20%。`random` 是 [0, 1) 的随机数，测试里注入固定值。
 */
export function reconnectDelay(attempt: number, random: () => number): number {
  const base = Math.min(
    FIRST_RECONNECT_DELAY_MS * BACKOFF_FACTOR ** attempt,
    MAX_RECONNECT_DELAY_MS,
  );
  // random() 落在 [0, 1)，换算成 [-1, 1) 再乘幅度
  const jitter = (random() * BACKOFF_FACTOR - 1) * JITTER_RATIO;
  return Math.round(base * (1 + jitter));
}
