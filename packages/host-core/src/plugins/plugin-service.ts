import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  extensionCondition,
  type CapabilityReport,
  type PluginActivation,
  type PluginDiagnosticInfo,
  type PluginId,
  type RegistryEntry,
  UI_STEPS,
  type UiGroup,
  type UiRole,
  type UiStep,
} from '@openatelier/protocol';
import type { PluginCaller, PluginSelf } from '@openatelier/sdk';
import {
  ExtensionRegistry,
  mountExtensions,
  type ExtensionRejection,
} from '@openatelier/sdk/extension-registry';
import type { Context, Fiber, Logger } from 'cordis';
import type { HostConfigService } from '../config/host-config.ts';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { SecretStore } from '../secrets/secret-store.ts';
import { HostServices } from '../services/host-services.ts';
import type { HostStateService } from '../state/host-state.ts';
import type { HostTimers } from '../timers.ts';
import {
  HostActivator,
  type ActivationRuntime,
  type ActivationTarget,
  type PageStartReport,
} from './activation/host-activator.ts';
import { pointSharedModulesToHost } from './host-shared-modules.ts';
import { HostLoader, type LoadOutcome } from './loader/host-loader.ts';
import {
  moduleUrlOf,
  storeCandidateOf,
  type LoadProblem,
  type PluginCandidate,
  type StoreExpectation,
} from './plugin-candidates.ts';
import type { InstalledState } from './store/installed-record.ts';
import { HostRegistrar } from './registration/host-registrar.ts';
import type { RepoPluginSource } from './repo-candidate.ts';
import type { BundledSeeds } from './seeds/bundled-seeds.ts';
import type { PluginDataLocators } from './store/disk-effects.ts';
import type { PluginStore } from './store/plugin-store.ts';
import { UiGroups, uiStepOf, type RolePlugin } from './ui-groups.ts';

/** 插件仓（这次读得出时才有）：记试用、起不来要它，系统插件换回上一版时从它读那一版。 */
export interface PluginServiceStore {
  readonly store: PluginStore;
  readonly expectation: StoreExpectation;
  /** 插件的数据在哪：状态机让数据进废纸篓时用。 */
  readonly dataLocators: PluginDataLocators;
  /** 安装包带的插件包（需求 0268）：插件列表的 `bundledVersion`、「装回软件自带的」用；没带是 undefined。 */
  readonly seeds: BundledSeeds | undefined;
}

/** 建插件服务要的东西。 */
interface PluginServiceParts {
  readonly root: Context;
  /** 数据目录：插件的私有目录在它下面。 */
  readonly home: string;
  readonly candidates: readonly PluginCandidate[];
  /** 启动时插件仓里加载前没核过、没登记的（需求 0260）。 */
  readonly loadProblems: readonly LoadProblem[];
  /** 插件仓；这次读不出时没有，只有仓库插件。 */
  readonly store: PluginServiceStore | undefined;
  /** 开发入口交来的仓库插件：重新构建好一代就换上（设计第 12 节）。 */
  readonly repoPlugins?: Pick<RepoPluginSource, 'watch'>;
  /** 安全模式：个人插件一个都不登记，配置不动。 */
  readonly isSafeMode: boolean;
  /** 这个软件要哪些界面角色（种子算的，需求 0279），版本组照它下发。 */
  readonly requiredRoles: readonly UiRole[];
  readonly config: HostConfigService;
  /** 插件在 `shared` 里声明的状态登记在这里。 */
  readonly state: HostStateService;
  /** 后台部分的 `ctx.secrets` 从这里按插件 id 拿。 */
  readonly secrets: SecretStore;
  readonly timers: HostTimers;
  /** host 的服务表：插件提供的服务的门面槽挂在这里（需求 0252）。 */
  readonly hub: RemoteHub;
  /** 这次启动的 `hostEpoch`：由提供方编序号的话题 epoch 要带上它。 */
  readonly hostEpoch: string;
}

interface Installed {
  readonly candidate: PluginCandidate;
  /** 版本目录的地址前缀（原样的和真实路径的）：这里面的模块 import 共享模块拿 host 那一份。 */
  readonly moduleRoots: readonly string[];
  /** 有后台部分的才有。 */
  readonly loader: HostLoader | undefined;
}

const PRIVATE_DIRECTORY_MODE = 0o700;
const DATA_DIRECTORY_NAME = 'data';
const STARTED: LoadOutcome = { kind: 'started' };

// 版本目录不在时（插件仓被人动过）照原样认：import 时它自己就报 load-failed
function realPathOf(directory: string): string {
  return existsSync(directory) ? realpathSync(directory) : directory;
}

function registryEntryOf({
  id,
  kind,
  origin,
  generation,
  manifest,
}: PluginCandidate): RegistryEntry {
  return {
    id,
    version: manifest.version,
    generation,
    kind,
    origin,
    page: {
      parts: manifest.parts,
      registrations: manifest.registrations,
      activation: manifest.activation,
      ...(manifest.requires === undefined ? {} : { requires: manifest.requires }),
      inject: manifest.inject.page,
      imports: manifest.imports.page,
    },
  };
}

/** 插件运行中的一个问题（{@link PluginService.runningProblemOf}）：诊断加上第一次看到它的时刻。 */
export type RunningProblem = PluginDiagnosticInfo & { readonly at: string };

// 往口子里插的一条被拒，写成插件列表的诊断：跟装的时候核出来的同一个码、同一套参数（install-checks.ts）
function rejectedEntryDiagnosticOf({
  point,
  entry,
  rejection,
}: ExtensionRejection): PluginDiagnosticInfo {
  return { code: 'extension-rejected', params: { point, entry, ...rejection } };
}

function sameDiagnostic(problem: RunningProblem, diagnostic: PluginDiagnosticInfo): boolean {
  return (
    JSON.stringify({ code: problem.code, params: problem.params }) === JSON.stringify(diagnostic)
  );
}

/**
 * host 的插件服务（需求 0107、0242、0250）：管这台 host 上登记着哪些插件、各是哪一版哪一代。登记（`HostRegistrar`）不跑代码；
 * 后台部分什么时候起由触发器（`HostActivator`）定：系统插件启动就起，别的等页面要、口子被查。每个插件一个隔离的上下文
 * （里面是它的 ctx 成员），出错只坏它自己；装、更新、停用这些换上、撤掉由插件的操作调进来（需求 0254）；给 `welcome` 和
 * `registry` 话题报注册表。
 */
export class PluginService {
  private readonly parts: PluginServiceParts;
  private readonly logger: Logger;
  private readonly installed = new Map<PluginId, Installed>();
  private readonly registered = new Set<PluginId>();
  /** 每个插件这次运行用到的最大代数：停了再起、换了版本都从它往上加。 */
  private readonly generations = new Map<PluginId, number>();
  private readonly registrar: HostRegistrar;
  private readonly activator: HostActivator;
  private readonly uiGroups: UiGroups;
  private readonly services: HostServices;
  private readonly extensions: ExtensionRegistry;
  private readonly listeners = new Set<(entries: readonly RegistryEntry[]) => void>();
  /** 现在用的这一版加载前没核过的（需求 0260）：只在这次运行里记，每次加载前都会再核，盘上的文件是唯一的真相。 */
  private readonly loadProblemTable = new Map<PluginId, LoadProblem>();
  /**
   * 登记着的插件运行中的问题（需求 0262）：`shared.js` 登记不上、往口子里插的条目被拒。登记一变就按登记现算，`at` 是第一次看到
   * 这个问题的时刻。
   */
  private runningProblemTable = new Map<PluginId, RunningProblem>();
  private readonly problemListeners = new Set<() => void>();
  private readonly activityListeners = new Set<() => void>();
  private reported = '';
  private queue: Promise<void> = Promise.resolve();
  private isStopped = false;
  private stopWatchingRepo: (() => void) | undefined;
  private readonly stopSharing: () => void;

  constructor(parts: PluginServiceParts) {
    this.parts = parts;
    this.logger = parts.root.logger('plugins');
    this.services = new HostServices(parts.hub, {
      hostEpoch: parts.hostEpoch,
      logger: parts.root.logger('services'),
    });
    this.extensions = new ExtensionRegistry({
      side: 'host',
      activatePlugin: (id) => this.activator.activate(id),
      activatePoint: (name) => this.activator.trigger(extensionCondition(name)),
      onRejected: (rejection) => {
        this.logger.warn('往口子里插的一条没登记上：%s', JSON.stringify(rejection));
      },
    });
    for (const candidate of parts.candidates) {
      this.installed.set(candidate.id, this.install(candidate));
    }
    for (const loadProblem of parts.loadProblems) {
      this.loadProblemTable.set(loadProblem.id, loadProblem);
    }
    this.registrar = new HostRegistrar({
      config: parts.config,
      state: parts.state,
      services: this.services,
      extensions: this.extensions,
      logger: this.logger,
    });
    const { store } = parts;
    this.activator = new HostActivator({
      runtime: this.activationRuntime(),
      idsFor: (condition) => this.registrar.idsFor(condition),
      record:
        store === undefined ? undefined : (events) => store.store.apply(events, store.dataLocators),
      timers: parts.timers,
      logger: this.logger,
      isProvenByPage: (id) => this.rolePlugins().some((plugin) => plugin.id === id),
      onPageStarted: () => {
        for (const listener of this.activityListeners) {
          listener();
        }
      },
    });
    this.uiGroups = new UiGroups({
      requiredRoles: parts.requiredRoles,
      rolePlugins: () => this.rolePlugins(),
      stepOf: (id) => this.stepOf(id),
      notePageStart: (report, provesVersion) => this.activator.notePageStart(report, provesVersion),
      newGroupId: () => randomUUID(),
    });
    // 版本目录里的代码（host.js、shared.js 和它们拆出来的块）import 共享模块时拿 host 这一份
    this.stopSharing = pointSharedModulesToHost((url) =>
      [...this.installed.values()].some(({ moduleRoots }) =>
        moduleRoots.some((root) => url.startsWith(root)),
      ),
    );
  }

  /**
   * 登记该登记的，再触发系统插件的后台部分（`startup`），等它们都有了结果（起好、在等服务、起不来）。
   * 单个插件失败不抛。
   */
  async start(): Promise<void> {
    this.stopWatchingRepo = this.parts.repoPlugins?.watch(
      (candidate) => {
        this.replace(candidate).catch((error: unknown) => this.logger.error('%s', String(error)));
      },
      ({ directory, message }) => {
        this.logger.warn('仓库插件 %s 重新构建失败，接着用上一代：%s', directory, message);
      },
    );
    await this.reconcile();
    await this.activator.triggerStartup();
  }

  /**
   * 先把「试用中」删掉写好（设计第 10.6 节第 7 条），再倒着停掉所有后台部分、撤掉登记。
   */
  async stop(): Promise<void> {
    this.stopWatchingRepo?.();
    this.isStopped = true;
    await this.activator.prepareToStop();
    await this.enqueue(async () => {
      for (const { loader } of [...this.installed.values()].toReversed()) {
        await loader?.unload();
      }
      await this.registrar.unregisterAll();
      this.registered.clear();
    });
    this.stopSharing();
  }

  /**
   * 同一个插件换上新的一代（开发版的仓库插件重新构建好了）：停掉旧的、登记新的，注册表推一次新表，页面按新代数重新取。
   * 旧的一代触发过就把新的一代也触发起来。没登记过的 id 当新加的。
   */
  async replace(candidate: PluginCandidate): Promise<void> {
    const wasActivated = this.activator.isActivated(candidate.id);
    await this.enqueue(() => this.swap(candidate));
    await this.reconcile();
    if (wasActivated) {
      await this.activator.activate(candidate.id);
    }
  }

  /**
   * 换上插件仓里这个插件的这一版（装上、更新、退回、启用、重新加载，需求 0254）：按加载前的规矩核过才登记，代数在这次运行里
   * 只往上加（页面按地址缓存模块，同一版停了再起也得换一个）；之前触发过、或者启动就跑的（系统插件）接着起。核不过的撤掉
   * 原来登记着的、回原因。
   * @throws 插件仓这次读不出时（这时不该有装、更新这些操作）；读盘出错时
   */
  async useStoreVersion(
    id: PluginId,
    plugin: Pick<InstalledState['plugins'][string], 'kind' | 'origin'> & {
      readonly version: string;
    },
  ): Promise<{ ok: true } | { ok: false; problem: PluginDiagnosticInfo }> {
    // 开发版里被仓库插件顶替着：插件仓里这份先不加载（设计第 14.4 节 `shadowedBy`），记录照改、跑的还是仓库里那份
    if (this.isShadowedByRepo(id)) {
      return { ok: true };
    }
    const store = this.parts.store;
    if (store === undefined) {
      throw new Error('插件仓这次读不出，不能换上插件仓里的版本');
    }
    const read = await storeCandidateOf(
      { ...store, logger: this.logger },
      {
        id,
        version: plugin.version,
        recordedKind: plugin.kind,
        origin: plugin.origin,
        generation: this.nextGenerationOf(id),
      },
    );
    if (!read.ok) {
      await this.remove(id);
      this.noteLoadProblem(id, {
        id,
        version: plugin.version,
        problem: read.problem,
        at: this.now(),
      });
      return read;
    }
    await this.replace(read.candidate);
    this.noteLoadProblem(id, undefined);
    await this.activator.activateIfStartup(id);
    return { ok: true };
  }

  /**
   * 这个插件现在跑的是开发入口交来的仓库插件（开发版里，同 id 的插件仓那份被它顶替，插件列表写 `shadowed`，需求 0260）。
   */
  isShadowedByRepo(id: PluginId): boolean {
    return this.installed.get(id)?.candidate.origin === 'repo';
  }

  /**
   * 现在用的这一版加载前没核过、没登记的插件（需求 0260，设计第 10.2 节）：启动、换上、启用、重新加载、退回、系统插件换回时
   * 核不过的。插件列表的状态和原因、提示都从这里取；换上成功、撤掉（停用、卸载）时去掉。
   */
  loadProblems(): LoadProblem[] {
    return [...this.loadProblemTable.values()];
  }

  /**
   * 登记着的这个插件运行中的问题（需求 0262）：`shared.js` 登记不上（配置分类、状态声明坏了，或者它本身读不出），或者往口子里
   * 插的条目被拒（设计第 6.1 节，口子换了版本、位置被别人占了这种装好以后才变的）。有几样时取第一样。插件列表的 `problem` 在
   * `installed.json` 的问题、加载前没核过都没有时写它。
   */
  runningProblemOf(id: PluginId): RunningProblem | undefined {
    return this.runningProblemTable.get(id);
  }

  /** {@link loadProblems}、{@link runningProblemOf} 变了就调；回取消的函数。 */
  onProblemsChange(listener: () => void): () => void {
    this.problemListeners.add(listener);
    return () => this.problemListeners.delete(listener);
  }

  /** {@link activationOf} 因为页面报前端起好了而变了就调（需求 0298）；回取消的函数。 */
  onActivityChange(listener: () => void): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  /** 撤掉一个插件（停用、卸载）：停掉在跑的、撤掉登记，注册表推一次。没登记的什么都不做。 */
  remove(id: PluginId): Promise<void> {
    return this.enqueue(() => this.withdraw(id));
  }

  /**
   * 这台主机有没有这个插件提供的能力（插件列表的 `capability`，设计第 5.3 节）：它提供的服务有一个报没有就是没有（带那个原因），
   * 都在线是有；不提供服务、还没起的是 undefined。
   */
  capabilityOf(id: PluginId): CapabilityReport | undefined {
    const services = this.installed.get(id)?.candidate.manifest.registrations.services ?? [];
    const statuses = services.map(({ name }) => this.parts.hub.serviceOf(name)?.status);
    const unavailable = statuses.find((status) => status?.state === 'unavailable');
    if (unavailable?.reason !== undefined) {
      return { available: false, reason: unavailable.reason };
    }
    const isAllOnline =
      statuses.length > 0 && statuses.every((status) => status?.state === 'online');
    return isAllOnline ? { available: true } : undefined;
  }

  /**
   * 后台部分跑没跑（插件列表的 `activation`）：没有后台部分的看前端带起过没有。没登记的是 undefined。
   */
  activationOf(id: PluginId): PluginActivation | undefined {
    const installed = this.installed.get(id);
    if (installed === undefined || !this.registered.has(id)) {
      return undefined;
    }
    const phase = installed.loader?.phase();
    if (phase === 'running') {
      return 'active';
    }
    if (phase === 'starting') {
      return 'starting';
    }
    // 只有前端的：页面报过这一代起好了就在用（需求 0298）
    const isPageOnlyActive = installed.loader === undefined && this.activator.isPageStarted(id);
    return isPageOnlyActive ? 'active' : 'registered';
  }

  /** 页面要一个插件的后台部分（`activate`，设计第 4.2 节）：等它有了结果；没登记、没有后台部分的什么都不做。 */
  activate(id: PluginId): Promise<void> {
    return this.activator.activate(id);
  }

  /**
   * 页面报来这一代前端部分起没起好，经版本组交给触发器记试用、转正、起不来；回这个窗口要不要整页重载（需求 0265）。
   * `windowId` 是报的那个窗口，不是窗口发来的没有。
   */
  notePageStart(report: PageStartReport, windowId: string | undefined): Promise<boolean> {
    return this.uiGroups.noteStart(windowId, report);
  }

  /** 这个窗口这次的界面系统插件版本组（`welcome.uiGroup`，需求 0265）：`clientId` 跟上次一样是重连，回上次的组。 */
  uiGroupFor(windowId: string, clientId: string): Promise<UiGroup> {
    return this.uiGroups.groupFor(windowId, clientId);
  }

  /** 页面报这个窗口的画布画出了第一帧（需求 0265）。 */
  noteFirstFrame(
    windowId: string | undefined,
    frame: {
      readonly groupId: string;
      readonly id: PluginId;
      readonly version: string;
      readonly generation: number;
    },
  ): Promise<void> {
    return this.uiGroups.noteFirstFrame(windowId, frame);
  }

  /** Mac 主进程报这个窗口的画布可疑（需求 0265）：回要不要整页重载。 */
  noteUiSuspect(windowId: string, reason: string): Promise<boolean> {
    return this.uiGroups.noteSuspect(windowId, reason);
  }

  // 担角色的只有系统插件（清单的规矩也这么核，这里再挡一层：个人插件的包不经我们的打包命令）
  private rolePlugins(): RolePlugin[] {
    return [...this.installed.values()].flatMap(({ candidate }) => {
      const role = candidate.manifest.uiRole;
      const isRolePlugin = candidate.kind === 'system' && role !== undefined;
      if (!isRolePlugin || !this.shouldRun(candidate)) {
        return [];
      }
      const { id, generation, manifest } = candidate;
      return [{ id, version: manifest.version, generation, role }];
    });
  }

  // 仓库插件、插件仓读不出时都当现在用的
  private async stepOf(id: PluginId): Promise<UiStep> {
    const store = this.parts.store;
    if (store === undefined) {
      return UI_STEPS.current;
    }
    return uiStepOf((await store.store.read()).state.plugins[id]);
  }

  /** 注册表：这台 host 上登记着的插件（装着、启用、没被安全模式挡住的），按候选的顺序。 */
  registry(): RegistryEntry[] {
    return [...this.installed.values()]
      .filter(({ candidate }) => this.shouldRun(candidate))
      .map(({ candidate }) => registryEntryOf(candidate));
  }

  /** 注册表变了就调 `listener`（带整份新表）；返回取消的函数。 */
  onRegistryChange(listener: (entries: readonly RegistryEntry[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 登记着的这一版插件的版本目录；不是这一版、这一代（或者没登记）是 undefined。`/plugins/` 路由按它回文件。 */
  registeredFiles(
    id: string,
    version: string,
    generation: number,
  ): { directory: string; files: ReadonlySet<string> } | undefined {
    const found = this.installed.get(id)?.candidate;
    const isThisVersion =
      found !== undefined &&
      found.manifest.version === version &&
      found.generation === generation &&
      this.shouldRun(found);
    if (!isThisVersion) {
      return undefined;
    }
    return { directory: found.directory, files: new Set(Object.keys(found.manifest.files)) };
  }

  /** 框架服务识别调用方插件的唯一入口；核心调用返回 undefined，子 fiber 沿用后台部分的归属。 */
  identityOf(fiber: Fiber): PluginCaller | undefined {
    const owner = this.ownerOf(fiber);
    return owner === undefined ? undefined : { id: owner.candidate.id, kind: owner.candidate.kind };
  }

  // 触发器经它认现在登记着的那一代、起后台部分、按状态机换版本或撤掉
  private activationRuntime(): ActivationRuntime {
    return {
      targetOf: (id) => this.targetOf(id),
      load: (id) => this.load(id),
      isRunning: (id, generation) => {
        const installed = this.installed.get(id);
        const isThisGeneration = installed?.candidate.generation === generation;
        return isThisGeneration && installed.loader?.phase() === 'running';
      },
      switchVersion: (id, version) => this.enqueue(() => this.switchVersion(id, version)),
      withdraw: (id) => this.enqueue(() => this.withdraw(id)),
    };
  }

  // 起后台部分；它提供的服务在起的时候报 `starting`，这一次没起来回 `offline`。起到一半被撤下的（`stopped`：换代、停用、
  // host 停止时 unload）不收口：换代时门面槽这会儿在报 updating，收口会把它清掉、短暂变成 offline，等新一代挂上或起不来再收
  private async load(id: PluginId): Promise<LoadOutcome> {
    const loader = this.installed.get(id)?.loader;
    if (loader === undefined) {
      return STARTED;
    }
    this.services.markStarting(id);
    const outcome = await loader.load();
    if (outcome.kind !== 'stopped') {
      this.services.markSettled(id);
    }
    return outcome;
  }

  private targetOf(id: PluginId): ActivationTarget | undefined {
    const installed = this.installed.get(id);
    const isLive = installed !== undefined && !this.isStopped && this.registered.has(id);
    if (!isLive) {
      return undefined;
    }
    const { manifest, generation } = installed.candidate;
    return {
      version: manifest.version,
      generation,
      hasHostPart: installed.loader !== undefined,
    };
  }

  private install(candidate: PluginCandidate): Installed {
    const used = this.generations.get(candidate.id) ?? 0;
    this.generations.set(candidate.id, Math.max(used, candidate.generation));
    // Node 按真实路径给出 import 方的地址（比如 macOS 的 /var 其实是 /private/var），两种写法都认
    const moduleRoots = [candidate.directory, realPathOf(candidate.directory)].map(
      (directory) => pathToFileURL(directory + sep).href,
    );
    if (!candidate.manifest.parts.includes('host')) {
      return { candidate, moduleRoots, loader: undefined };
    }
    const dataDir = join(this.parts.home, DATA_DIRECTORY_NAME, candidate.id);
    const self: PluginSelf = { id: candidate.id, version: candidate.manifest.version, dataDir };
    const scope = this.parts.root
      .isolate('self')
      .isolate('secrets')
      .isolate('services')
      .isolate('extensions');
    scope.provide('self', self);
    scope.provide('secrets', this.parts.secrets.apiFor(candidate.id));
    this.services.mount(scope, candidate.id);
    mountExtensions(scope, this.extensions, () => this.services.pluginOf(candidate.id));
    const loader: HostLoader = new HostLoader({
      id: candidate.id,
      scope,
      // 私有目录在起后台部分之前建好：插件拿到 ctx.self.dataDir 时它就该在
      load: async () => {
        await mkdir(dataDir, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
        return import(moduleUrlOf(candidate, 'host.js'));
      },
      timers: this.parts.timers,
      logger: this.logger,
      onChange: () => {
        this.logger.debug('插件 %s 的后台部分：%s', candidate.id, loader.phase());
      },
      onStarted: () => this.activator.handleStarted(candidate.id, candidate.generation),
      onFailed: (problem) => {
        this.activator
          .handleFailure(candidate.id, problem)
          .catch((error: unknown) => this.logger.error('%s', String(error)));
      },
    });
    return { candidate, moduleRoots, loader };
  }

  // 换上同一个插件的另一代：停掉旧的、撤掉登记，交给调用方按配置重新登记
  private async swap(candidate: PluginCandidate): Promise<void> {
    this.activator.forget(candidate.id);
    const old = this.installed.get(candidate.id);
    // 门面槽留着、报更新中，新一代挂上再回在线：使用方的门面不断（设计第 5.3 节）
    this.services.markUpdating(candidate.id);
    await old?.loader?.unload();
    await this.registrar.unregister(candidate.id, { isSwapping: true });
    this.registered.delete(candidate.id);
    this.installed.set(candidate.id, this.install(candidate));
  }

  // 系统插件起不来、换回插件仓里的上一版：换一个代数登记；那一版核不过就整个撤掉
  private async switchVersion(id: PluginId, version: string): Promise<void> {
    const old = this.installed.get(id)?.candidate;
    const store = this.parts.store;
    if (old === undefined || store === undefined) {
      return;
    }
    const read = await storeCandidateOf(
      { ...store, logger: this.logger },
      {
        id,
        version,
        recordedKind: old.kind,
        origin: old.origin,
        generation: this.nextGenerationOf(id),
      },
    );
    if (!read.ok) {
      this.logger.warn(
        '插件 %s 换回的 %s 核不过，不登记：%s',
        id,
        version,
        JSON.stringify(read.problem),
      );
      await this.withdraw(id);
      this.noteLoadProblem(id, { id, version, problem: read.problem, at: this.now() });
      return;
    }
    await this.swap(read.candidate);
    await this.registerWanted();
  }

  private async withdraw(id: PluginId): Promise<void> {
    this.activator.forget(id);
    await this.installed.get(id)?.loader?.unload();
    await this.registrar.unregister(id);
    this.registered.delete(id);
    this.installed.delete(id);
    this.noteLoadProblem(id, undefined);
    this.notifyRegistryChange();
  }

  private now(): string {
    return new Date(this.parts.timers.now()).toISOString();
  }

  // 记下（或去掉）一个插件加载前没核过；真变了才通知
  private noteLoadProblem(id: PluginId, loadProblem: LoadProblem | undefined): void {
    const before = this.loadProblemTable.get(id);
    if (JSON.stringify(before) === JSON.stringify(loadProblem)) {
      return;
    }
    if (loadProblem === undefined) {
      this.loadProblemTable.delete(id);
    } else {
      this.loadProblemTable.set(id, loadProblem);
    }
    this.notifyProblemsChange();
  }

  // 按现在的登记重算运行中的问题（被拒的条目会因为别的插件登记、撤掉而变）：问题没变的留着原来的时刻；真变了才通知
  private refreshRunningProblems(): void {
    const next = new Map<PluginId, RunningProblem>();
    const rejectionsByPlugin = Map.groupBy(this.extensions.rejections(), ({ plugin }) => plugin);
    for (const id of this.registered) {
      const [rejection] = rejectionsByPlugin.get(id) ?? [];
      const [diagnostic] = [
        ...this.registrar.sharedProblemsOf(id),
        ...(rejection === undefined ? [] : [rejectedEntryDiagnosticOf(rejection)]),
      ];
      if (diagnostic === undefined) {
        continue;
      }
      const before = this.runningProblemTable.get(id);
      const isSame = before !== undefined && sameDiagnostic(before, diagnostic);
      next.set(id, isSame ? before : { ...diagnostic, at: this.now() });
    }
    const isChanged = JSON.stringify([...next]) !== JSON.stringify([...this.runningProblemTable]);
    this.runningProblemTable = next;
    if (isChanged) {
      this.notifyProblemsChange();
    }
  }

  private notifyProblemsChange(): void {
    for (const listener of this.problemListeners) {
      listener();
    }
  }

  // 插件在 apply 里再起的子 fiber 也算它的：往上找到它的后台部分为止，到了根就是核心
  private ownerOf(start: Fiber): Installed | undefined {
    let fiber = start;
    while (fiber.runtime !== null) {
      const current = fiber;
      const owner = [...this.installed.values()].find(
        ({ loader }) => loader?.owns(current) === true,
      );
      if (owner !== undefined) {
        return owner;
      }
      fiber = fiber.parent.fiber;
    }
    return undefined;
  }

  /** 这一类插件这次被安全模式挡着没起：安全模式下只起系统插件（需求 0267）。 */
  isHeldBySafeMode(kind: PluginCandidate['kind']): boolean {
    return this.parts.isSafeMode && kind !== 'system';
  }

  // 停用的插件不在候选里（插件仓只交启用的，需求 0254）；这里只剩安全模式挡着的
  private shouldRun(candidate: PluginCandidate): boolean {
    return !this.isHeldBySafeMode(candidate.kind);
  }

  private nextGenerationOf(id: PluginId): number {
    return (this.generations.get(id) ?? 0) + 1;
  }

  // 一件登记、撤掉、换代的事做完，扩展点登记表再整体核一次（一个个登记时中间那半截不报假的拒法）。一批会跨过 await（等 unload、
  // 等 shared.js 的 import），批没完时读的一方看到的是批开始前的登记；所以登记表的 register、unregister 只能经这个队列调。
  // 批完了登记表才核出拒法，运行中的问题在这时重算（不管这件事成没成，登记可能已经变了）
  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(() =>
      this.extensions.batch(task).finally(() => this.refreshRunningProblems()),
    );
    // 每次调用的错误交给自己的调用方，不挡住后续登记、撤掉。
    this.queue = next.catch(() => undefined);
    return next;
  }

  private reconcile(): Promise<void> {
    return this.enqueue(() => this.registerWanted());
  }

  // 该登记的登记上（代码不跑）；推一次注册表。登记过的一直是该跑的：安全模式一次启动里不变，换上另一代时登记先撤掉了
  private async registerWanted(): Promise<void> {
    if (this.isStopped) {
      return;
    }
    for (const { candidate } of this.installed.values()) {
      const { id } = candidate;
      if (this.registered.has(id)) {
        continue;
      }
      if (this.shouldRun(candidate)) {
        await this.registrar.register(candidate);
        this.registered.add(id);
      } else {
        // 安全模式下换上的这一代是个人插件，不登记：换代时留着的门面槽也撤掉
        this.services.unregister(id);
      }
    }
    this.notifyRegistryChange();
  }

  // 只推真变了的：配置改了别的插件、改回原样都不算
  private notifyRegistryChange(): void {
    const entries = this.registry();
    const text = JSON.stringify(entries);
    if (this.reported === text) {
      return;
    }
    this.reported = text;
    for (const listener of this.listeners) {
      listener(entries);
    }
  }
}
