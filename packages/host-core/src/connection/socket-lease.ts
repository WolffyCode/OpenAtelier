import type { HostTimers } from '../timers.ts';

const LEASE_MS = 45_000;

/**
 * 连接的心跳租约，照内部引擎 `websocket/physical-socket.ts` 的 `ApplicationSocketLease`：第一次收到 `ping` 时领租约，
 * 之后每收到一帧就续 45 秒；没 `ping` 过的连接没有租约，不因心跳断开。到期由服务按固定节奏检查。
 */
export class SocketLease<Socket extends object> {
  private readonly timers: HostTimers;
  private readonly deadlines = new Map<Socket, number>();

  constructor(timers: HostTimers) {
    this.timers = timers;
  }

  /** 领租约（收到 `ping` 时）：从现在起 45 秒。 */
  claim(socket: Socket): void {
    this.deadlines.set(socket, this.timers.now() + LEASE_MS);
  }

  /** 收到任何一帧时续租；还没领过的不算。 */
  renew(socket: Socket): void {
    if (this.deadlines.has(socket)) {
      this.claim(socket);
    }
  }

  /** 连接断了，不再看它。 */
  release(socket: Socket): void {
    this.deadlines.delete(socket);
  }

  /** 租约已经到期的连接。 */
  listExpired(): Socket[] {
    const now = this.timers.now();
    return [...this.deadlines].filter(([, deadline]) => deadline <= now).map(([socket]) => socket);
  }
}
