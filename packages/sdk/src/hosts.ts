import type {
  Cursor,
  fsContract,
  HostId,
  PluginApiRange,
  ProtocolRange,
  RegistryEntry,
  RemoteError,
  RpcInput,
  RpcOutput,
  ServiceContract,
  ServiceStatus,
  TopicArgs,
  TopicEvent,
  TopicSnapshot,
  TopicSpec,
  UiGroup,
} from '@openatelier/protocol';
import type { CancelSignal } from './model.ts';

/** 到一台 host 的连接现在怎样：在连、在线、断了（等着重连）、被拒（不再重连）。 */
export type HostConnectionState = 'connecting' | 'online' | 'offline' | 'rejected';

/** host 为什么拒了这次握手：凭据不对，或者协议范围不交；带上 host 认的协议范围和它的软件版本，说得清要更新哪一边。 */
export interface HostRejection {
  readonly reason: 'bad-credential' | 'protocol-mismatch';
  readonly host: { readonly protocol: ProtocolRange; readonly version: string };
}

/**
 * 要连的一台 host：地址和凭据。由入口给出（Mac 客户端从 preload，浏览器页面从配对时存下的记录，测试构建从测试钩子）。
 * 不用给 hostId：照内部引擎的客户端，连上后认 host 在 `welcome` 里报的那个。
 */
export interface HostEndpoint {
  readonly address: string;
  readonly credential: string;
  /** 是不是本机的 host（页面、窗口就是从它打开的）；不放项目的新对话、添加项目默认用它。不给时不是。 */
  readonly isLocal?: boolean | undefined;
}

/** 一条连接此刻的样子，变化时换一个新对象。 */
export interface HostConnectionInfo {
  readonly address: string;
  /** host 在第一次 `welcome` 里报的 id；还没连上过为 `null`。之后不变。 */
  readonly hostId: HostId | null;
  readonly state: HostConnectionState;
  readonly isLocal: boolean;
  /** 断开、等着重连时下一次重试的时刻，毫秒时间戳（跟 `Date.now()` 同一个钟）；不在等重试时为 `null`。 */
  readonly nextRetryAt: number | null;
  /** host 这次启动的编号；还没连上过为 `null`。变了说明 host 重启过。 */
  readonly hostEpoch: string | null;
  readonly hostVersion: string | null;
  /** host 的数据目录（需求 0288，`welcome` 里报的）；还没连上过为 `null`。断线保留。 */
  readonly dataDirectory: string | null;
  /** 这台电脑叫什么（需求 0300，`welcome` 里报的）；还没连上过为 `null`。断线保留。只给界面显示。 */
  readonly hostName: string | null;
  /** 各服务的状态：`welcome` 里一份，之后跟着 `openatelier.shell/host` 的 `status` 话题变。 */
  readonly services: Readonly<Record<string, ServiceStatus>>;
  /** 这台 host 的注册表：握手后跟着 registry 话题变；还没握手过为 null，空表为 []。断线保留。 */
  readonly plugins: readonly RegistryEntry[] | null;
  /** 这次握手报的两侧插件接口级别；还没握手过为 null。 */
  readonly pluginApi: { readonly host: PluginApiRange; readonly page: PluginApiRange } | null;
  /** 这次启动是否处于安全模式；还没握手过为 null。 */
  readonly safeMode: boolean | null;
  /** 这个窗口这次的界面系统插件版本组（需求 0265）：这一次握手时 host 发的；不是窗口的连接、还没握手过为 null。 */
  readonly uiGroup: UiGroup | null;
  readonly rejection: HostRejection | null;
}

/** 客户端的每个调用都写明调哪台 host：调用代理的入参就是 host 的入参多一个 `hostId`。 */
export interface HostRef {
  readonly hostId: HostId;
}

/**
 * 入参加上 `hostId`。入参是空对象的方法和话题（比如 `openatelier.shell/host` 的 `status`），zod 给的输入类型是
 * `Record<string, never>`，直接跟 `HostRef` 交叉会让 `hostId` 也变成 `never`，所以这时只要 `hostId`。
 */
export type WithHost<Input> = (Input extends Record<string, never> ? unknown : Input) & HostRef;

/** 调方法时可以带的：调用方不要结果了就取消的信号（比如换了目录，上一次列目录就不用了）。 */
export interface CallOptions {
  readonly signal?: CancelSignal | undefined;
}

/** 订阅时可以带的起始游标：不是话题的参数，带上时从这里续（比如对话看不见以后又看得见了）。 */
interface ResumeFrom {
  readonly resumeFrom?: Cursor | undefined;
}

type MethodName<Contract extends ServiceContract> = keyof Contract['methods'] & string;
type TopicName<Contract extends ServiceContract> = keyof Contract['topics'] & string;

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

/**
 * 按一个服务契约生成的调用代理。方法名、话题名、入参、出参的类型都来自契约；入参在发出前按声明校验，
 * 出参和推送的数据收到后按声明校验，不合声明的当作 host 出错（`INTERNAL`）。
 */
export interface ServiceProxy<Contract extends ServiceContract> {
  /**
   * 调一个方法。入参不合声明回 `INVALID_INPUT`（不发出去）；这台 host 没登记或不在线回 `UNAVAILABLE`；
   * 发出后断线回 `UNKNOWN_OUTCOME`；`options.signal` 取消时马上回 `CANCELED`，已经发出去的让 host 也停下（读会停，
   * 已经交出去的写照常做完，结果不再送回来，所以只给读带）；host 回的错误原样抛出。都是 {@link RemoteError}。
   */
  call<Name extends MethodName<Contract>>(
    method: Name,
    input: WithHost<RpcInput<Contract['methods'][Name]>>,
    options?: CallOptions,
  ): Promise<RpcOutput<Contract['methods'][Name]>>;
  /**
   * 持久订阅一个话题：断线重连、`sub.reset`、序号接不上时自己带游标重订，订阅方只看到开场和增量。
   * 参数是话题的参数加 `hostId`，可以再带 `resumeFrom` 从一个游标续。还没有连接报过这个 hostId 时（比如刚启动、
   * 还没连上）先挂着，那台 host 连上了再订。插件没装、没运行或契约不匹配时也先挂着，不回调 onClosed；
   * 插件恢复且契约匹配后自动重新订，已有订阅也跟随状态变化。
   * @throws {@link RemoteError} 参数不合声明（`INVALID_INPUT`）
   */
  watch<Name extends TopicName<Contract>>(
    topic: Name,
    args: WithHost<TopicArgs<Contract['topics'][Name]>> & ResumeFrom,
    listener: TopicListener<Contract['topics'][Name]>,
  ): TopicHandle;
}

/**
 * 客户端到各台 host 的连接 `ctx.hosts`：每个地址一条连接，后台的服务都经 {@link HostConnections.proxy} 生成的代理调
 * （常用的 `ctx.fs` 已经生成好了）。登记时只给地址和凭据；hostId 照内部引擎的客户端，
 * 连上后认 host 自己报的（见 {@link HostConnections.whenOnline}）。
 */
export interface HostConnections {
  /**
   * 登记一个 host 的地址并开始连；返回撤掉的函数（断开、不再重连）。登记是调用方 fiber 上的副作用，插件卸掉时自动撤掉。
   * @throws 这个地址已经登记过时
   */
  add(endpoint: HostEndpoint): () => Promise<void>;
  /** 按 hostId 找连接此刻的样子；没有连上过报这个 id 的 host 时返回 `undefined`。 */
  get(hostId: HostId): HostConnectionInfo | undefined;
  /** 按登记时的地址找连接此刻的样子（连上过以后 `hostId` 就有了）；没登记时返回 `undefined`。 */
  byAddress(address: string): HostConnectionInfo | undefined;
  /** 本机 host 的连接此刻的样子（登记时标了 `isLocal` 的那个）；没有时返回 `undefined`。 */
  local(): HostConnectionInfo | undefined;
  /**
   * 等这个地址上的连接第一次在线，返回 host 报的 hostId；已经在线的马上返回。不设超时，调用方要限时就自己跟定时器比。
   * @throws（Promise 失败）这个地址没登记、被撤掉了，或者 host 拒了连接时
   */
  whenOnline(address: string): Promise<HostId>;
  /** 所有登记了的连接，按登记的先后。 */
  list(): HostConnectionInfo[];
  /** 任何一条连接的样子变了、或者登记、撤掉了 host，就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void;
  /** 断开、等着重连的连接马上重试，不等退避时间到；不在等重试（在连、在线、被拒、没登记）时什么都不做。 */
  retryNow(address: string): void;
  /** 按契约生成调用代理，见 {@link ServiceProxy}。代理不绑定某台 host，每次调用写明 `hostId`。 */
  proxy<Contract extends ServiceContract>(contract: Contract): ServiceProxy<Contract>;
}

declare module 'cordis' {
  interface Context {
    hosts: HostConnections;
    /** 文件服务的调用代理，等于 `ctx.hosts.proxy(fsContract)`。 */
    fs: ServiceProxy<typeof fsContract>;
  }
}
