import {
  RemoteError,
  type ClientFrame,
  type Cursor,
  type HostFrame,
  type ProtocolError,
  type TopicEvent,
  type TopicSnapshot,
  type TopicSpec,
} from '@openatelier/protocol';
import { z } from 'zod';

/** 开场：整份（`snapshot`）或只补游标之后缺的那段（`changes`），以及开场之后手里的游标。 */
export interface TopicOpeningEvent<Snapshot> {
  readonly mode: 'snapshot' | 'changes';
  /** 是整份时写明为什么：没带游标、来源换了 `epoch`、游标太旧。 */
  readonly reason: 'no-cursor' | 'epoch-changed' | 'cursor-expired' | undefined;
  readonly data: Snapshot;
  readonly cursor: Cursor;
}

/**
 * 订阅方：每次（重新）订上都先收到一次开场，之后是一条条增量。断线重连、`sub.reset`、序号接不上时连接自己带游标重订，
 * 订阅方只会再看到一次开场。
 */
export interface TopicListener<Spec extends TopicSpec> {
  onOpening(opening: TopicOpeningEvent<TopicSnapshot<Spec>>): void;
  onEvent(event: TopicEvent<Spec>, cursor: Cursor): void;
  /**
   * host 关掉了这条订阅（带错误时是它拒了，比如对话不存在）。服务不可用（`UNAVAILABLE`）不算：
   * 服务恢复后连接自己重订。其余的在下一次重连后再订一次。
   */
  onClosed?(error: RemoteError | undefined): void;
}

/** 一条持久订阅的句柄。 */
export interface TopicHandle {
  /** 现在手里的游标；还没开过场时为 `undefined`。 */
  cursor(): Cursor | undefined;
  /** 退订；之后不再收到任何回调。可以调多次。 */
  close(): void;
}

/** 订一个话题要的东西：服务名、线上名、声明、校验过的参数，以及可选的起始游标。 */
export interface TopicRequest<Spec extends TopicSpec> {
  readonly service: string;
  readonly topic: string;
  readonly spec: Spec;
  readonly args: unknown;
  readonly cursor?: Cursor | undefined;
}

/** 订阅登记表用连接的哪几样：发帧、生成帧 id、问服务可不可用。 */
export interface SubscriptionWire {
  /** 连接在线时发出去并返回 `true`，不在线返回 `false`。 */
  send(frame: ClientFrame): boolean;
  nextId(): string;
  isServiceAvailable(service: string): boolean;
}

type SubFrame = Extract<HostFrame, { t: 'sub.open' | 'sub.event' | 'sub.reset' | 'sub.closed' }>;
type OpenFrame = Extract<HostFrame, { t: 'sub.open' }>;
type EventFrame = Extract<HostFrame, { t: 'sub.event' }>;

/** 一条登记：类型在建的时候就收进闭包，登记表本身不带泛型。 */
interface Registration {
  readonly request: TopicRequest<TopicSpec>;
  cursor: Cursor | undefined;
  frameId: string | undefined;
  /** host 关掉了：等服务恢复（`waiting-service`）或者等下一次重连（`closed`）。 */
  halt: 'waiting-service' | 'closed' | undefined;
  isRemoved: boolean;
  /** 校验开场数据并交给订阅方；数据不合 schema 时返回问题，不交。 */
  deliverOpening(frame: OpenFrame, cursor: Cursor): string | undefined;
  deliverEvent(frame: EventFrame, cursor: Cursor): string | undefined;
  deliverClosed(error: RemoteError | undefined): void;
}

function createRegistration<Spec extends TopicSpec>(
  request: TopicRequest<Spec>,
  listener: TopicListener<Spec>,
): Registration {
  return {
    request,
    cursor: request.cursor,
    frameId: undefined,
    halt: undefined,
    isRemoved: false,
    deliverOpening(frame, cursor) {
      // 显式给出类型参数：直接传 request.spec.snapshot 时 TypeScript 按约束推成 unknown
      const parsed = z.safeParse<Spec['snapshot']>(request.spec.snapshot, frame.data);
      if (!parsed.success) {
        return parsed.error.message;
      }
      listener.onOpening({ mode: frame.mode, reason: frame.reason, data: parsed.data, cursor });
      return undefined;
    },
    deliverEvent(frame, cursor) {
      const parsed = z.safeParse<Spec['event']>(request.spec.event, frame.data);
      if (!parsed.success) {
        return parsed.error.message;
      }
      listener.onEvent(parsed.data, cursor);
      return undefined;
    },
    deliverClosed: (error) => listener.onClosed?.(error),
  };
}

function invalidData(topic: string, problem: string): RemoteError {
  return new RemoteError({ code: 'INTERNAL', message: `${topic} 推来的数据不合声明：${problem}` });
}

/**
 * 一条连接上的持久订阅。订阅登记在这里、记着最后的游标：连上（含重连）时带游标订，断线时挂起，
 * `sub.reset` 和序号接不上时带游标重订，服务不可用时等它恢复。订阅方只看到开场和增量。
 * 行为照内部引擎客户端的同步登记表。
 */
export class TopicSubscriptions {
  private readonly registrations = new Set<Registration>();
  private readonly byFrameId = new Map<string, Registration>();
  private readonly wire: SubscriptionWire;

  constructor(wire: SubscriptionWire) {
    this.wire = wire;
  }

  /** 登记一条订阅；连接在线、服务可用就马上订。 */
  add<Spec extends TopicSpec>(
    request: TopicRequest<Spec>,
    listener: TopicListener<Spec>,
  ): TopicHandle {
    const registration = createRegistration(request, listener);
    this.registrations.add(registration);
    this.open(registration);
    return {
      cursor: () => registration.cursor,
      close: () => this.remove(registration),
    };
  }

  /**
   * 连上了（含重连）：每条都重订。host 重启过（`hostEpoch` 变了）时，序号由 host 编的话题扔掉游标、
   * 要整份：它们的序号跟着上一次启动走了，带过去也接不上。被拒过的这时也再订一次。
   */
  resume(isHostEpochChanged: boolean): void {
    for (const registration of this.registrations) {
      if (isHostEpochChanged && registration.request.spec.sequence === 'host') {
        registration.cursor = undefined;
      }
      registration.halt = undefined;
      this.open(registration);
    }
  }

  /** 断线了：线上的订阅都没了，等重连。游标留着。 */
  suspend(): void {
    this.byFrameId.clear();
    for (const registration of this.registrations) {
      registration.frameId = undefined;
    }
  }

  /** 服务的可用状态变了：等服务恢复的那些现在能订就订。 */
  servicesChanged(): void {
    for (const registration of this.registrations) {
      const isWaiting = registration.halt === 'waiting-service';
      if (isWaiting && this.wire.isServiceAvailable(registration.request.service)) {
        registration.halt = undefined;
        this.open(registration);
      }
    }
  }

  /** 收到一帧订阅的推送。帧 id 对不上的是退订或重订之前就在路上的旧推送，不用管。 */
  receive(frame: SubFrame): void {
    const registration = this.byFrameId.get(frame.id);
    if (registration === undefined) {
      return;
    }
    switch (frame.t) {
      case 'sub.open':
        this.receiveOpening(registration, frame);
        return;
      case 'sub.event':
        this.receiveEvent(registration, frame);
        return;
      case 'sub.reset':
        this.reopen(registration);
        return;
      case 'sub.closed':
        this.byFrameId.delete(frame.id);
        registration.frameId = undefined;
        this.receiveClosed(registration, frame.error);
    }
  }

  private open(registration: Registration): void {
    const isBlocked =
      registration.isRemoved ||
      registration.halt !== undefined ||
      registration.frameId !== undefined;
    if (isBlocked) {
      return;
    }
    if (!this.wire.isServiceAvailable(registration.request.service)) {
      registration.halt = 'waiting-service';
      return;
    }
    const id = this.wire.nextId();
    const { topic, args } = registration.request;
    const cursor = registration.cursor;
    const frame: ClientFrame =
      cursor === undefined ? { t: 'sub', id, topic, args } : { t: 'sub', id, topic, args, cursor };
    if (this.wire.send(frame)) {
      registration.frameId = id;
      this.byFrameId.set(id, registration);
    }
  }

  /** 带着自己的游标重订：先退掉线上这一条，旧 id 后面还在路上的推送就都认不出来了。 */
  private reopen(registration: Registration): void {
    this.detach(registration);
    this.open(registration);
  }

  private detach(registration: Registration): void {
    const frameId = registration.frameId;
    if (frameId === undefined) {
      return;
    }
    this.byFrameId.delete(frameId);
    registration.frameId = undefined;
    this.wire.send({ t: 'unsub', id: frameId });
  }

  private remove(registration: Registration): void {
    if (registration.isRemoved) {
      return;
    }
    registration.isRemoved = true;
    this.registrations.delete(registration);
    this.detach(registration);
  }

  private receiveOpening(registration: Registration, frame: OpenFrame): void {
    const cursor = { epoch: frame.epoch, seq: frame.seq };
    registration.cursor = cursor;
    const problem = registration.deliverOpening(frame, cursor);
    if (problem !== undefined) {
      this.reject(registration, invalidData(registration.request.topic, problem));
    }
  }

  /**
   * 照内部引擎的客户端：同一个 `epoch` 里 `seq` 不比手里新的是重复，丢掉；换了 `epoch`、或者 `prevSeq` 比手里的
   * `seq` 还大（中间缺了），带游标重订；其余（`prevSeq` 不大于手里的）照收。
   */
  private receiveEvent(registration: Registration, frame: EventFrame): void {
    const cursor = registration.cursor;
    const isSameEpoch = cursor !== undefined && frame.epoch === cursor.epoch;
    if (isSameEpoch && frame.seq <= cursor.seq) {
      return;
    }
    if (!isSameEpoch || frame.prevSeq > cursor.seq) {
      this.reopen(registration);
      return;
    }
    const next = { epoch: frame.epoch, seq: frame.seq };
    registration.cursor = next;
    const problem = registration.deliverEvent(frame, next);
    if (problem !== undefined) {
      this.reject(registration, invalidData(registration.request.topic, problem));
    }
  }

  private receiveClosed(registration: Registration, error: ProtocolError | undefined): void {
    if (error?.code === 'UNAVAILABLE') {
      registration.halt = 'waiting-service';
      // 服务可能在关掉这条订阅之后、这一帧到达之前就恢复了：那样不会再有状态变化来叫醒它
      this.servicesChanged();
      return;
    }
    registration.halt = 'closed';
    registration.deliverClosed(error === undefined ? undefined : new RemoteError(error));
  }

  /** host 推来的数据不合声明：这条订阅没法再信，退订并告诉订阅方，下一次重连时再试。 */
  private reject(registration: Registration, error: RemoteError): void {
    this.detach(registration);
    registration.halt = 'closed';
    registration.deliverClosed(error);
  }
}
