import type {
  ClientId,
  Cursor,
  RpcSpec,
  ServiceContract,
  ServiceStatus,
  TopicSpec,
} from '@openatelier/protocol';
import type { z } from 'zod';
import type { BivariantFunction } from './bivariant.ts';
import type { CancelSignal } from './model.ts';

/** 一次方法调用的上下文：谁在调，以及这次调用被取消了没有。 */
export interface CallContext {
  /** 调用方连接自报的 id，记日志用。 */
  readonly clientId: ClientId;
  /**
   * 调用方发 `cancel` 帧、或者连接断了时取消。读的实现照着停下：取消之后抛什么都行，host 回 `CANCELED`；
   * 已经交出去停不下的写照常做完，返回结果照常送回。
   */
  readonly signal: CancelSignal;
}

/**
 * 一个方法的实现：拿到按入参 schema 校验过的入参，返回出参（host 再按出参的 schema 校验一遍）。
 * 业务错误抛 `RemoteError`，host 原样转给调用方；抛别的异常时调用方收到 `INTERNAL`。
 */
export type MethodImplementation<Spec extends RpcSpec> = BivariantFunction<
  [input: z.output<Spec['input']>, call: CallContext],
  Promise<z.input<Spec['output']>>
>;

/** 序号来源是 `source` 的话题，每条数据在来源里的位置。 */
export interface SourcePosition {
  readonly epoch: string;
  readonly seq: number;
}

/**
 * 话题的开场。`mode` 为 `snapshot` 时 `data` 是整份，`reason` 写明为什么不是只补缺的（客户端没带游标时可以不写）；
 * 为 `changes` 时只含游标之后缺的那段。序号来源是 `source` 的话题必须给 `position`（开场数据里最新的那一条的位置），
 * 是 `host` 的不给。`data` 在实现返回之后才序列化，交出去以后不能再改它（交一份拷贝，不交自己还在改的对象）。
 */
export interface TopicOpening<Spec extends TopicSpec> {
  readonly mode: 'snapshot' | 'changes';
  readonly reason?: 'no-cursor' | 'epoch-changed' | 'cursor-expired';
  readonly data: z.input<Spec['snapshot']>;
  readonly position?: SourcePosition;
}

/**
 * 话题实现往订阅方推增量的出口。
 * - `push`：推一条增量。序号来源是 `source` 的话题要给它在来源里的位置；开场之前推的先攒着，开场之后 host 丢掉
 *   `seq` 不比开场新的，所以实现可以先订阅来源、再取开场数据，不用自己去重。
 * - `refresh`：原地刷新。来源里已有的一条数据后来补上了内容、来源却没给它新的位置时用（比如一轮跑完，给它
 *   最后一条回复补上这一轮的统计）：推一条不占新位置的增量，订阅方照收、游标不动。同一条刷新订阅方可能收到不止
 *   一次（带游标重订时开场里会再补），所以它的内容必须能重复应用；带游标重订时，实现要把订阅方的游标那个位置上
 *   或之后刷新过的数据一起补上。序号来源是 `host` 的话题用不着它：它在那里跟 `push` 一样占一个新序号。
 * - `reset`：来源换了 `epoch`、或者没法接着推了。host 发 `sub.reset`，订阅方带自己的游标重订。
 */
export interface TopicSink<Spec extends TopicSpec> {
  readonly push: BivariantFunction<
    [event: z.input<Spec['event']>, position?: SourcePosition],
    void
  >;
  readonly refresh: BivariantFunction<[event: z.input<Spec['event']>], void>;
  readonly reset: () => void;
}

/** 一条话题订阅：开场数据，和订阅方走了以后要做的清理。 */
export interface TopicSubscription<Spec extends TopicSpec> {
  readonly opening: TopicOpening<Spec>;
  /** 订阅方退订、断线、host 停止时调一次。 */
  dispose(): void;
}

/** 一个话题的实现：拿到校验过的参数和订阅方带来的游标，返回开场数据；之后经 `sink` 推增量。 */
export type TopicImplementation<Spec extends TopicSpec> = BivariantFunction<
  [
    args: z.output<Spec['args']>,
    request: { readonly cursor: Cursor | undefined },
    sink: TopicSink<Spec>,
  ],
  Promise<TopicSubscription<Spec>>
>;

/** 一个服务契约的全部实现：每个方法、每个话题各一个。 */
export interface ServiceImplementation<Contract extends ServiceContract> {
  readonly methods: {
    readonly [Name in keyof Contract['methods']]: MethodImplementation<Contract['methods'][Name]>;
  };
  readonly topics: {
    readonly [Name in keyof Contract['topics']]: TopicImplementation<Contract['topics'][Name]>;
  };
}

/** {@link RemoteService.provide} 返回的句柄。 */
export interface ProvidedService {
  /**
   * 改这个服务的可用状态。不可用时调用回 `UNAVAILABLE`、订阅被关掉；变化经 `openatelier.shell/host` 的 `status` 话题推给所有客户端。
   * 服务常驻：不可用时不撤掉，恢复后客户端自己重订。
   */
  setStatus(status: ServiceStatus): void;
  /** 撤掉这个服务；提供它的插件卸载时自动撤。 */
  dispose(): Promise<void>;
}

/**
 * host 的服务调用入口 `ctx.remote`，只在 host 里有。插件后台半在这里提供服务的实现：
 * 客户端的请求经它校验入参、交给实现、校验出参；订阅经它分发给各个客户端，并负责积压和续订。
 */
export interface RemoteService {
  /**
   * 提供一个服务。刚提供时是可用的，要先标成不可用（比如引擎还在启动）就紧接着调返回值的 `setStatus`。
   * 插件自己的服务名写成 `<插件 id>/<名字>`；短名只有核心和出厂清单里写明的插件能提供。
   * @throws 服务名不归调用方的插件、同名的服务已经有人提供时
   */
  provide<Contract extends ServiceContract>(
    contract: Contract,
    implementation: ServiceImplementation<Contract>,
  ): ProvidedService;
}

/**
 * host 停的时候最多等这么久：先停插件（等它们 effect 的清理做完），超了就直接退出。插件停下（比如停掉自己起的进程）
 * 要在这之内做完，不然它起的进程会成孤儿。
 */
export const HOST_STOP_TIMEOUT_MS = 10_000;

declare module 'cordis' {
  interface Context {
    remote: RemoteService;
  }
}
