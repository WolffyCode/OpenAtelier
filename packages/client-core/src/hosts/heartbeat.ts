/** 在线后每隔这么久发一次 `ping`（从上一次检查结束算起）。照内部引擎。 */
const PING_INTERVAL_MS = 10_000;
/** 发出 `ping` 以后等这么久。照内部引擎。 */
const PING_TIMEOUT_MS = 15_000;
/** 连着这么多次检查都什么帧也没收到，就当连接死了。照内部引擎。 */
const SILENT_CHECKS_BEFORE_RECONNECT = 2;

/** 心跳要的东西：定时器、发 `ping`、连接死了以后怎么办。 */
export interface HeartbeatOptions {
  readonly afterDelay: (delayMs: number, callback: () => void) => () => void;
  readonly sendPing: () => void;
  readonly onDead: () => void;
}

/**
 * 在线时的存活检查，照内部引擎的客户端：每 10 秒发一次 `ping`、等 15 秒，`pong` 回来了就过 10 秒再检查；
 * 等的这段时间里收到任何一帧也算活着（大的推送可能把 `pong` 挤在后面）。连着两次检查什么都没收到，才断开重连；
 * 任何时候收到一帧都把连续失败清零。
 */
export class Heartbeat {
  private readonly options: HeartbeatOptions;
  private cancelTimer: (() => void) | undefined;
  private isChecking = false;
  private hasActivity = false;
  private silentChecks = 0;

  constructor(options: HeartbeatOptions) {
    this.options = options;
  }

  /** 连上了：从头开始检查。 */
  start(): void {
    this.stop();
    this.silentChecks = 0;
    this.scheduleCheck();
  }

  /** 断了：停掉。 */
  stop(): void {
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.isChecking = false;
  }

  /** 收到了一帧；`isPong` 为真时这次检查就算过了。 */
  heard(isPong: boolean): void {
    this.silentChecks = 0;
    if (!this.isChecking) {
      return;
    }
    this.hasActivity = true;
    if (isPong) {
      this.stop();
      this.scheduleCheck();
    }
  }

  private scheduleCheck(): void {
    this.cancelTimer = this.options.afterDelay(PING_INTERVAL_MS, () => this.check());
  }

  private check(): void {
    this.isChecking = true;
    this.hasActivity = false;
    this.options.sendPing();
    this.cancelTimer = this.options.afterDelay(PING_TIMEOUT_MS, () => this.expire());
  }

  private expire(): void {
    this.isChecking = false;
    this.cancelTimer = undefined;
    if (!this.hasActivity) {
      this.silentChecks += 1;
    }
    if (this.silentChecks >= SILENT_CHECKS_BEFORE_RECONNECT) {
      this.silentChecks = 0;
      this.options.onDead();
      return;
    }
    this.scheduleCheck();
  }
}
