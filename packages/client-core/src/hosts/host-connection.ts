import {
  hostContract,
  hostFrameSchema,
  PROTOCOL_VERSION,
  RemoteError,
  wireName,
  type ClientFrame,
  type ClientId,
  type HostFrame,
  type HostId,
  type ServiceStatus,
  type TopicSpec,
} from '@openatelier/protocol';
import { createChangeNotifier } from '../notifier.ts';
import { reconnectDelay } from './backoff.ts';
import {
  TopicSubscriptions,
  type TopicHandle,
  type TopicListener,
  type TopicRequest,
} from './topic-subscriptions.ts';
import type { HostTransport, TransportConnector } from './transport.ts';

/** 开传输以后这么久还没收到 `welcome`，就断开重连。照内部引擎的连接超时。 */
const CONNECT_TIMEOUT_MS = 15_000;
/** 心跳间隔：在线时每隔这么久发一次 `ping`。 */
const PING_INTERVAL_MS = 15_000;
/** 连着这么多个心跳间隔什么都没收到，就当连接已经死了，断开重连。照内部引擎：错过两次就重连。 */
const MAX_SILENT_PINGS = 2;

/** 到一台 host 的连接现在怎样：在连、在线、断了（等着重连）、被拒（不再重连）。 */
export type HostConnectionState = 'connecting' | 'online' | 'offline' | 'rejected';

/** 被拒的原因：凭据不对、协议版本不一致，或者这个地址上的 host 不是要连的那台。 */
export type HostRejection = 'bad-credential' | 'protocol-mismatch' | 'wrong-host';

/** 要连的一台 host：它的 id、地址和凭据。由入口给出（Mac 客户端从 preload，浏览器页面从配对时存下的记录）。 */
export interface HostEndpoint {
  readonly hostId: HostId;
  readonly address: string;
  readonly credential: string;
}

/** 一条连接此刻的样子，变化时换一个新对象。 */
export interface HostConnectionInfo {
  readonly hostId: HostId;
  readonly state: HostConnectionState;
  /** host 这次启动的编号；还没连上过为 `null`。变了说明 host 重启过。 */
  readonly hostEpoch: string | null;
  readonly hostVersion: string | null;
  /** 各服务可不可用：`welcome` 里一份，之后跟着 `host.status` 话题变。 */
  readonly services: Readonly<Record<string, ServiceStatus>>;
  readonly rejection: HostRejection | null;
}

/** `hello` 里的客户端身份。`clientId` 在同一个客户端里不变，重连时也一样。 */
export interface ClientIdentity {
  readonly clientId: ClientId;
  readonly kind: 'window' | 'page' | 'shell';
  readonly version: string;
}

/**
 * 连接要的平台能力，由入口注入：开传输、定时器、抖动用的随机数。
 * 核心代码没有计时器和 WebSocket，测试里换成假时钟和内存里的假对端。
 */
export interface ConnectionPlatform {
  readonly connect: TransportConnector;
  /** 过 `delayMs` 毫秒调 `callback`；返回取消的函数。 */
  readonly afterDelay: (delayMs: number, callback: () => void) => () => void;
  /** [0, 1) 的随机数。 */
  readonly random: () => number;
}

/** 建一条连接要的东西：平台能力和 `hello` 里的客户端身份。 */
export interface HostConnectionOptions {
  readonly platform: ConnectionPlatform;
  readonly identity: ClientIdentity;
}

interface PendingRequest {
  readonly resolve: (output: unknown) => void;
  readonly reject: (error: RemoteError) => void;
}

// 一帧解析不出来说明两端说的不是一种话：交给调用方断开重连，这里只把它变成「没有这一帧」
function parseHostFrame(text: string): HostFrame | undefined {
  try {
    const parsed = hostFrameSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * 到一台 host 的一条连接：握手、心跳、断线退避重连、请求和持久订阅。请求在不在线时直接回 `UNAVAILABLE`，
 * 发出后断线回 `UNKNOWN_OUTCOME`；订阅登记在这里，断线重连后自己带游标重订。
 */
export class HostConnection {
  private info: HostConnectionInfo;
  private readonly changes = createChangeNotifier();
  private readonly pending = new Map<string, PendingRequest>();
  private readonly subscriptions: TopicSubscriptions;
  private transport: HostTransport | undefined;
  private transportToken: object | undefined;
  private frameCounter = 0;
  private reconnectAttempt = 0;
  private silentPings = 0;
  private hasHeardSinceLastPing = false;
  private cancelTimer: (() => void) | undefined;
  private isDisposed = false;
  private readonly endpoint: HostEndpoint;
  private readonly options: HostConnectionOptions;

  constructor(endpoint: HostEndpoint, options: HostConnectionOptions) {
    this.endpoint = endpoint;
    this.options = options;
    this.info = {
      hostId: endpoint.hostId,
      state: 'connecting',
      hostEpoch: null,
      hostVersion: null,
      services: {},
      rejection: null,
    };
    this.subscriptions = new TopicSubscriptions({
      send: (frame) => this.sendFrame(frame),
      nextId: () => this.nextFrameId('s'),
      isServiceAvailable: (service) => this.info.services[service]?.available !== false,
    });
    this.watchServiceStatus();
  }

  /** 开始连。 */
  connect(): void {
    this.openTransport();
  }

  /** 这条连接此刻的样子。 */
  current(): HostConnectionInfo {
    return this.info;
  }

  /** 连接的样子变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /**
   * 调一个方法，`method` 是线上名。不在线时直接失败 `UNAVAILABLE`（不排队）；发出后断线失败 `UNKNOWN_OUTCOME`；
   * host 回的错误原样变成 {@link RemoteError}。出参不在这里校验，由调用代理按声明校验。
   */
  request(method: string, input: unknown): Promise<unknown> {
    if (this.info.state !== 'online') {
      return Promise.reject(this.unavailable());
    }
    const id = this.nextFrameId('r');
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sendFrame({ t: 'req', id, method, input });
    });
  }

  /** 登记一条持久订阅，见 {@link TopicSubscriptions}。 */
  watch<Spec extends TopicSpec>(
    request: TopicRequest<Spec>,
    listener: TopicListener<Spec>,
  ): TopicHandle {
    return this.subscriptions.add(request, listener);
  }

  /** 断开且不再重连；还没回的请求回 `UNKNOWN_OUTCOME`。 */
  dispose(): void {
    this.isDisposed = true;
    this.cancelTimer?.();
    this.closeTransport();
    if (this.info.state !== 'rejected') {
      this.update({ state: 'offline' });
    }
  }

  private watchServiceStatus(): void {
    const applyStatus = (services: Readonly<Record<string, ServiceStatus>>) => {
      this.update({ services });
      this.subscriptions.servicesChanged();
    };
    this.subscriptions.add(
      {
        service: hostContract.name,
        topic: wireName(hostContract, 'status'),
        spec: hostContract.topics.status,
        args: {},
      },
      {
        onOpening: ({ data }) => applyStatus(data.services),
        onEvent: (data) => applyStatus(data.services),
      },
    );
  }

  private openTransport(): void {
    this.cancelTimer = this.options.platform.afterDelay(CONNECT_TIMEOUT_MS, () => {
      this.cancelTimer = undefined;
      this.closeTransport();
    });
    const token = {};
    this.transportToken = token;
    this.update({ state: 'connecting' });
    const isCurrent = () => this.transportToken === token;
    this.transport = this.options.platform.connect(this.endpoint.address, {
      onOpen: () => {
        if (isCurrent()) {
          this.sendHello();
        }
      },
      onMessage: (text) => {
        if (isCurrent()) {
          this.receive(text);
        }
      },
      onClose: () => {
        if (isCurrent()) {
          this.closeTransport();
        }
      },
    });
  }

  private sendHello(): void {
    const { identity } = this.options;
    this.transport?.send(
      JSON.stringify({
        t: 'hello',
        protocol: PROTOCOL_VERSION,
        credential: this.endpoint.credential,
        clientId: identity.clientId,
        client: { kind: identity.kind, version: identity.version },
      } satisfies ClientFrame),
    );
  }

  private receive(text: string): void {
    const frame = parseHostFrame(text);
    if (frame === undefined) {
      this.closeTransport();
      return;
    }
    this.hasHeardSinceLastPing = true;
    this.silentPings = 0;
    switch (frame.t) {
      case 'welcome':
        this.receiveWelcome(frame);
        return;
      case 'hello.rejected':
        this.reject(frame.reason);
        return;
      case 'res':
        this.settle(frame);
        return;
      case 'pong':
        return;
      case 'sub.open':
      case 'sub.event':
      case 'sub.reset':
      case 'sub.closed':
        this.subscriptions.receive(frame);
    }
  }

  private receiveWelcome(frame: Extract<HostFrame, { t: 'welcome' }>): void {
    if (frame.hostId !== this.endpoint.hostId) {
      this.reject('wrong-host');
      return;
    }
    const isHostEpochChanged =
      this.info.hostEpoch !== null && this.info.hostEpoch !== frame.hostEpoch;
    this.reconnectAttempt = 0;
    this.cancelTimer?.();
    this.update({
      state: 'online',
      hostEpoch: frame.hostEpoch,
      hostVersion: frame.hostVersion,
      services: frame.services,
    });
    this.scheduleHeartbeat();
    this.subscriptions.resume(isHostEpochChanged);
  }

  private settle(frame: Extract<HostFrame, { t: 'res' }>): void {
    const request = this.pending.get(frame.id);
    if (request === undefined) {
      return;
    }
    this.pending.delete(frame.id);
    if (frame.result.ok) {
      request.resolve(frame.result.output);
      return;
    }
    request.reject(new RemoteError(frame.result.error));
  }

  private scheduleHeartbeat(): void {
    this.hasHeardSinceLastPing = false;
    this.cancelTimer = this.options.platform.afterDelay(PING_INTERVAL_MS, () => {
      this.cancelTimer = undefined;
      if (!this.hasHeardSinceLastPing) {
        this.silentPings += 1;
      }
      if (this.silentPings >= MAX_SILENT_PINGS) {
        this.closeTransport();
        return;
      }
      this.sendFrame({ t: 'ping', at: Date.now() });
      this.scheduleHeartbeat();
    });
  }

  /** 这条传输不要了：关掉它、清掉在路上的请求和订阅，不是被拒、没注销的话排下一次重连。 */
  private closeTransport(): void {
    const transport = this.transport;
    this.transport = undefined;
    this.transportToken = undefined;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    transport?.close();
    this.failPending();
    this.subscriptions.suspend();
    const shouldReconnect = !this.isDisposed && this.info.state !== 'rejected';
    if (!shouldReconnect) {
      return;
    }
    this.update({ state: 'offline' });
    const delay = reconnectDelay(this.reconnectAttempt, this.options.platform.random);
    this.reconnectAttempt += 1;
    this.cancelTimer = this.options.platform.afterDelay(delay, () => this.openTransport());
  }

  private reject(reason: HostRejection): void {
    this.update({ state: 'rejected', rejection: reason });
    this.closeTransport();
  }

  private failPending(): void {
    const requests = [...this.pending.values()];
    this.pending.clear();
    const error = new RemoteError({
      code: 'UNKNOWN_OUTCOME',
      message: `请求发出后跟 host ${this.endpoint.hostId} 断开了，不知道执行了没有`,
    });
    requests.forEach((request) => request.reject(error));
  }

  private sendFrame(frame: ClientFrame): boolean {
    if (this.transport === undefined || this.info.state !== 'online') {
      return false;
    }
    this.transport.send(JSON.stringify(frame));
    return true;
  }

  private nextFrameId(prefix: string): string {
    this.frameCounter += 1;
    return `${prefix}${this.frameCounter}`;
  }

  private unavailable(): RemoteError {
    return new RemoteError({
      code: 'UNAVAILABLE',
      message: `跟 host ${this.endpoint.hostId} 没连上`,
    });
  }

  private update(patch: Partial<HostConnectionInfo>): void {
    this.info = { ...this.info, ...patch };
    this.changes.notify();
  }
}
