/**
 * 第 2 版插件拿到的 ctx（需求 0238「设计」第 3～5 条冻结，需求 0243 先落类型）：两侧的门面、提供服务的句柄、两侧的
 * ctx。这里只有类型，实现归 K5（`app.pluginApi`）、K6（`services`、`extensions`、门面）、K14（`secrets`）、K15（服务状态）。
 * 在那之前插件照这里写、打包（K2 的记录登记就按这几样跑），但还加载不起来：第 2 版插件要等 K3、K5 的装载和触发。
 *
 * 放在子路径 `@openatelier/sdk/plugin-context`、不进主入口：`ProvidedService`、`ServiceStatus`、`TopicListener` 跟现在
 * 主入口里同名的旧东西撞名，而旧的还有冻结中的插件按名字在用。K6（服务状态是 K15）删旧的时把这里并回主入口
 * （需求 0238「旧东西由谁删」）。
 */
import type {
  CapabilityReport,
  DisplayText,
  HostId,
  PluginApiRange,
  RpcInput,
  RpcOutput,
  ServiceContract,
  TopicArgs,
} from '@openatelier/protocol';
import type {
  EntryOf,
  ExtensionPointContract,
  ExtensionPointReader,
  RuntimeOf,
} from './extensions.ts';
import type { CallOptions, TopicListener as SpecTopicListener, WithHost } from './hosts.ts';
import type { PluginSelf } from './plugin-api.ts';
import type { CardTypeRegistry, ComponentRegistry } from './registries.ts';
import type { ServiceImplementation } from './remote.ts';
import type { SecretsApi } from './secrets.ts';
import type { KeyboardPlatform } from './shortcut.ts';
import type { ReleaseChannel } from './version.ts';

/**
 * 门面上一个服务现在的状态（需求 0238「设计」第 3 条，设计第 5.3 节）。`updating` 时调用回「暂时不可用」、订阅照「不可用」
 * 关掉，回 `online` 后订阅方自己带游标重订；`unavailable` 是提供方好好的、这台主机没这项能力。
 * K15 换掉线上的旧状态时把它挪进 protocol，这里改成从那里转出去。
 */
export type ServiceStatus =
  | { readonly state: 'starting' | 'online' | 'updating'; readonly version?: string }
  | { readonly state: 'offline' | 'missing'; readonly reason: DisplayText }
  | { readonly state: 'incompatible'; readonly wanted: string; readonly provided: string }
  | { readonly state: 'unavailable'; readonly reason: DisplayText };

type MethodOf<Contract extends ServiceContract> = keyof Contract['methods'] & string;
type TopicOf<Contract extends ServiceContract> = keyof Contract['topics'] & string;
type InputOf<Contract extends ServiceContract, Method extends MethodOf<Contract>> = RpcInput<
  Contract['methods'][Method]
>;
type OutputOf<Contract extends ServiceContract, Method extends MethodOf<Contract>> = RpcOutput<
  Contract['methods'][Method]
>;
type ArgsOf<Contract extends ServiceContract, Topic extends TopicOf<Contract>> = TopicArgs<
  Contract['topics'][Topic]
>;

/** 订一个服务的一个话题的订阅方：开场、增量、被关掉（同主入口按话题声明写的那一种，这里按契约和话题名取）。 */
export type TopicListener<
  Contract extends ServiceContract,
  Topic extends TopicOf<Contract>,
> = SpecTopicListener<Contract['topics'][Topic]>;

/**
 * 页面上用 host 上的服务（需求 0238「设计」第 4 条）：每次写明调哪台 host。门面在注册时就建好，提供方换代时它不变，
 * 使用方拿到的永远是同一个对象（设计第 5.2 节）。
 */
export interface PageServiceFacade<Contract extends ServiceContract> {
  call<Method extends MethodOf<Contract>>(
    method: Method,
    input: WithHost<InputOf<Contract, Method>>,
    options?: CallOptions,
  ): Promise<OutputOf<Contract, Method>>;
  /** 持久订阅；回退订的函数。 */
  subscribe<Topic extends TopicOf<Contract>>(
    topic: Topic,
    args: WithHost<ArgsOf<Contract, Topic>>,
    listener: TopicListener<Contract, Topic>,
  ): () => void;
  status(hostId: HostId): ServiceStatus;
  /** 状态变了就调；回取消的函数。 */
  onStatus(listener: (hostId: HostId, status: ServiceStatus) => void): () => void;
}

/** host 上用 host 上的服务（需求 0238「设计」第 4 条）：进程内调，不带 `hostId`；提供方热换时同样不变。 */
export interface LocalServiceFacade<Contract extends ServiceContract> {
  call<Method extends MethodOf<Contract>>(
    method: Method,
    input: InputOf<Contract, Method>,
    options?: CallOptions,
  ): Promise<OutputOf<Contract, Method>>;
  /** 持久订阅；回退订的函数。 */
  subscribe<Topic extends TopicOf<Contract>>(
    topic: Topic,
    args: ArgsOf<Contract, Topic>,
    listener: TopicListener<Contract, Topic>,
  ): () => void;
  status(): ServiceStatus;
  /** 状态变了就调；回取消的函数。 */
  onStatus(listener: (status: ServiceStatus) => void): () => void;
}

/**
 * 提供了一个服务以后拿到的句柄（需求 0238「设计」第 4 条）：能力变了就报（门面随之在 `online` 和 `unavailable` 之间换），
 * 不再提供就撤掉。插件停了时自动撤，不用自己调。
 */
export interface ProvidedService {
  setCapability(report: CapabilityReport): void;
  withdraw(): void;
}

/** 提供服务时可以带的：启动自检的结果，不写就是「有」（设计第 5.3 节）。 */
interface ProvideOptions {
  readonly capability?: CapabilityReport;
}

/** 两侧 ctx 共有的（需求 0238「设计」第 5 条）。 */
export interface PluginContextBase {
  readonly self: PluginSelf;
  /** 软件的版本、通道，这一侧内核公布的插件接口级别范围，按这一侧认的键盘。 */
  readonly app: {
    readonly version: string;
    readonly channel: ReleaseChannel;
    readonly pluginApi: PluginApiRange;
    readonly keyboardPlatform: KeyboardPlatform;
  };
  /** 扩展点：读别人往一个口子里插的条目，或者往别人的口子里插。名字不在清单 `requires.extensionPoints` 里就抛「没有声明」。 */
  readonly extensions: {
    read<Point extends ExtensionPointContract>(
      name: string,
    ): ExtensionPointReader<EntryOf<Point>, RuntimeOf<Point>>;
    contribute<Point extends ExtensionPointContract>(
      name: string,
      entry: EntryOf<Point> & RuntimeOf<Point>,
    ): void;
  };
}

/** 前端部分拿到的 ctx：用 host 上的服务回 {@link PageServiceFacade}，另有组件、卡片种类的登记表。 */
export interface PagePluginContext extends PluginContextBase {
  readonly services: {
    /** 名字不在清单 `requires.services` 里就抛「没有声明」。 */
    use<Contract extends ServiceContract>(name: string): PageServiceFacade<Contract>;
    provide<Contract extends ServiceContract>(
      contract: Contract,
      implementation: ServiceImplementation<Contract>,
      options?: ProvideOptions,
    ): ProvidedService;
  };
  readonly components: ComponentRegistry;
  readonly cardTypes: CardTypeRegistry;
}

/** 后台部分拿到的 ctx：用同一台 host 上的服务回 {@link LocalServiceFacade}，另有密钥和私有工作区的位置。 */
export interface HostPluginContext extends PluginContextBase {
  readonly services: {
    /** 名字不在清单 `requires.services` 里就抛「没有声明」。 */
    use<Contract extends ServiceContract>(name: string): LocalServiceFacade<Contract>;
    provide<Contract extends ServiceContract>(
      contract: Contract,
      implementation: ServiceImplementation<Contract>,
      options?: ProvideOptions,
    ): ProvidedService;
  };
  readonly secrets: SecretsApi;
  readonly paths: { readonly privateWorkspaces: string };
}
