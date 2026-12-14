import {
  clientFrameSchema,
  clientIdSchema,
  hostContract,
  hostIdSchema,
  PROTOCOL_RANGE,
  wireName,
  type ClientFrame,
  type HostFrame,
  type ProtocolError,
} from '@openatelier/protocol';
import { Context } from 'cordis';
import { createManualScheduler, type ManualScheduler } from '../storage/memory-platform.ts';
import { HostsService } from './hosts-service.ts';
import { PLUGIN_API_LEVELS, type HostEndpoint } from '@openatelier/sdk';
import type { ClientIdentity } from './host-connection.ts';
import type { TransportConnector } from './transport.ts';

type ReqFrame = Extract<ClientFrame, { t: 'req' }>;
type SubFrame = Extract<ClientFrame, { t: 'sub' }>;

/** 测试里的那台 host 的地址和凭据。 */
export const TEST_ENDPOINT: HostEndpoint = {
  address: 'ws://host-a.test/ws',
  credential: 'test-credential',
};

/** 测试里的那台 host 在 `welcome` 里报的 id。标成没有副作用：client-core 的入口带着测试帮手，正式构建里没人用就摇掉。 */
export const TEST_HOST_ID = /* @__PURE__ */ hostIdSchema.parse('host-a');

/** 测试里的客户端身份。 */
export const TEST_IDENTITY: ClientIdentity = {
  clientId: /* @__PURE__ */ clientIdSchema.parse('client-1'),
  kind: 'shell',
  version: '0.0.0-test',
};

/**
 * 假对端那一头的一条传输：记下客户端发来的每一帧，由测试按脚本推帧、开、断。推帧都在客户端拿到传输之后，
 * 跟真的 WebSocket 一样不会在开传输的调用里同步回调。
 */
interface FakeSocket {
  readonly address: string;
  /** 客户端发来的帧，按先后。 */
  readonly received: ClientFrame[];
  /** host 这头用 `sub.closed` 关掉的订阅的 id。 */
  readonly closedByHost: ReadonlySet<string>;
  /** 客户端自己关掉了这条传输。 */
  readonly isClosedByClient: () => boolean;
  open(): void;
  push(frame: HostFrame): void;
  pushText(text: string): void;
  /** host 那头断开。 */
  drop(): void;
}

/** 按帧脚本收发的假 host：每次客户端开传输就多一条 {@link FakeSocket}，下面的帮手都作用在最新的那条上。 */
interface FakeHost {
  readonly connector: TransportConnector;
  readonly sockets: readonly FakeSocket[];
  /** 最新的那条传输。 @throws 客户端还没开过传输时 */
  socket(): FakeSocket;
  /** 开传输、回 `welcome`（报 {@link TEST_HOST_ID}），再给 `host.status` 订阅开场。 */
  accept(welcome?: Partial<Extract<HostFrame, { t: 'welcome' }>>): void;
  /** 还没回的请求；给了 `method` 只看这个方法的。 */
  requests(method?: string): ReqFrame[];
  /** 回最早一个还没回的 `method` 请求：给出参，或者给错误。 @throws 没有这样的请求时 */
  reply(
    method: string,
    result: { readonly output: unknown } | { readonly error: ProtocolError },
  ): ReqFrame;
  /** 还开着的订阅（订了、没退、没被关）；给了 `topic` 只看这个话题的。 */
  subscriptions(topic?: string): SubFrame[];
  /** 给最新一条 `topic` 订阅开场。 @throws 没有这样的订阅时 */
  open(
    topic: string,
    opening: {
      readonly data: unknown;
      readonly epoch: string;
      readonly seq: number;
      readonly mode?: 'snapshot' | 'changes';
      readonly reason?: 'no-cursor' | 'epoch-changed' | 'cursor-expired';
    },
  ): SubFrame;
  /** 给最新一条 `topic` 订阅推一条增量。 @throws 没有这样的订阅时 */
  event(
    topic: string,
    event: {
      readonly data: unknown;
      readonly epoch: string;
      readonly prevSeq: number;
      readonly seq: number;
    },
  ): SubFrame;
}

function createFakeSocket(
  address: string,
  events: Parameters<TransportConnector>[1],
): FakeSocket & { close(): void; send(text: string): void } {
  const received: ClientFrame[] = [];
  const closedByHost = new Set<string>();
  let isClosed = false;
  let isClosedByClient = false;
  const close = () => {
    if (!isClosed) {
      isClosed = true;
      events.onClose();
    }
  };
  return {
    address,
    received,
    closedByHost,
    isClosedByClient: () => isClosedByClient,
    open: () => events.onOpen(),
    push: (frame) => {
      if (frame.t === 'sub.closed') {
        closedByHost.add(frame.id);
      }
      events.onMessage(JSON.stringify(frame));
    },
    pushText: (text) => events.onMessage(text),
    drop: close,
    send: (text) => received.push(clientFrameSchema.parse(JSON.parse(text))),
    close: () => {
      isClosedByClient = true;
      close();
    },
  };
}

function activeSubscriptions(socket: FakeSocket): SubFrame[] {
  const ended = new Set(socket.closedByHost);
  socket.received.forEach((frame) => {
    if (frame.t === 'unsub') {
      ended.add(frame.id);
    }
  });
  return socket.received.filter(
    (frame): frame is SubFrame => frame.t === 'sub' && !ended.has(frame.id),
  );
}

type ScriptedRequests = Pick<FakeHost, 'requests' | 'reply'>;
type ScriptedSubscriptions = Pick<FakeHost, 'subscriptions' | 'open' | 'event'>;

/** 假 host 那头收请求、回请求。 */
function scriptRequests(socket: () => FakeSocket): ScriptedRequests {
  const answered = new Set<string>();
  const requests = (method?: string) =>
    socket().received.filter(
      (frame): frame is ReqFrame =>
        frame.t === 'req' &&
        !answered.has(frame.id) &&
        (method === undefined || frame.method === method),
    );
  return {
    requests,
    reply: (method, result) => {
      const request = requests(method)[0];
      if (request === undefined) {
        throw new Error(`没有还没回的 ${method} 请求`);
      }
      answered.add(request.id);
      const outcome =
        'output' in result
          ? { ok: true as const, output: result.output }
          : { ok: false as const, error: result.error };
      socket().push({ t: 'res', id: request.id, result: outcome });
      return request;
    },
  };
}

/** 假 host 那头给订阅开场、推增量。 */
function scriptSubscriptions(socket: () => FakeSocket): ScriptedSubscriptions {
  const latestSubscription = (topic: string) => {
    const subscription = activeSubscriptions(socket()).findLast((frame) => frame.topic === topic);
    if (subscription === undefined) {
      throw new Error(`没有开着的 ${topic} 订阅`);
    }
    return subscription;
  };
  return {
    subscriptions: (topic) =>
      activeSubscriptions(socket()).filter((frame) => topic === undefined || frame.topic === topic),
    open: (topic, opening) => {
      const subscription = latestSubscription(topic);
      socket().push({
        t: 'sub.open',
        id: subscription.id,
        mode: opening.mode ?? 'snapshot',
        epoch: opening.epoch,
        seq: opening.seq,
        data: opening.data,
        ...(opening.reason === undefined ? {} : { reason: opening.reason }),
      });
      return subscription;
    },
    event: (topic, event) => {
      const subscription = latestSubscription(topic);
      socket().push({ t: 'sub.event', id: subscription.id, ...event });
      return subscription;
    },
  };
}

/** 建一个按帧脚本收发的假 host。 */
function createFakeHost(): FakeHost {
  const sockets: FakeSocket[] = [];
  const socket = () => {
    const latest = sockets.at(-1);
    if (latest === undefined) {
      throw new Error('客户端还没开过传输');
    }
    return latest;
  };
  const subscriptions = scriptSubscriptions(socket);
  return {
    ...scriptRequests(socket),
    ...subscriptions,
    connector: (address, events) => {
      const created = createFakeSocket(address, events);
      sockets.push(created);
      return created;
    },
    sockets,
    socket,
    accept: (welcome = {}) => {
      const services = welcome.services ?? {};
      const hostEpoch = welcome.hostEpoch ?? 'boot-1';
      socket().open();
      socket().push({
        t: 'welcome',
        protocol: PROTOCOL_RANGE.max,
        features: [],
        hostId: TEST_HOST_ID,
        hostEpoch,
        hostVersion: '0.0.0-test',
        dataDirectory: '/tmp/openatelier-test-home',
        hostName: 'Test Mac',
        role: 'shell',
        services,
        plugins: [],
        pluginApi: PLUGIN_API_LEVELS,
        safeMode: false,
        ...welcome,
      });
      subscriptions.open(wireName(hostContract, 'status'), {
        data: { services },
        epoch: hostEpoch,
        seq: 0,
      });
    },
  };
}

/** 等几轮微任务：够请求的回复、`then` 里的几层后续都跑完。 */
const SETTLE_ROUNDS = 20;

/** 让排着的 Promise 回调都跑完（请求的回复、`then` 里的后续）。 */
export async function settle(): Promise<void> {
  for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
    await Promise.resolve();
  }
}

/** 一套连着假 host 的 `ctx.hosts`，用假时钟。 */
export interface TestHosts {
  readonly root: Context;
  readonly hosts: HostsService;
  readonly peer: FakeHost;
  readonly scheduler: ManualScheduler;
  /** 撤掉登记的那台 host。 */
  readonly removeEndpoint: () => Promise<void>;
}

/**
 * 建一套连着假 host 的 `ctx.hosts`，并登记 `endpoint`（默认 {@link TEST_ENDPOINT}）；还没握手，测试自己 `peer.accept()`。
 * 给了 `root` 就装在它上面（工作台的测试要让 `ctx.hosts` 在工作台之前就位），不给就建一个新的。
 */
export function createTestHosts(
  options: {
    readonly endpoint?: HostEndpoint;
    readonly root?: Context;
    readonly localWindowId?: string;
  } = {},
): TestHosts {
  const scheduler = createManualScheduler();
  const peer = createFakeHost();
  const root = options.root ?? new Context();
  const hosts = new HostsService(root, {
    platform: {
      connect: peer.connector,
      afterDelay: (delayMs, callback) => scheduler.afterDelay(delayMs, callback),
      now: () => scheduler.now(),
    },
    identity: TEST_IDENTITY,
    ...(options.localWindowId === undefined ? {} : { localWindowId: options.localWindowId }),
  });
  const removeEndpoint = hosts.add(options.endpoint ?? TEST_ENDPOINT);
  return { root, hosts, peer, scheduler, removeEndpoint };
}
