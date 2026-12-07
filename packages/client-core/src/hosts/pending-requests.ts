import { RemoteError, type ClientFrame, type HostFrame } from '@openatelier/protocol';
import type { CancelSignal } from '@openatelier/sdk';

/** 连接中的请求最多排多久，超时回 `UNAVAILABLE`。照内部引擎：等连接的上限就是它一次调用的默认超时 60 秒。 */
const QUEUE_TIMEOUT_MS = 60_000;

/** 请求要用连接的哪几样：发帧、生成帧 id、定时器，以及报错时怎么称呼这台 host。 */
export interface RequestWire {
  send(frame: ClientFrame): boolean;
  nextId(): string;
  afterDelay(delayMs: number, callback: () => void): () => void;
  describeHost(): string;
  /** 发帧前按最新状态核对，排队的请求出队时也要核对。 */
  unavailableReason?(method: string): RemoteError | undefined;
}

interface Waiter {
  readonly resolve: (output: unknown) => void;
  readonly reject: (error: RemoteError) => void;
}

interface QueuedRequest {
  readonly dispatch: () => void;
  readonly fail: (error: RemoteError) => void;
  readonly cancelTimer: () => void;
}

/** 一个要发的请求：线上名、入参，和调用方不要结果时取消它的信号。 */
export interface OutgoingRequest {
  readonly method: string;
  readonly input: unknown;
  readonly signal?: CancelSignal | undefined;
}

function canceled(method: string): RemoteError {
  return new RemoteError({ code: 'CANCELED', message: `${method} 已取消` });
}

// 结果出来以后不再听取消
function settledOnce(waiter: Waiter, stopListening: () => void): Waiter {
  return {
    resolve: (output) => {
      stopListening();
      waiter.resolve(output);
    },
    reject: (error) => {
      stopListening();
      waiter.reject(error);
    },
  };
}

/**
 * 一条连接上还没结果的请求：发出去等回复的，和连接中排着等连上的。照内部引擎的客户端：在连的时候请求先排着，
 * 连上就发，最多等 60 秒；连接断了，发出去的回 `UNKNOWN_OUTCOME`（不知道执行了没有），排着的回 `UNAVAILABLE`（没发出去）。
 * 调用方取消时马上回 `CANCELED`：排着的直接撤掉，发出去的再发一个 `cancel` 帧，之后来的回复不理。
 */
export class PendingRequests {
  private readonly sent = new Map<string, Waiter>();
  private queued: QueuedRequest[] = [];
  private readonly wire: RequestWire;

  constructor(wire: RequestWire) {
    this.wire = wire;
  }

  /** 马上发出去，等回复。 */
  send(request: OutgoingRequest): Promise<unknown> {
    const { method, input, signal } = request;
    if (signal?.isCancelled === true) {
      return Promise.reject(canceled(method));
    }
    const unavailable = this.wire.unavailableReason?.(method);
    if (unavailable !== undefined) {
      return Promise.reject(unavailable);
    }
    const id = this.wire.nextId();
    return new Promise((resolve, reject) => {
      const stopListening =
        signal?.onCancel(() => {
          if (this.sent.delete(id)) {
            this.wire.send({ t: 'cancel', id });
            reject(canceled(method));
          }
        }) ?? (() => undefined);
      this.sent.set(id, settledOnce({ resolve, reject }, stopListening));
      this.wire.send({ t: 'req', id, method, input });
    });
  }

  /** 排着，连上就发；60 秒还没连上回 `UNAVAILABLE`。 */
  enqueue(request: OutgoingRequest): Promise<unknown> {
    const { method, signal } = request;
    if (signal?.isCancelled === true) {
      return Promise.reject(canceled(method));
    }
    return new Promise((resolve, reject) => {
      const withdraw = (error: RemoteError) => {
        this.queued = this.queued.filter((candidate) => candidate !== queued);
        queued.cancelTimer();
        reject(error);
      };
      const stopListening = signal?.onCancel(() => withdraw(canceled(method))) ?? (() => undefined);
      const queued: QueuedRequest = {
        dispatch: () => {
          stopListening();
          this.send(request).then(resolve, reject);
        },
        fail: (error) => {
          stopListening();
          reject(error);
        },
        cancelTimer: this.wire.afterDelay(QUEUE_TIMEOUT_MS, () => {
          stopListening();
          withdraw(this.unavailable(`等了 60 秒还没连上 ${this.wire.describeHost()}`));
        }),
      };
      this.queued.push(queued);
    });
  }

  /** 连上了：把排着的按先后发出去。 */
  flush(): void {
    const queued = this.queued;
    this.queued = [];
    for (const request of queued) {
      request.cancelTimer();
      request.dispatch();
    }
  }

  /** 收到一个回复；不认识的 id 是断线前发出、已经按结果不明处理过的，不用管。 */
  settle(frame: Extract<HostFrame, { t: 'res' }>): void {
    const waiter = this.sent.get(frame.id);
    if (waiter === undefined) {
      return;
    }
    this.sent.delete(frame.id);
    if (frame.result.ok) {
      waiter.resolve(frame.result.output);
      return;
    }
    waiter.reject(new RemoteError(frame.result.error));
  }

  /** 连接断了：发出去的回 `UNKNOWN_OUTCOME`，排着的回 `UNAVAILABLE`。 */
  failAll(): void {
    const host = this.wire.describeHost();
    const sent = [...this.sent.values()];
    this.sent.clear();
    const unknown = new RemoteError({
      code: 'UNKNOWN_OUTCOME',
      message: `请求发出后跟 ${host} 断开了，不知道执行了没有`,
    });
    sent.forEach((waiter) => waiter.reject(unknown));
    const queued = this.queued;
    this.queued = [];
    for (const request of queued) {
      request.cancelTimer();
      request.fail(this.unavailable(`还没连上 ${host} 就断了`));
    }
  }

  /** 不在线也不在连时的回复。 */
  unavailable(message: string): RemoteError {
    return new RemoteError({ code: 'UNAVAILABLE', message });
  }
}
