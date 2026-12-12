/**
 * 第 2 版插件拿到的 ctx（需求 0238「设计」第 4、5 条冻结，0243 先落类型，0250、0252 落实现）：两侧的门面、提供服务的句柄、
 * 两侧的 ctx。运行时就是插件自己的隔离上下文，成员在 `apply` 之前都挂好：`self`、`app`（0250），`services`、`extensions`、
 * 后台的 `config`（0252），后台的 `secrets`（K14）。
 */
import type {
  CapabilityReport,
  HostId,
  RpcInput,
  RpcOutput,
  ServiceContract,
  ServiceStatus,
  TopicArgs,
} from '@openatelier/protocol';
import type { HostConfigStore } from './config.ts';
import type {
  EntryOf,
  ExtensionPointContract,
  ExtensionPointReader,
  RuntimeOf,
} from './extensions.ts';
import type { CallOptions, TopicListener, WithHost } from './hosts.ts';
import type { PageContract, PageFacade } from './page-contract.ts';
import type { AppInfo, PluginSelf } from './plugin-api.ts';
import type { CardTypeRegistry, ComponentRegistry } from './registries.ts';
import type { PluginPrefs } from './plugin-prefs.ts';
import type { PluginTesting } from './plugin-testing.ts';
import type { LayerMount } from './window-layers.ts';
import type { ServiceImplementation } from './remote.ts';
import type { SecretsApi } from './secrets.ts';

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
    listener: TopicListener<Contract['topics'][Topic]>,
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
    listener: TopicListener<Contract['topics'][Topic]>,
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
export interface ProvideOptions {
  readonly capability?: CapabilityReport;
}

/** 两侧 ctx 共有的（需求 0238「设计」第 5 条）。 */
export interface PluginContextBase {
  readonly self: PluginSelf;
  /** 软件的版本、通道，这一侧内核公布的插件接口级别范围，按这一侧认的键盘。 */
  readonly app: AppInfo;
  /**
   * 扩展点：读一个口子里的条目，或者往口子里插。名字不在清单 `requires.extensionPoints` 里、也不是自己开的口子，
   * 就抛「没有声明」。
   */
  readonly extensions: {
    read<Point extends ExtensionPointContract>(
      name: string,
    ): ExtensionPointReader<EntryOf<Point>, RuntimeOf<Point>>;
    /** 只收清单里静态声明了的那一条（同口子、同 `id`），交它运行时的部分。 */
    contribute<Point extends ExtensionPointContract>(
      name: string,
      entry: EntryOf<Point> & RuntimeOf<Point>,
    ): void;
  };
}

/**
 * 前端部分拿到的 ctx：用 host 上的服务回 {@link PageServiceFacade}，用页面侧的服务回 {@link PageFacade}，另有组件、卡片种类的
 * 登记表。系统插件还能在页面侧提供服务、往内核窗口上挂根（需求 0265）。
 */
export interface PagePluginContext extends PluginContextBase {
  readonly services: {
    /**
     * 用内核页面侧的服务：传契约，回的门面就是它的接口（需求 0264）。
     * @throws 名字不在清单 `requires.services` 里时
     */
    use<Api extends object>(contract: PageContract<Api>): PageFacade<Api>;
    /**
     * 按名字用服务：host 上的回 {@link PageServiceFacade}；系统插件在页面侧提供的（提供方清单里 `side: page`）回
     * {@link PageFacade}，接口类型由使用方 `import type`（需求 0265）。名字不在清单 `requires.services` 里、也不是自己名下的，
     * 就抛「没有声明」。
     */
    use<Contract extends ServiceContract>(name: string): PageServiceFacade<Contract>;
    use<Api extends object>(name: string): PageFacade<Api>;
    /**
     * 在页面侧提供服务（需求 0265），只给系统插件：自己清单里 `side: page` 的服务，或者自己担的角色的角色契约。回撤掉的函数；
     * 插件停了也跟着撤。
     * @throws 不是系统插件、是内核的服务（角色契约除外）、页面侧或 host 侧已经有同名的时
     */
    provide<Api extends object>(contract: PageContract<Api>, implementation: Api): () => void;
  };
  /** 往内核窗口上挂根（需求 0265），只给系统插件。 */
  readonly layers: LayerMount;
  /** 同步读的本机偏好（需求 0281）。 */
  readonly prefs: PluginPrefs;
  /** 给测试用的接口（需求 0284）：只在开发模式、测试构建和单测夹具里有，正式构建里是 `undefined`。 */
  readonly testing: PluginTesting | undefined;
  readonly components: ComponentRegistry;
  readonly cardTypes: CardTypeRegistry;
}

/** 后台部分拿到的 ctx：用同一台 host 上的服务回 {@link LocalServiceFacade}，另有配置、密钥和私有工作区的位置。 */
export interface HostPluginContext extends PluginContextBase {
  readonly services: {
    /** 名字不在清单 `requires.services` 里、也不是自己名下的，就抛「没有声明」。 */
    use<Contract extends ServiceContract>(name: string): LocalServiceFacade<Contract>;
    /**
     * 给自己清单里声明了的服务挂上实现。
     * @throws 清单里没声明这个服务、契约版本跟清单写的不一样、已经挂着实现时
     */
    provide<Contract extends ServiceContract>(
      contract: Contract,
      implementation: ServiceImplementation<Contract>,
      options?: ProvideOptions,
    ): ProvidedService;
  };
  /** 这台 host 上的配置：主机范围的、窗口范围的都收（需求 0245）。 */
  readonly config: HostConfigStore;
  readonly secrets: SecretsApi;
}
