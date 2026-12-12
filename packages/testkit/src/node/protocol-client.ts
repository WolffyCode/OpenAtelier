import { hostFrameSchema, PROTOCOL_RANGE, type HostFrame } from '@openatelier/protocol';

/** 连接关掉时的断开码和原因。 */
export interface ClosedSocket {
  readonly code: number;
  readonly reason: string;
}

/** host 回的握手结果：`welcome` 或者 `hello.rejected`。 */
export type HelloReply = Extract<HostFrame, { t: 'welcome' | 'hello.rejected' }>;

/** 直接收发协议帧的客户端，给 host 契约测试用。host 发来的每一帧都按协议的 schema 校验，不合就让等待失败。 */
export interface ProtocolClient {
  /** 收到的全部帧，按到达顺序。 */
  readonly frames: readonly HostFrame[];
  /** 连接关掉时兑现。 */
  readonly closed: Promise<ClosedSocket>;
  /** 发一帧，原样转成 JSON；测坏帧时可以发不合协议的东西。 */
  send(frame: unknown): void;
  /** 发一段原始文字，测不是 JSON 的帧。 */
  sendText(text: string): void;
  /**
   * 发 `hello`，等 `welcome` 或 `hello.rejected`。`protocol` 原样发出，测别的协议（比如协议 1 的数字）时用；带 `windowId` 的
   * 像本机 host 的窗口那样要界面系统插件的版本组（需求 0265）。
   */
  hello(credential: string, protocol?: unknown, windowId?: string): Promise<HelloReply>;
  /**
   * 等第一条满足条件、还没被之前的 `next` 拿走的帧，拿走它。已经收到的也算。
   * @throws 等到连接关掉、或者收到不合协议的帧时
   */
  next<Frame extends HostFrame>(matches: (frame: HostFrame) => frame is Frame): Promise<Frame>;
  /** 主动关掉连接。 */
  close(): void;
}

interface Waiter {
  readonly matches: (frame: HostFrame) => boolean;
  readonly resolve: (frame: HostFrame) => void;
  readonly reject: (error: Error) => void;
}

const CLIENT_VERSION = '0.0.0-test';
let clientCount = 0;

/** 认帧种类的谓词：`client.next(frameOf('sub.event'))`。 */
export function frameOf<Kind extends HostFrame['t']>(
  kind: Kind,
  id?: string,
): (frame: HostFrame) => frame is Extract<HostFrame, { t: Kind }> {
  return (frame): frame is Extract<HostFrame, { t: Kind }> => {
    const hasId = id === undefined || ('id' in frame && frame.id === id);
    return frame.t === kind && hasId;
  };
}

class SocketProtocolClient implements ProtocolClient {
  readonly frames: HostFrame[] = [];
  readonly closed: Promise<ClosedSocket>;
  private readonly socket: WebSocket;
  private readonly taken = new Set<HostFrame>();
  private waiters: Waiter[] = [];
  private failure: Error | undefined;

  constructor(socket: WebSocket) {
    this.socket = socket;
    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', (event) => {
        this.fail(new Error(`连接关了（${event.code}），还在等的帧没等到`));
        resolve({ code: event.code, reason: event.reason });
      });
    });
    socket.addEventListener('message', (event) => this.receive(String(event.data)));
  }

  send(frame: unknown): void {
    this.socket.send(JSON.stringify(frame));
  }

  sendText(text: string): void {
    this.socket.send(text);
  }

  async hello(
    credential: string,
    protocol: unknown = PROTOCOL_RANGE,
    windowId?: string,
  ): Promise<HelloReply> {
    clientCount += 1;
    this.send({
      t: 'hello',
      protocol,
      features: [],
      credential,
      clientId: `test-client-${clientCount}`,
      client: { kind: 'shell', version: CLIENT_VERSION },
      ...(windowId === undefined ? {} : { windowId }),
    });
    return this.next(
      (frame): frame is HelloReply => frame.t === 'welcome' || frame.t === 'hello.rejected',
    );
  }

  next<Frame extends HostFrame>(matches: (frame: HostFrame) => frame is Frame): Promise<Frame> {
    const found = this.frames.find(
      (frame): frame is Frame => !this.taken.has(frame) && matches(frame),
    );
    if (found !== undefined) {
      this.taken.add(found);
      return Promise.resolve(found);
    }
    if (this.failure !== undefined) {
      return Promise.reject(this.failure);
    }
    return new Promise((resolve, reject) => {
      const deliver = (frame: HostFrame): void => {
        if (matches(frame)) {
          resolve(frame);
        }
      };
      this.waiters.push({ matches, resolve: deliver, reject });
    });
  }

  close(): void {
    this.socket.close();
  }

  private receive(text: string): void {
    const parsed = hostFrameSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      this.fail(new Error(`host 发来的帧不合协议：${text}\n${parsed.error.message}`));
      return;
    }
    const frame = parsed.data;
    this.frames.push(frame);
    const waiter = this.waiters.find((candidate) => candidate.matches(frame));
    if (waiter === undefined) {
      return;
    }
    this.waiters = this.waiters.filter((candidate) => candidate !== waiter);
    this.taken.add(frame);
    waiter.resolve(frame);
  }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const waiter of this.waiters) {
      waiter.reject(error);
    }
    this.waiters = [];
  }
}

/**
 * 连上 host 的 WebSocket 地址（还没握手）。用 Node 自带的 WebSocket，跟浏览器里的是同一个接口。
 * @throws 连不上时
 */
export function connectProtocolClient(url: string): Promise<ProtocolClient> {
  const socket = new WebSocket(url);
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve(new SocketProtocolClient(socket)), {
      once: true,
    });
    socket.addEventListener('error', () => reject(new Error(`连不上 ${url}`)), { once: true });
  });
}
