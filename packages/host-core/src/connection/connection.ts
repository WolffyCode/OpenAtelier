import {
  clientFrameSchema,
  isServiceOnline,
  negotiateProtocol,
  PROTOCOL_FEATURE_NAMES,
  PROTOCOL_RANGE,
  type ClientFrame,
  type ClientId,
  type HostFrame,
  type HostId,
  type PluginApiRange,
  type RegistryEntry,
  type ServiceStatus,
  type UiGroup,
} from '@openatelier/protocol';
import { createCancellation, type Cancellation } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import type { RawData, WebSocket } from 'ws';
import type { WindowCredentials } from '../identity.ts';
import { callMethod } from '../remote/call-method.ts';
import { describeError, invalidInput, unavailable } from '../remote/errors.ts';
import type { ServedVersionLookup } from '../plugins/plugin-files-route.ts';
import type { RemoteHub } from '../remote/remote-hub.ts';
import { HostSubscription } from '../remote/subscription.ts';
import type { HostTimers } from '../timers.ts';
import type { SocketLease } from './socket-lease.ts';

/** 这台 host 是谁：`welcome` 里给客户端的。 */
interface HostIdentity {
  readonly hostId: HostId;
  readonly hostEpoch: string;
  readonly hostVersion: string;
  /** 数据目录（需求 0288）：设置的「主机 › 概览」照它显示；在访达里显示哪个由 Mac 主进程定，不按它。 */
  readonly dataDirectory: string;
  /** 这台电脑叫什么（需求 0300）：设置写「MacBook Pro 本机」；只给界面显示，不写日志。 */
  readonly hostName: string;
}

/** 这台 host 上的插件：`welcome` 里给客户端的那一段（需求 0107）。 */
interface HostPluginReport {
  /** 注册表：这台 host 上登记着的插件，`welcome.plugins` 是它的开场整份。 */
  readonly registry: () => RegistryEntry[];
  /** 这个窗口这次的界面系统插件版本组（需求 0265）：`clientId` 跟上次一样是重连。 */
  readonly uiGroup: (windowId: string, clientId: string) => Promise<UiGroup>;
  /** `/plugins/` 路由按它找登记着的版本目录和能回的文件。 */
  readonly files: ServedVersionLookup;
  /** 两侧的插件接口级别：主机内核、客户端内核。 */
  readonly api: { readonly host: PluginApiRange; readonly page: PluginApiRange };
  readonly isSafeMode: boolean;
}

/** 一条连接要用到的 host 部件。 */
export interface ConnectionContext {
  readonly hub: RemoteHub;
  readonly identity: HostIdentity;
  readonly plugins: HostPluginReport;
  readonly credentials: WindowCredentials;
  readonly timers: HostTimers;
  readonly logger: Logger;
  /** 心跳租约，由服务按固定节奏查到期。 */
  readonly lease: SocketLease<Connection>;
}

// 照内部引擎（websocket-server.ts 的 HELLO_TIMEOUT_MS）
const HELLO_TIMEOUT_MS = 15_000;
// 照内部引擎 websocket/physical-socket.ts 的 MAX_PHYSICAL_SOCKET_BUFFERED_BYTES（64 MiB）：客户端不读了，
// 积压就在这里封顶，断开后客户端重连、带游标重订
const MAX_BUFFERED_BYTES = 67_108_864;

// 断开码照内部引擎（websocket-server.ts）
const CLOSE_HELLO_TIMEOUT = 4001;
const CLOSE_INVALID_HELLO = 4002;
const CLOSE_INCOMPATIBLE_PROTOCOL = 4003;
const CLOSE_AUTH_FAILED = 4401;
const CLOSE_HOST_STOPPING = 1001;
// WebSocket 的「服务端出错」
const CLOSE_INTERNAL_ERROR = 1011;

type HelloFrame = Extract<ClientFrame, { t: 'hello' }>;
type RequestFrame = Extract<ClientFrame, { t: 'req' }>;
type SubscribeFrame = Extract<ClientFrame, { t: 'sub' }>;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON 跟不合 schema 一样处理，交给调用方
    return undefined;
  }
}

function textOf(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString('utf8');
  }
  return data.toString('utf8');
}

// 坏帧里能认出来的 `t` 和 `id`：认得出是哪个请求、哪条订阅，就能回一个错误而不是让对方一直等
function requestOf(value: unknown): { kind: unknown; id: unknown } {
  if (typeof value !== 'object' || value === null) {
    return { kind: undefined, id: undefined };
  }
  return { kind: Reflect.get(value, 't'), id: Reflect.get(value, 'id') };
}

// 看起来是 hello 时取出它的 protocol 原样，不管其余字段合不合这一版的格式；不是 hello 回 undefined
function helloProtocolOf(value: unknown): { readonly protocol: unknown } | undefined {
  if (requestOf(value).kind !== 'hello' || typeof value !== 'object' || value === null) {
    return undefined;
  }
  return { protocol: Reflect.get(value, 'protocol') };
}

/**
 * 一条客户端连接：握手、心跳租约、把请求交给 host 的服务表（`RemoteHub`）、管这条连接上的订阅、发帧时守积压上限。
 * 握手照内部引擎的 `handleHello`：先按协议范围选协议号，再查凭据；`hello` 之前收到别的帧就断开。
 */
export class Connection {
  private readonly socket: WebSocket;
  private readonly context: ConnectionContext;
  private readonly subscriptions = new Map<string, HostSubscription>();
  // 还没回复的请求：收到 cancel 帧、断线时取消它们
  private readonly requests = new Map<string, Cancellation>();
  private readonly cancelHelloTimer: () => void;
  private phase: 'hello' | 'welcoming' | 'open' | 'closed' = 'hello';
  private clientId: ClientId | undefined;
  private windowId: string | undefined;
  // 发 welcome 之前要先算这个窗口的版本组（可能先换下上次没报第一帧的画布，要等插件仓写完）：这期间先到的帧排着，开了再照顺序处理
  private readonly earlyFrames: string[] = [];

  constructor(socket: WebSocket, context: ConnectionContext) {
    this.socket = socket;
    this.context = context;
    this.cancelHelloTimer = context.timers.schedule(() => {
      context.logger.warn('%d 毫秒内没收到 hello，断开', HELLO_TIMEOUT_MS);
      this.phase = 'closed';
      socket.close(CLOSE_HELLO_TIMEOUT, 'hello timeout');
    }, HELLO_TIMEOUT_MS);
    socket.on('message', (data) => this.receive(textOf(data)));
    socket.on('close', () => this.dispose());
    // 协议层的错（帧太大、不是合法的 UTF-8）ws 会接着关掉连接；没人听的 error 事件会让整个进程崩掉
    socket.on('error', (error) => {
      context.logger.warn('%s 的连接出错：%s', this.clientId, describeError(error));
    });
  }

  /** 这条连接上属于 `serviceName` 的订阅都带着 `UNAVAILABLE` 关掉。 */
  closeSubscriptionsOf(serviceName: string, status: ServiceStatus | undefined): void {
    for (const subscription of this.subscriptions.values()) {
      if (subscription.serviceName === serviceName) {
        subscription.close(unavailable(serviceName, status));
      }
    }
  }

  /** host 停止：撤掉全部订阅，以 1001 关掉连接；返回连接真正关上的时候。 */
  shutdown(): Promise<void> {
    this.dispose();
    if (this.socket.readyState === this.socket.CLOSED) {
      return Promise.resolve();
    }
    const closed = new Promise<void>((resolve) => {
      this.socket.once('close', () => resolve());
    });
    this.socket.close(CLOSE_HOST_STOPPING, 'host stopping');
    return closed;
  }

  /**
   * 不等关闭握手，直接掐断（心跳租约到期、积压超限、host 停止时客户端不回关闭帧）。照内部引擎的
   * `closePhysicalSocket`：关闭帧排在积压的数据后面，挡不住一个不读的客户端。
   */
  terminate(why: string): void {
    this.context.logger.warn('%s：%s，直接断开', this.clientId, why);
    this.context.lease.release(this);
    this.socket.terminate();
  }

  private receive(text: string): void {
    if (this.phase === 'closed') {
      return;
    }
    this.context.lease.renew(this);
    if (this.phase === 'welcoming') {
      this.earlyFrames.push(text);
      return;
    }
    const json = parseJson(text);
    const frame = clientFrameSchema.safeParse(json);
    if (this.phase === 'hello') {
      this.receiveHello(json, frame.success ? frame.data : undefined);
      return;
    }
    if (!frame.success) {
      this.rejectBrokenFrame(json, frame.error.message);
      return;
    }
    this.dispatch(frame.data);
  }

  private receiveHello(json: unknown, frame: ClientFrame | undefined): void {
    this.cancelHelloTimer();
    // 先看协议再看格式：别的协议的 hello 长得可能不一样（协议 1 发的是数字），也要让它收到 protocol-mismatch、提示更新
    const claimed = helloProtocolOf(json);
    const negotiated =
      claimed === undefined ? undefined : negotiateProtocol(claimed.protocol, PROTOCOL_RANGE);
    if (negotiated !== undefined && 'rejected' in negotiated) {
      this.context.logger.warn(
        '客户端的协议 %j 跟 host 的范围 %j 不交',
        claimed?.protocol,
        PROTOCOL_RANGE,
      );
      this.rejectHello('protocol-mismatch', CLOSE_INCOMPATIBLE_PROTOCOL);
      return;
    }
    if (frame?.t !== 'hello' || negotiated === undefined) {
      this.context.logger.warn('hello 之前收到了别的帧或坏帧，断开');
      this.socket.close(CLOSE_INVALID_HELLO, 'invalid hello');
      this.phase = 'closed';
      return;
    }
    this.acceptHello(frame, negotiated.protocol);
  }

  private acceptHello(hello: HelloFrame, protocol: number): void {
    const { credentials, logger } = this.context;
    if (!credentials.verify(hello.credential)) {
      logger.warn('%s 的凭据不对', hello.clientId);
      this.rejectHello('bad-credential', CLOSE_AUTH_FAILED);
      return;
    }
    this.phase = 'welcoming';
    this.clientId = hello.clientId;
    this.windowId = hello.windowId;
    logger.info('%s（%s %s）连上了', hello.clientId, hello.client.kind, hello.client.version);
    this.welcome(protocol).catch((error: unknown) => {
      logger.error('%s 的 welcome 没发出去：%s', hello.clientId, describeError(error));
      this.phase = 'closed';
      this.socket.close(CLOSE_INTERNAL_ERROR, 'welcome failed');
    });
  }

  private async welcome(protocol: number): Promise<void> {
    const { identity, hub, plugins } = this.context;
    const uiGroup = await this.uiGroupOrNothing();
    if (this.phase !== 'welcoming') {
      return;
    }
    this.send({
      t: 'welcome',
      protocol,
      features: [...PROTOCOL_FEATURE_NAMES],
      ...identity,
      role: 'window',
      services: hub.statuses(),
      plugins: plugins.registry(),
      pluginApi: plugins.api,
      safeMode: plugins.isSafeMode,
      ...(uiGroup === undefined ? {} : { uiGroup }),
    });
    this.phase = 'open';
    for (const text of this.earlyFrames.splice(0)) {
      this.receive(text);
    }
  }

  // 算不出版本组（读插件仓出错）不赔上整条连接：记一笔，这次 welcome 不带版本组，页面照常连上、照旧由壳子画
  private async uiGroupOrNothing(): Promise<UiGroup | undefined> {
    const { windowId, clientId } = this;
    if (windowId === undefined || clientId === undefined) {
      return undefined;
    }
    try {
      return await this.context.plugins.uiGroup(windowId, clientId);
    } catch (error) {
      this.context.logger.error('%s 的界面插件版本组没算出来：%s', clientId, describeError(error));
      return undefined;
    }
  }

  private rejectHello(reason: 'bad-credential' | 'protocol-mismatch', code: number): void {
    const host = { protocol: PROTOCOL_RANGE, version: this.context.identity.hostVersion };
    this.send({ t: 'hello.rejected', reason, host });
    this.phase = 'closed';
    this.socket.close(code, reason);
  }

  private dispatch(frame: ClientFrame): void {
    switch (frame.t) {
      case 'req':
        this.handleRequest(frame).catch((error: unknown) => this.logFailure(frame.method, error));
        return;
      case 'cancel':
        this.requests.get(frame.id)?.cancel();
        return;
      case 'sub':
        this.subscribe(frame);
        return;
      case 'unsub':
        this.unsubscribe(frame.id);
        return;
      case 'ping':
        // 照内部引擎：发过 ping 的客户端才有心跳租约
        this.context.lease.claim(this);
        this.send({ t: 'pong', at: frame.at });
        return;
      case 'hello':
        this.context.logger.warn('%s 握手之后又发了 hello，忽略', this.clientId);
        return;
    }
  }

  // 照内部引擎：认得出是哪个请求、哪条订阅的坏帧回一个错误，别的记日志后忽略，不断开
  private rejectBrokenFrame(json: unknown, problem: string): void {
    const { kind, id } = requestOf(json);
    this.context.logger.warn('%s 发来的帧不合 schema：%s', this.clientId, problem);
    if (typeof id !== 'string') {
      return;
    }
    const error = { code: 'INVALID_INPUT', message: `帧不合 schema：${problem}` } as const;
    if (kind === 'req') {
      this.send({ t: 'res', id, result: { ok: false, error } });
    }
    if (kind === 'sub') {
      this.send({ t: 'sub.closed', id, error });
    }
  }

  private async handleRequest(frame: RequestFrame): Promise<void> {
    const cancellation = createCancellation();
    this.requests.set(frame.id, cancellation);
    const call = {
      clientId: this.requireClientId(),
      signal: cancellation.signal,
      ...(this.windowId === undefined ? {} : { windowId: this.windowId }),
    };
    const request = { method: frame.method, input: frame.input, call, logger: this.context.logger };
    try {
      const result = await callMethod(this.context.hub, request);
      this.send({ t: 'res', id: frame.id, result });
    } finally {
      // 同一个 id 后来又发了一个请求时，表里已经是新的那个，不能删
      if (this.requests.get(frame.id) === cancellation) {
        this.requests.delete(frame.id);
      }
    }
  }

  private subscribe(frame: SubscribeFrame): void {
    // 同一个 id 再订：照内部引擎旧客户端那一路，先撤掉旧的
    this.unsubscribe(frame.id);
    const { hub, identity, logger } = this.context;
    const notFound = { code: 'NOT_FOUND', message: `没有话题 ${frame.topic}` } as const;
    // 插件服务的门面槽常驻服务表：提供方没在跑时先回不可用，页面挂起、等它回来再订
    const service = hub.serviceOfMember(frame.topic);
    if (service === undefined) {
      this.send({ t: 'sub.closed', id: frame.id, error: notFound });
      return;
    }
    if (!isServiceOnline(service.status)) {
      const error = unavailable(service.name, service.status);
      this.send({ t: 'sub.closed', id: frame.id, error });
      return;
    }
    const topic = hub.findTopic(frame.topic);
    if (topic === undefined) {
      this.send({ t: 'sub.closed', id: frame.id, error: notFound });
      return;
    }
    const args = topic.spec.args.safeParse(frame.args);
    if (!args.success) {
      this.send({ t: 'sub.closed', id: frame.id, error: invalidInput(args.error) });
      return;
    }
    const subscription: HostSubscription = new HostSubscription({
      id: frame.id,
      topic,
      hostEpoch: identity.hostEpoch,
      logger,
      channel: {
        send: (hostFrame) => this.send(hostFrame),
        ended: () => this.forget(frame.id, subscription),
      },
    });
    this.subscriptions.set(frame.id, subscription);
    subscription.start(args.data, frame.cursor).catch((error: unknown) => {
      this.logFailure(frame.topic, error);
    });
  }

  private unsubscribe(id: string): void {
    const subscription = this.subscriptions.get(id);
    if (subscription === undefined) {
      return;
    }
    subscription.end();
  }

  private forget(id: string, subscription: HostSubscription): void {
    if (this.subscriptions.get(id) === subscription) {
      this.subscriptions.delete(id);
    }
  }

  // 实现的错误都已经变成结果和帧，走到这里是 host 自己的毛病
  private logFailure(what: string, error: unknown): void {
    this.context.logger.error('处理 %s 时 host 出错：%s', what, describeError(error));
  }

  // 照内部引擎的 ensureOutboundCapacity：连接已经在关就不发；发了会让还没写出去的超过 64 MiB，就断开这条连接
  private send(frame: HostFrame): void {
    if (this.socket.readyState !== this.socket.OPEN) {
      return;
    }
    const text = JSON.stringify(frame);
    const isOverLimit = this.socket.bufferedAmount + Buffer.byteLength(text) > MAX_BUFFERED_BYTES;
    if (isOverLimit) {
      this.terminate(`没发出去的数据超过 ${MAX_BUFFERED_BYTES} 字节`);
      return;
    }
    this.socket.send(text);
  }

  private requireClientId(): ClientId {
    if (this.clientId === undefined) {
      throw new Error('握手之前不会处理请求');
    }
    return this.clientId;
  }

  // 断线、host 停止时调；调几次都一样
  private dispose(): void {
    this.phase = 'closed';
    this.cancelHelloTimer();
    this.context.lease.release(this);
    for (const subscription of this.subscriptions.values()) {
      subscription.end();
    }
    for (const cancellation of this.requests.values()) {
      cancellation.cancel();
    }
    this.requests.clear();
  }
}
