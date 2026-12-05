/** 发送队列往下交给的 WebSocket：写进系统之后（或失败时）调回调。 */
export interface OutboxSocket {
  send(text: string, callback: (error?: Error) => void): void;
}

/** 积压的上限：每个客户端每条订阅最多这么多条增量、这么多字节（设计第 10.2 节）。 */
export interface BacklogLimits {
  readonly maxEvents: number;
  readonly maxBytes: number;
}

interface QueuedFrame {
  readonly text: string;
  readonly bytes: number;
  /** 是哪条订阅的增量；不是增量的帧没有。 */
  readonly owner: object | undefined;
}

interface Backlog {
  events: number;
  bytes: number;
}

// 交给 WebSocket 还没写进系统的字节上限。交出去的撤不回来，只有还排在自己队列里的才能「丢掉积压」，
// 所以只放这么一小段进去；它够大，本机回环和局域网上不会因此变慢
// 64 KiB
const SOCKET_WINDOW_BYTES = 65_536;

/**
 * 一条连接的发送队列：按顺序发，同时按订阅记积压（还排在队列里、没交给 WebSocket 的增量）。`enqueueEvent` 超了上限就不收、返回 `false`，
 * 由订阅自己丢掉积压、发 `sub.reset`。
 */
export class Outbox {
  private readonly socket: OutboxSocket;
  private readonly limits: BacklogLimits;
  private readonly onSendError: (error: Error) => void;
  private queue: QueuedFrame[] = [];
  // 按订阅对象记，不按 id：客户端可以在旧订阅的增量还排着的时候用同一个 id 再订
  private readonly backlogs = new WeakMap<object, Backlog>();
  private inFlightBytes = 0;
  private isClosed = false;

  constructor(
    socket: OutboxSocket,
    options: { readonly limits: BacklogLimits; readonly onSendError: (error: Error) => void },
  ) {
    this.socket = socket;
    this.limits = options.limits;
    this.onSendError = options.onSendError;
  }

  /** 排一帧不算积压的（`res`、`sub.open`、`sub.reset`、`sub.closed`、握手和心跳）。 */
  enqueue(frame: object): void {
    const text = JSON.stringify(frame);
    this.push({ text, bytes: Buffer.byteLength(text), owner: undefined });
  }

  /** 排 `owner` 这条订阅的一条增量；它的积压已经到了上限时不收，返回 `false`。 */
  enqueueEvent(frame: object, owner: object): boolean {
    const text = JSON.stringify(frame);
    const bytes = Buffer.byteLength(text);
    const backlog = this.backlogs.get(owner) ?? { events: 0, bytes: 0 };
    const isOverLimit =
      backlog.events + 1 > this.limits.maxEvents || backlog.bytes + bytes > this.limits.maxBytes;
    if (isOverLimit) {
      return false;
    }
    backlog.events += 1;
    backlog.bytes += bytes;
    this.backlogs.set(owner, backlog);
    this.push({ text, bytes, owner });
    return true;
  }

  /** 丢掉 `owner` 这条订阅还排在队列里的增量。 */
  discard(owner: object): void {
    this.queue = this.queue.filter((frame) => frame.owner !== owner);
    this.backlogs.delete(owner);
  }

  /** 连接断了：清空，之后什么都不发。 */
  close(): void {
    this.isClosed = true;
    this.queue = [];
  }

  private push(frame: QueuedFrame): void {
    if (this.isClosed) {
      return;
    }
    this.queue.push(frame);
    this.flush();
  }

  private flush(): void {
    while (!this.isClosed && this.inFlightBytes < SOCKET_WINDOW_BYTES) {
      const frame = this.queue.shift();
      if (frame === undefined) {
        return;
      }
      this.release(frame);
      this.inFlightBytes += frame.bytes;
      this.socket.send(frame.text, (error) => {
        this.inFlightBytes -= frame.bytes;
        if (error !== undefined) {
          this.onSendError(error);
          return;
        }
        this.flush();
      });
    }
  }

  private release(frame: QueuedFrame): void {
    if (frame.owner === undefined) {
      return;
    }
    const backlog = this.backlogs.get(frame.owner);
    if (backlog === undefined) {
      return;
    }
    backlog.events -= 1;
    backlog.bytes -= frame.bytes;
  }
}
