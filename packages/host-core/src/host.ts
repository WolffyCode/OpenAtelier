import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  RELEASE_REPOSITORY,
  RELEASE_SITE_URL,
  type HostId,
  type UiRole,
  type UiSuspectRequest,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS, type AppInfo, type PluginCaller } from '@openatelier/sdk';
import type { Fiber, Logger } from 'cordis';
import type { KernelServiceTable, TestServices } from './testing/test-services.ts';
import { Context } from 'cordis';
import { hostAppInfoOf } from './app-info.ts';
import { provideConfigService } from './config/config-service.ts';
import { HostConfigService } from './config/host-config.ts';
import { HostServer, type ServerContext } from './connection/host-server.ts';
import { provideFsService } from './fs/fs-service.ts';
import {
  issueWindowCredential,
  loadHostId,
  newHostEpoch,
  type WindowCredentials,
} from './identity.ts';
import { exportLogsToFile, type LogFile } from './log-file.ts';
import {
  readStoreCandidates,
  type LoadProblem,
  type PluginCandidate,
  type StoreExpectation,
} from './plugins/plugin-candidates.ts';
import type { PluginCatalog } from './plugins/market/plugin-catalog.ts';
import type { PluginSwapHold } from './plugins/market/operation-queue.ts';
import { createPluginMarket, type PluginMarket } from './plugins/market/plugin-market.ts';
import { PluginService, type PluginServiceStore } from './plugins/plugin-service.ts';
import type { PluginDataLocators } from './plugins/store/disk-effects.ts';
import {
  preparePluginStore,
  type PluginStoreStartup,
  type PreparedPluginStore,
} from './plugins/plugin-startup.ts';
import type { RepoPluginSource } from './plugins/repo-candidate.ts';
import { providePluginsService } from './plugins/plugins-remote.ts';
import { PluginStore } from './plugins/store/plugin-store.ts';
import { BundledSeeds } from './plugins/seeds/bundled-seeds.ts';
import { HOST_PLATFORM } from './updates/release-http.ts';
import { SecretStore } from './secrets/secret-store.ts';
import { HostStateService } from './state/host-state.ts';
import { provideStateService } from './state/state-service.ts';
import { provideHostService } from './remote/host-service.ts';
import { readComputerName } from './computer-name.ts';
import { RemoteHub } from './remote/remote-hub.ts';
import { SYSTEM_TIMERS, type HostTimers } from './timers.ts';
import { provideAppUpdateService } from './updates/app-update-remote.ts';
import { ReleaseIndexFeed } from './updates/release-index-feed.ts';
import {
  type AppInstallChecker,
  type AppUpdateSettings,
  AppUpdateService,
  type DisabledAppUpdate,
} from './updates/app-update-service.ts';

/** 建 host 要的东西。 */
export interface HostOptions {
  /** 数据目录（`OPENATELIER_HOME`）：`hostId`、配置、日志都在这里。没有就按 0700 建。 */
  readonly home: string;
  /** 用户的主目录：文件服务的个人收藏、目录建议从这里开始。由入口读环境给出，测试给临时目录。 */
  readonly userHome: string;
  /** 软件的完整版本号（比如 `0.0.0-alpha+1a2b3c4d`）：`welcome` 里给客户端，插件的版本按它的通道和构建信息拼。 */
  readonly appVersion: string;
  /**
   * 仓库插件（设计第 12 节）：只有开发入口交，主机内核自己不读任何环境变量。插件仓里有同 id 的，那一份这次不登记。
   */
  readonly repoPlugins?: RepoPluginSource;
  /** 测试入口直接挂在根上下文上的服务，按核心算归属；只能经 `@openatelier/host-core/test-services` 建（见那里的理由）。 */
  readonly testServices?: readonly TestServices[];
  /** 安全模式：个人插件一个都不起，`installed.json` 不动。 */
  readonly isSafeMode: boolean;
  /**
   * 移进废纸篓（文件服务的「移到废纸篓」、插件仓的卸载和移除）：没有默认值，正式入口交这台电脑的废纸篓（`moveToSystemTrash`），
   * 测试入口交临时目录；忘了交就编译不过，不会悄悄动到主人的废纸篓（需求 0254）。约定跟 `moveToSystemTrash` 一样：东西不在抛
   * `RemoteError` `NOT_FOUND`，没权限抛 `PERMISSION_DENIED`。
   */
  readonly moveToTrash: (path: string) => Promise<void>;
  /** 给了就签一份窗口凭据写进这个文件（0600）。只给测试和开发用。 */
  readonly testCredentialFile?: string | undefined;
  /** 拉起 host 的一方（Mac 客户端的主进程、开发脚本）给的窗口凭据。跟测试凭据一份都没有时谁都连不上。 */
  readonly windowCredential?: string | undefined;
  /** 握手超时、心跳用的计时器；测试注入一个手动推进的。默认用 Node 的。 */
  readonly timers?: HostTimers;
  /**
   * 软件更新怎么查（需求 0225）：主进程交来的上下文、代理、GitHub 的地址。不给就不查（开发版、测试 host）；
   * alpha 通道的版本给了也不查。
   */
  readonly appUpdate?: AppUpdateSettings | DisabledAppUpdate;
  /**
   * 安装包带的插件包在哪（需求 0268）：只有打包的应用由入口交（主进程给的 `OPENATELIER_SEEDS_DIRECTORY`）；开发版没有，测试 host
   * 要带种子时显式给。核种子用的是软件更新上下文里那把清单公钥，没有它（ad-hoc 包、开发版）就不装。
   */
  readonly seedsDirectory?: string;
}

/** 往 host 的日志文件里写一行；`stop` 之后写不进去。 */
export interface HostLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** 建好的 host。按 `startPlugins` → `listen` 的顺序用，最后 `stop`。 */
export interface Host {
  readonly hostId: HostId;
  /** 软件更新的检查器给主进程的两样（经 `host.sock`，需求 0225）。 */
  readonly appUpdate: AppInstallChecker;
  /** 软件换包前关上、打开插件的操作队列（经 `host.sock`，需求 0258）。 */
  readonly pluginSwaps: PluginSwapHold;
  /** 这次启动的编号。 */
  readonly hostEpoch: string;
  /** 日志文件的路径。 */
  readonly logFile: string;
  /** 入口自己要记的事（收到停止信号、停不下来）也写进同一个日志文件。 */
  readonly logger: HostLogger;
  /**
   * 按候选逐个起插件的后台半，等每个都有了结果（起好、在等服务、失败）。
   * 某个插件失败不抛：只把它标成失败、按退避重起，别的照常。
   */
  startPlugins(): Promise<void>;
  /**
   * 开始监听本机回环 `ws://127.0.0.1:<端口>/ws`；`port` 为 0 时用随机端口。
   * @returns 实际监听的端口
   * @throws 端口被占时：不换端口
   */
  listen(port: number): Promise<number>;
  /**
   * 再认一份窗口凭据：接回已经在跑的 host 时，拉起方经 `host.sock` 登记它这次会话的凭据。
   * @throws 凭据太短时
   */
  allowWindowCredential(credential: string): void;
  /**
   * Mac 主进程报这个窗口的画布可疑（经 `host.sock`，需求 0265）：窗口看得见时 15 秒没报第一帧、渲染进程没响应。回要不要整页
   * 重载这个窗口。
   */
  noteUiSuspect(windowId: string, reason: UiSuspectRequest['reason']): Promise<boolean>;
  /** 先停插件（它们提供的服务和订阅随之撤掉），再关掉所有连接和监听，等配置和状态写完，最后关日志。 */
  stop(): Promise<void>;
}

const PRIVATE_DIRECTORY_MODE = 0o700;
const LOGS_DIRECTORY_NAME = 'logs';

/** 插件仓这次读不出、没有操作队列时：没有插件能换，关不关都一样，回 `held`。 */
const NOTHING_TO_HOLD: PluginSwapHold = {
  holdForAppSwap: () => 'held',
  release: () => undefined,
};

class RunningHost implements Host {
  readonly hostId: HostId;
  readonly hostEpoch: string;
  readonly logFile: string;
  readonly logger: HostLogger;
  private readonly server: HostServer;
  private readonly config: HostConfigService;
  private readonly state: HostStateService;
  private readonly credentials: WindowCredentials;
  private readonly logs: LogFile;
  private readonly plugins: PluginService;
  private readonly testServices: readonly Fiber[];
  readonly #appUpdate: AppUpdateService;
  readonly #releaseIndexFeed: ReleaseIndexFeed | undefined;
  readonly #catalog: PluginCatalog;
  readonly #market: PluginMarket | undefined;

  constructor(parts: {
    readonly root: Context;
    readonly server: HostServer;
    readonly config: HostConfigService;
    readonly state: HostStateService;
    readonly credentials: WindowCredentials;
    readonly logs: LogFile;
    readonly plugins: PluginService;
    readonly testServices: readonly Fiber[];
    readonly catalog: PluginCatalog;
    readonly market: PluginMarket | undefined;
    readonly appUpdate: AppUpdateService;
    readonly releaseIndexFeed: ReleaseIndexFeed | undefined;
    readonly identity: { readonly hostId: HostId; readonly hostEpoch: string };
  }) {
    this.server = parts.server;
    this.config = parts.config;
    this.state = parts.state;
    this.credentials = parts.credentials;
    this.logs = parts.logs;
    this.plugins = parts.plugins;
    this.testServices = parts.testServices;
    this.#appUpdate = parts.appUpdate;
    this.#releaseIndexFeed = parts.releaseIndexFeed;
    this.#catalog = parts.catalog;
    this.#market = parts.market;
    this.logFile = parts.logs.path;
    this.hostId = parts.identity.hostId;
    this.hostEpoch = parts.identity.hostEpoch;
    // 消息原样写，不当格式串解释
    const logger = parts.root.logger('host');
    this.logger = {
      info: (message) => logger.info('%s', message),
      warn: (message) => logger.warn('%s', message),
      error: (message) => logger.error('%s', message),
    };
  }

  get appUpdate(): AppInstallChecker {
    return this.#appUpdate;
  }

  get pluginSwaps(): PluginSwapHold {
    return this.#market?.queue ?? NOTHING_TO_HOLD;
  }

  startPlugins(): Promise<void> {
    return this.plugins.start();
  }

  listen(port: number): Promise<number> {
    return this.server.listen(port);
  }

  allowWindowCredential(credential: string): void {
    this.credentials.allow(credential);
  }

  noteUiSuspect(windowId: string, reason: UiSuspectRequest['reason']): Promise<boolean> {
    return this.plugins.noteUiSuspect(windowId, reason);
  }

  async stop(): Promise<void> {
    this.#catalog.stop();
    this.#releaseIndexFeed?.stop();
    this.#appUpdate.stop();
    // 先收「界面插件」那一摊：排着的换上不会在插件服务停了以后再改 installed.json
    await this.#market?.stop();
    await this.plugins.stop();
    for (const fiber of this.testServices.toReversed()) {
      await fiber.dispose();
    }
    this.logger.info('插件都停了');
    await this.server.close();
    this.logger.info('监听和连接都关了');
    await this.config.close();
    await this.state.close();
    await this.logs.close();
  }
}

/** 建配置、状态、插件这三个服务要的东西。 */
interface CoreServiceParts {
  readonly root: Context;
  readonly app: AppInfo;
  readonly timers: HostTimers;
  readonly options: HostOptions;
  /** 共用检查（已经起好）；开发版、alpha 没有。 */
  readonly feed: ReleaseIndexFeed | undefined;
  /** 服务表：内核的服务、插件服务的门面槽都在这里。 */
  readonly hub: RemoteHub;
  readonly hostEpoch: string;
  readonly hostId: HostId;
}

/** host 上按调用方认插件的那三个服务，和插件起来之前整理插件仓时建的检索。 */
interface CoreServices {
  readonly config: HostConfigService;
  readonly state: HostStateService;
  readonly plugins: PluginService;
  readonly catalog: PluginCatalog;
  /** 「界面插件」页签那一摊；插件仓这次读不出时没有。 */
  readonly market: PluginMarket | undefined;
}

/**
 * 打开插件仓：建它、启动时整理（清孤儿、移除撤下的系统插件、判上次的试用，需求 0244、0250）。`installed.json` 读得出才交出
 * 插件仓（插件服务、「界面插件」那一摊用），读不出时只有检索。
 */
async function openPluginStore(
  parts: CoreServiceParts,
  known: { readonly dataLocators: PluginDataLocators; readonly logger: Logger },
): Promise<{
  pluginStore: PluginServiceStore | undefined;
  prepared: PreparedPluginStore;
  requiredRoles: readonly UiRole[];
}> {
  const { options } = parts;
  const { dataLocators, logger } = known;
  const seeds = bundledSeedsOf(options, logger);
  const store = new PluginStore({
    home: options.home,
    logger,
    moveToTrash: options.moveToTrash,
    bundled: seeds,
  });
  const prepared = await preparePluginStore({
    store,
    seeds,
    feed: parts.feed,
    app: parts.app,
    downloads: downloadSourceOf(options.appUpdate),
    dataLocators,
    logger,
    timers: parts.timers,
  });
  const pluginStore = prepared.isReadable
    ? { store, expectation: storeExpectationOf(options), dataLocators, seeds }
    : undefined;
  // 「这个软件要哪些角色」只认种子：开发版、测试 host 没带种子就什么都不算缺
  const requiredRoles = seeds === undefined ? [] : await seeds.requiredRoles(store);
  return { pluginStore, prepared, requiredRoles };
}

/**
 * 配置、状态、插件三个服务：前两个按调用方认插件，认法只有插件服务一个出处，所以一起建。归属解析只在插件调用
 * 配置、状态时才执行，那时插件服务早就建好了。建插件服务之前先整理插件仓（移除撤下的系统插件要配置、状态、密钥的数据位置），
 * 再读这次要登记的插件；三个都建完整了才开始加载插件。密钥保管也在这里建：插件服务拿它给后台部分拼 `ctx.secrets`。
 */
async function createCoreServices(parts: CoreServiceParts): Promise<CoreServices> {
  const { root, app, timers, options } = parts;
  const { home } = options;
  const ownerOf = (fiber: Fiber): PluginCaller | undefined => plugins.identityOf(fiber);
  const config = new HostConfigService(root, { home, timers, ownerOf });
  const state = new HostStateService(root, { home, ownerOf });
  root.provide('app', app);
  await config.start();
  const secrets = new SecretStore({ home, logger: root.logger('secrets') });
  await secrets.start();
  const logger = root.logger('plugins');
  const dataLocators: PluginDataLocators = {
    data: [(id) => config.filesOf(id), (id) => state.filesOf(id)],
    secrets: (id) => secrets.filesOf(id),
  };
  const { pluginStore, prepared, requiredRoles } = await openPluginStore(parts, {
    dataLocators,
    logger,
  });
  const at = new Date(timers.now()).toISOString();
  const { candidates, loadProblems, pendingTrash } = await pluginCandidatesOf(logger, pluginStore, {
    options,
    at,
  });
  const plugins = new PluginService({
    root,
    home,
    candidates,
    loadProblems,
    store: pluginStore,
    isSafeMode: options.isSafeMode,
    requiredRoles,
    ...(options.repoPlugins === undefined ? {} : { repoPlugins: options.repoPlugins }),
    config,
    state,
    secrets,
    timers,
    hub: parts.hub,
    hostEpoch: parts.hostEpoch,
  });
  const market =
    pluginStore === undefined
      ? undefined
      : createPluginMarket({
          hostId: parts.hostId,
          app: { version: app.version, pluginApi: PLUGIN_API_LEVELS },
          store: pluginStore,
          plugins,
          catalog: prepared.catalog,
          downloads: prepared.downloads,
          feed: parts.feed,
          isStoreReset: prepared.isReset,
          removed: prepared.removed,
          applied: prepared.applied,
          pendingTrash,
          timers,
          logger,
        });
  return { config, state, plugins, catalog: prepared.catalog, market };
}

/**
 * host 自己提供的服务，不经插件：`host`、`fs`、`config`、`state`、`plugins`、`appUpdate`，都登记在同一个 hub 上。
 * `fs` 要先读一遍目录才可用，所以是异步的。
 */
async function provideCoreServices(
  hub: RemoteHub,
  services: {
    readonly home: string;
    readonly userHome: string;
    readonly timers: HostTimers;
    readonly config: HostConfigService;
    readonly state: HostStateService;
    readonly plugins: PluginService;
    readonly market: PluginMarket | undefined;
    readonly appUpdate: AppUpdateService;
    readonly moveToTrash: (path: string) => Promise<void>;
    readonly logFile: string;
    readonly logger: Logger;
  },
): Promise<void> {
  provideHostService(hub);
  await provideFsService(hub, {
    home: services.home,
    userHome: services.userHome,
    timers: services.timers,
    moveToTrash: services.moveToTrash,
  });
  provideConfigService(hub, services.config);
  provideStateService(hub, services.state);
  providePluginsService(hub, services);
  provideAppUpdateService(hub, services.appUpdate);
}

/**
 * 建 host：cordis 根上下文、日志文件、`hostId`、窗口凭据、配置 `ctx.config`、状态 `ctx.state`、`ctx.app`、服务表
 * 和内置的 `host`、`fs`、`config`、`state`、`plugins` 服务、WebSocket 服务。
 * 还没起插件、没监听。
 * @throws 数据目录建不了、`hostId` 文件坏了、凭据文件写不了、软件版本号不合格式时
 */
export async function createHost(options: HostOptions): Promise<Host> {
  const { home, appVersion, userHome, moveToTrash } = options;
  const app = hostAppInfoOf(appVersion);
  await mkdir(home, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const root = new Context();
  const logs = await exportLogsToFile(root, join(home, LOGS_DIRECTORY_NAME));
  const [hostId, hostName] = await Promise.all([loadHostId(home), readComputerName()]);
  const hostEpoch = newHostEpoch();
  const credentials = await issueWindowCredential(options.testCredentialFile);
  if (options.windowCredential !== undefined) {
    credentials.allow(options.windowCredential);
  }
  const timers = options.timers ?? SYSTEM_TIMERS;
  // 共用检查先起：插件起来之前要按它的总清单移除撤下的系统插件（需求 0244）
  const { appUpdate, releaseIndexFeed } = await startUpdateServices(root, {
    home,
    app,
    timers,
    settings: options.appUpdate,
  });
  const hub = new RemoteHub();
  const services = await createCoreServices({
    root,
    app,
    timers,
    options,
    feed: releaseIndexFeed,
    hub,
    hostEpoch,
    hostId,
  });
  const { config, state, plugins, catalog, market } = services;
  const shared = { home, userHome, moveToTrash, timers, appUpdate, logFile: logs.path };
  await provideCoreServices(hub, { ...services, ...shared, logger: root.logger('plugins') });
  const testServices = await startTestServices(root, hub, options.testServices ?? []);
  const logger = root.logger('host');
  const server = new HostServer({
    hub,
    identity: { hostId, hostEpoch, hostVersion: appVersion, dataDirectory: home, hostName },
    plugins: pluginReportOf(plugins, options.isSafeMode),
    credentials,
    timers,
    logger,
  });
  logger.info('host %s 启动（%s，版本 %s）', hostId, hostEpoch, appVersion);
  return new RunningHost({
    server,
    config,
    state,
    credentials,
    logs,
    plugins,
    testServices,
    catalog,
    market,
    appUpdate,
    releaseIndexFeed,
    identity: { hostId, hostEpoch },
    root,
  });
}

/** 把测试入口交的服务挂在根上下文上，按核心算归属；`apply` 抛错就让建 host 失败（测试入口自己写错了）。 */
// 测试服务经它提供的服务记在它自己的 fiber 上：它停了服务跟着撤，订阅随之关掉
function kernelTableOn(ctx: Context, hub: RemoteHub): KernelServiceTable {
  return {
    provide: (contract, implementation) => {
      const provided = hub.provide(contract, implementation);
      ctx.effect(() => () => provided.dispose(), `测试服务 ${contract.name}`);
      return provided;
    },
  };
}

async function startTestServices(
  root: Context,
  hub: RemoteHub,
  services: readonly TestServices[],
): Promise<Fiber[]> {
  const fibers: Fiber[] = [];
  for (const service of services) {
    const { fiber } = root.plugin({
      name: service.name,
      inject: [...service.inject],
      apply: (ctx: Context) => service.apply(ctx, kernelTableOn(ctx, hub)),
    }).ctx;
    await fiber.await();
    fibers.push(fiber);
  }
  return fibers;
}

/** 连接要的插件那几样：`welcome` 里的注册表和接口级别、安全模式，`/plugins/` 路由找文件。 */
function pluginReportOf(plugins: PluginService, isSafeMode: boolean): ServerContext['plugins'] {
  return {
    registry: () => plugins.registry(),
    uiGroup: (windowId, clientId) => plugins.uiGroupFor(windowId, clientId),
    files: (id, version, generation) => plugins.registeredFiles(id, version, generation),
    api: PLUGIN_API_LEVELS,
    isSafeMode,
  };
}

/** 下插件包从哪下：主进程交来的根地址和代理；开发版、测试 host 没有，用正式的根地址、直连（也就只清 staging/）。 */
function downloadSourceOf(settings: HostOptions['appUpdate']): PluginStoreStartup['downloads'] {
  if (settings === undefined || 'disabledReason' in settings) {
    return { baseUrl: RELEASE_SITE_URL, proxy: undefined };
  }
  return { baseUrl: settings.context.baseUrl, proxy: settings.proxy };
}

/** 安装包带的插件包：给了种子目录、又有软件认的公钥才有（需求 0268）。 */
function bundledSeedsOf(options: HostOptions, logger: Logger): BundledSeeds | undefined {
  if (options.seedsDirectory === undefined) {
    return undefined;
  }
  const publicKey = pluginPublicKeyOf(options.appUpdate);
  if (publicKey === null) {
    logger.warn('这个软件没有清单公钥，不装安装包带的插件');
    return undefined;
  }
  return new BundledSeeds({
    directory: options.seedsDirectory,
    publicKey,
    pluginApi: { host: PLUGIN_API_LEVELS.host, page: PLUGIN_API_LEVELS.page },
    platform: HOST_PLATFORM,
    logger,
  });
}

/** 核插件包用的公钥：主进程交来的上下文里 `app.json` 的那一把；开发版、测试 host 没有，当没有签名。 */
function pluginPublicKeyOf(settings: HostOptions['appUpdate']): string | null {
  if (settings === undefined || 'disabledReason' in settings) {
    return null;
  }
  return settings.context.indexPublicKey;
}

// 插件仓里的插件加载前要对照的：软件认的公钥、两侧的插件接口级别范围
function storeExpectationOf(options: HostOptions): StoreExpectation {
  return {
    publicKey: pluginPublicKeyOf(options.appUpdate),
    pluginApi: { host: PLUGIN_API_LEVELS.host, page: PLUGIN_API_LEVELS.page },
  };
}

/**
 * 这次要登记的插件（需求 0242）：插件仓里装着、启用的，加上开发入口交来的仓库插件；同 id 的仓库插件顶替插件仓那一份，被顶替的
 * 那份这次不读、不核（设计第 14.4 节 `shadowedBy`，需求 0260）。插件仓里加载前核不过的这次不登记，交给插件服务记着（需求 0260），
 * 日志里也记一条。`pluginStore` 不传是插件仓这次读不出（{@link preparePluginStore}），只有仓库插件。
 */
async function pluginCandidatesOf(
  logger: Logger,
  pluginStore: PluginServiceStore | undefined,
  startup: { readonly options: HostOptions; readonly at: string },
): Promise<{ candidates: PluginCandidate[]; loadProblems: LoadProblem[]; pendingTrash: number }> {
  const { options } = startup;
  const repoPlugins = options.repoPlugins?.candidates ?? [];
  const repoIds = new Set(repoPlugins.map(({ id }) => id));
  const storeRead =
    pluginStore === undefined
      ? { candidates: [], problems: [], pendingTrash: 0 }
      : await readStoreCandidates(
          { ...pluginStore, logger },
          { at: startup.at, shadowed: repoIds },
        );
  for (const { id, version, problem } of storeRead.problems) {
    logger.warn(
      '插件仓里的 %s %s 加载前没核过，这次不登记：%s',
      id,
      version,
      JSON.stringify(problem),
    );
  }
  for (const { directory, message } of options.repoPlugins?.failures ?? []) {
    logger.warn('仓库插件 %s 没构建成，这次不登记：%s', directory, message);
  }
  return {
    candidates: [...storeRead.candidates, ...repoPlugins],
    loadProblems: storeRead.problems,
    pendingTrash: storeRead.pendingTrash,
  };
}

const NO_UPDATES_REASON = '开发版、本机打的包不查更新';

/** 软件更新的检查器（需求 0225）：alpha 通道（开发版、本机打的包）给了上下文也不查，发布的只有 beta 和正式版。 */
async function startUpdateServices(
  root: Context,
  parts: {
    readonly home: string;
    readonly app: AppInfo;
    readonly timers: HostTimers;
    readonly settings: AppUpdateSettings | DisabledAppUpdate | undefined;
  },
): Promise<{ appUpdate: AppUpdateService; releaseIndexFeed: ReleaseIndexFeed | undefined }> {
  const { app, settings } = parts;
  const isChecking = settings !== undefined && app.channel !== 'alpha';
  const logger = root.logger('app-update');
  const selected = isChecking ? settings : { disabledReason: NO_UPDATES_REASON };
  const log = (message: string) => logger.info('%s', message);
  const configured =
    'disabledReason' in selected
      ? selected
      : {
          ...selected,
          feed: new ReleaseIndexFeed({
            source: {
              home: parts.home,
              baseUrl: selected.context.baseUrl,
              publicKey: selected.context.indexPublicKey,
              repository: RELEASE_REPOSITORY,
            },
            proxy: selected.proxy,
            timers: parts.timers,
            log,
          }),
        };
  const releaseIndexFeed = 'feed' in configured ? configured.feed : undefined;
  const appUpdate = new AppUpdateService({
    home: parts.home,
    appVersion: app.version,
    timers: parts.timers,
    log,
    settings: configured,
  });
  await appUpdate.start();
  await releaseIndexFeed?.start();
  return { appUpdate, releaseIndexFeed };
}
