import {
  hostContract,
  hostFrameSchema,
  pluginsContract,
  pluginIdOfService,
  RemoteError,
  splitWireName,
  PROTOCOL_VERSION,
  wireName,
  type ClientFrame,
  type ClientId,
  type HostFrame,
  type PluginInfo,
  type ServiceStatus,
  type TopicSpec,
} from '@openatelier/protocol';
import { isPluginLinkUsable, pluginLinkOf } from '@openatelier/sdk';
import type {
  HostConnectionInfo,
  HostEndpoint,
  TopicHandle,
  TopicListener,
} from '@openatelier/sdk';
import { createChangeNotifier } from '../notifier.ts';
import { reconnectDelay } from './backoff.ts';
import { Heartbeat } from './heartbeat.ts';
import { PendingRequests, type OutgoingRequest } from './pending-requests.ts';
import { TopicSubscriptions, type TopicRequest } from './topic-subscriptions.ts';
import type { HostTransport, TransportConnector } from './transport.ts';

/** 开传输以后这么久还没收到 `welcome`，就断开重连。照内部引擎的连接超时。 */
const CONNECT_TIMEOUT_MS = 15_000;

/** `hello` 里的客户端身份。`clientId` 在同一个客户端里不变，重连时也一样。 */
export interface ClientIdentity {
  readonly clientId: ClientId;
  readonly kind: 'window' | 'page' | 'shell';
  readonly version: string;
}

/**
 * 连接要的平台能力，由入口注入：开传输、定时器、时钟。核心代码没有计时器和 WebSocket，测试里换成假时钟和内存里的假对端。
 */
export interface ConnectionPlatform {
  readonly connect: TransportConnector;
  /** 过 `delayMs` 毫秒调 `callback`；返回取消的函数。 */
  readonly afterDelay: (delayMs: number, callback: () => void) => () => void;
  /** 现在的时刻，毫秒时间戳，跟 `afterDelay` 同一个钟；算下一次重试的时刻用。 */
  readonly now: () => number;
}

/** 建一条连接要的东西：平台能力和 `hello` 里的客户端身份。 */
export interface HostConnectionOptions {
  readonly platform: ConnectionPlatform;
  readonly identity: ClientIdentity;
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
 * 到一台 host 的一条连接：握手、心跳、断线退避重连、请求和持久订阅，行为照内部引擎的客户端。
 * 请求在线时直接发，在连时排着等连上，断开（等重连）和被拒时直接回 `UNAVAILABLE`；发出后断线回 `UNKNOWN_OUTCOME`。
 * 订阅登记在这里，断线重连后自己带游标重订。
 */
export class HostConnection {
  private info: HostConnectionInfo;
  private readonly changes = createChangeNotifier();
  private readonly requests: PendingRequests;
  private readonly subscriptions: TopicSubscriptions;
  private readonly heartbeat: Heartbeat;
  private transport: HostTransport | undefined;
  private transportToken: object | undefined;
  private frameCounter = 0;
  private reconnectAttempt = 0;
  /** 连接超时或者重连的定时器：两者不会同时在跑。 */
  private cancelTimer: (() => void) | undefined;
  private isDisposed = false;
  private pluginWatch: TopicHandle | undefined;
  private readonly endpoint: HostEndpoint;
  private readonly options: HostConnectionOptions;
  private readonly pageContractOf: (pluginId: string) => number | undefined;

  constructor(
    endpoint: HostEndpoint,
    options: HostConnectionOptions,
    pageContractOf: (pluginId: string) => number | undefined,
  ) {
    this.endpoint = endpoint;
    this.options = options;
    this.pageContractOf = pageContractOf;
    this.info = {
      address: endpoint.address,
      hostId: null,
      state: 'connecting',
      isLocal: endpoint.isLocal === true,
      nextRetryAt: null,
      hostEpoch: null,
      hostVersion: null,
      services: {},
      plugins: null,
      pluginApi: null,
      safeMode: null,
      rejection: null,
    };
    const { afterDelay } = options.platform;
    this.requests = new PendingRequests({
      send: (frame) => this.sendFrame(frame),
      nextId: () => this.nextFrameId('r'),
      afterDelay,
      unavailableReason: (method) => {
        const target = splitWireName(method);
        return target === undefined ? undefined : this.pluginUnavailable(target.service);
      },
      describeHost: () => `host ${this.info.hostId ?? endpoint.address}`,
    });
    this.subscriptions = new TopicSubscriptions({
      send: (frame) => this.sendFrame(frame),
      nextId: () => this.nextFrameId('s'),
      isServiceAvailable: (service) =>
        this.info.services[service]?.available !== false &&
        this.pluginUnavailable(service) === undefined,
    });
    this.heartbeat = new Heartbeat({
      afterDelay,
      sendPing: () => this.sendFrame({ t: 'ping', at: Date.now() }),
      onDead: () => this.closeTransport(),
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
   * 调一个方法，`method` 是线上名。在线时直接发；在连时排着，连上就发，60 秒还没连上回 `UNAVAILABLE`；
   * 断开（等重连）和被拒时直接回 `UNAVAILABLE`；发出后断线回 `UNKNOWN_OUTCOME`；host 回的错误原样变成
   * `RemoteError`。出参不在这里校验，由调用代理按声明校验。`signal` 取消时马上回 `CANCELED`，发出去的再让 host 停下。
   */
  request(request: OutgoingRequest): Promise<unknown> {
    const { state } = this.info;
    if (state === 'online') {
      return this.requests.send(request);
    }
    if (state === 'connecting') {
      return this.requests.enqueue(request);
    }
    return Promise.reject(
      this.requests.unavailable(`跟 host ${this.info.hostId ?? this.endpoint.address} 没连上`),
    );
  }

  /** 登记一条持久订阅，见 {@link TopicSubscriptions}。 */
  watch<Spec extends TopicSpec>(
    request: TopicRequest<Spec>,
    listener: TopicListener<Spec>,
  ): TopicHandle {
    return this.subscriptions.add(request, listener);
  }

  /** 断开、等着重连时马上重试，不等退避时间到；别的状态什么都不做。退避的档位不清零，再失败照常往后排。 */
  retryNow(): void {
    if (this.isDisposed || this.info.state !== 'offline') {
      return;
    }
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.openTransport();
  }

  /** 断开且不再重连；还没回的请求按断线处理。 */
  dispose(): void {
    this.isDisposed = true;
    this.cancelTimer?.();
    this.closeTransport();
    if (this.info.state !== 'rejected') {
      this.update({ state: 'offline', nextRetryAt: null });
    }
  }

  /** 页面或 host 的插件信息变了，重新核对持久订阅。 */
  pluginsChanged(): void {
    this.subscriptions.servicesChanged();
  }

  private pluginUnavailable(service: string): RemoteError | undefined {
    const plugin = pluginIdOfService(service);
    if (plugin === undefined) {
      return undefined;
    }
    const pageContract = this.pageContractOf(plugin);
    const reason = pluginLinkOf(this.info.plugins, plugin, pageContract);
    if (isPluginLinkUsable(reason)) {
      return undefined;
    }
    const hostContractLevel = this.info.plugins?.find((entry) => entry.id === plugin)?.contract;
    return new RemoteError({
      code: 'UNAVAILABLE',
      message: `插件 ${plugin} 在这台 host 上不可用：${reason}`,
      details: {
        reason,
        plugin,
        ...(hostContractLevel === undefined ? {} : { hostContract: hostContractLevel }),
        ...(pageContract === undefined ? {} : { pageContract }),
      },
    });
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

  private watchPlugins(): void {
    this.pluginWatch = undefined;
    if (this.info.plugins === null) {
      return;
    }
    const applyPlugins = (plugins: readonly PluginInfo[]) => {
      this.update({ plugins });
      this.pluginsChanged();
    };
    // 每次握手给了新基线，重新取整份，不能把旧游标后的增量重复应用到新表。
    this.pluginWatch = this.subscriptions.add(
      {
        service: pluginsContract.name,
        topic: wireName(pluginsContract, 'installed'),
        spec: pluginsContract.topics.installed,
        args: {},
      },
      {
        onOpening: ({ data }) => applyPlugins(data.plugins),
        onEvent: ({ changed, removed }) => {
          const plugins = new Map(this.info.plugins?.map((plugin) => [plugin.id, plugin]));
          for (const plugin of changed) {
            plugins.set(plugin.id, plugin);
          }
          for (const id of removed) {
            plugins.delete(id);
          }
          applyPlugins([...plugins.values()]);
        },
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
    this.update({ state: 'connecting', nextRetryAt: null });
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
    this.heartbeat.heard(frame.t === 'pong');
    switch (frame.t) {
      case 'welcome':
        this.receiveWelcome(frame);
        return;
      case 'hello.rejected':
        this.update({ state: 'rejected', rejection: frame.reason });
        this.closeTransport();
        return;
      case 'res':
        this.requests.settle(frame);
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

  /**
   * 第一次连上时认 host 报的 id。照内部引擎：已经认过 id 的连接连到了另一台 host，这条连接不能用，断开、按退避再试，
   * 不改认新的 id（数据是按 id 存的）。
   */
  private receiveWelcome(frame: Extract<HostFrame, { t: 'welcome' }>): void {
    const knownHostId = this.info.hostId;
    if (knownHostId !== null && knownHostId !== frame.hostId) {
      this.closeTransport();
      return;
    }
    const isHostEpochChanged =
      this.info.hostEpoch !== null && this.info.hostEpoch !== frame.hostEpoch;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.reconnectAttempt = 0;
    this.pluginWatch?.close();
    this.update({
      hostId: frame.hostId,
      state: 'online',
      hostEpoch: frame.hostEpoch,
      hostVersion: frame.hostVersion,
      services: frame.services,
      plugins: frame.plugins ?? null,
      pluginApi: frame.pluginApi ?? null,
      safeMode: frame.safeMode ?? null,
    });
    this.watchPlugins();
    this.heartbeat.start();
    this.requests.flush();
    this.subscriptions.resume(isHostEpochChanged);
  }

  /** 这条传输不要了：关掉它、清掉在路上的请求和订阅，不是被拒、没注销的话排下一次重连。 */
  private closeTransport(): void {
    const transport = this.transport;
    this.transport = undefined;
    this.transportToken = undefined;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.heartbeat.stop();
    transport?.close();
    this.requests.failAll();
    this.subscriptions.suspend();
    const shouldReconnect = !this.isDisposed && this.info.state !== 'rejected';
    if (!shouldReconnect) {
      return;
    }
    const delay = reconnectDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.update({ state: 'offline', nextRetryAt: this.options.platform.now() + delay });
    this.cancelTimer = this.options.platform.afterDelay(delay, () => this.openTransport());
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

  private update(patch: Partial<HostConnectionInfo>): void {
    this.info = { ...this.info, ...patch };
    this.changes.notify();
  }
}
