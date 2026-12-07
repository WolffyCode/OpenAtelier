import { pluginsContract, type HostId, type PluginInfo } from '@openatelier/protocol';
import {
  apiCompatibilityOf,
  CONTRIBUTION_KINDS,
  DECLARED_CONTRIBUTION_KINDS,
  contributionIdsOf,
  fullVersionOf,
  isPluginServiceName,
  isReservedPluginId,
  parseVersion,
  pluginsConfig,
  readPluginManifest,
  type AppInfo,
  type ConfigStore,
  type HostConnections,
  type InstalledPlugin,
  type InstalledPlugins,
  type PluginDiagnostic,
  type PluginRole,
  type PluginSelf,
  type PluginState,
  type ServiceProxy,
} from '@openatelier/sdk';
import { Service, type Context, type Fiber } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import {
  installedPluginOfHost,
  isStoppedByHost,
  mergedDiagnostics,
  mergedStateOf,
} from './plugin-merge.ts';
import type { PluginActivity, PluginIdentity, PluginRoster } from './plugin-roster.ts';

/** 一个要装的插件从哪来：出厂表、示例表里的一项，或者测试给的。 */
export interface PluginSource {
  readonly id: string;
  readonly role: PluginRole;
  /** `plugin.json` 的原文，由加载器读。 */
  readonly manifest: unknown;
  /** import 插件的前端半，得到它的入口模块。 */
  readonly load: () => Promise<unknown>;
  /** 本机 host 还没报告这个插件、配置里也没写停用时，页面自己的默认：一开始停着；不写是启用的。 */
  readonly isDisabled?: boolean;
}

/** 入口模块的形状：只认 `inject` 和 `apply`。 */
interface PluginModule {
  readonly inject: readonly string[];
  readonly apply: (ctx: Context) => unknown;
}

// 插件的 fiber 走到哪一步了：还没起（等服务、在 import）、起好了、apply 抛错、被撤下（服务没了）
type Phase = 'pending' | 'running' | 'failed';

interface PluginEntry {
  readonly source: PluginSource;
  /** 读清单、查兼容时就定下来不装的状态；能装时是 `null`。 */
  readonly rejected: Extract<PluginState, 'failed' | 'incompatible'> | null;
  readonly identity: PluginIdentity | null;
  readonly diagnostics: PluginDiagnostic[];
  /** 本机 host 还没报告它时该不该停着：装的时候读到的启用配置，其次是来源表里写的。 */
  readonly isDisabledByDefault: boolean;
  module: PluginModule | null;
  phase: Phase;
  fiber: Fiber | null;
  scope: Context | null;
  activity: PluginActivity | null;
}

/** {@link InstalledPluginsService} 的依赖。 */
export interface InstalledPluginsOptions {
  readonly roster: PluginRoster;
  /** 软件的版本和通道：插件的完整版本号用同一个通道和构建信息。 */
  readonly app: AppInfo;
  /** 到各台 host 的连接：本机 host 的插件表决定哪些前端半该起、列表怎么合；不给就只看页面自己的默认。 */
  readonly hosts?: HostConnections | undefined;
  /** 配置：装插件之前读 `plugins` 分类里上次留下的启用配置；不给就不读。 */
  readonly config?: ConfigStore | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'then') === 'function'
  );
}

/** @throws 入口模块的形状不对时 */
function moduleOf(raw: unknown): PluginModule {
  const apply: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'apply') : undefined;
  const inject: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'inject') : undefined;
  if (typeof apply !== 'function') {
    throw new TypeError('入口模块要导出 apply 函数');
  }
  const isInjectValid =
    inject === undefined ||
    (Array.isArray(inject) && inject.every((name) => typeof name === 'string'));
  if (!isInjectValid) {
    throw new TypeError('入口模块的 inject 要是服务名的字符串数组');
  }
  const names: readonly string[] = Array.isArray(inject) ? inject.map(String) : [];
  return { inject: names, apply: (ctx) => Reflect.apply(apply, undefined, [ctx]) };
}

function selfOf(identity: PluginIdentity): PluginSelf {
  return {
    id: identity.manifest.id,
    version: identity.version,
    get dataDir(): string {
      throw new Error('前端半没有私有目录：ctx.self.dataDir 只在后台半有');
    },
  };
}

/**
 * 页面的插件加载器，也就是 `ctx.installedPlugins`（需求 0106）：按清单装插件的前端半。每个插件一个外层 fiber，名字是插件
 * id，里面 `isolate('self')` 挂上 `ctx.self`，插件模块装在这个上下文里；身份记进身份表，登记表按它认插件。一个插件
 * 清单写错、跟软件不兼容、import 失败、`apply` 抛错，都只有它不起，别的照常。
 */
export class InstalledPluginsService extends Service implements InstalledPlugins {
  private readonly home: Context;
  private readonly roster: PluginRoster;
  private readonly release: { readonly channel: AppInfo['channel']; readonly build: string | null };
  private readonly hosts: HostConnections | undefined;
  private readonly hostPlugins: ServiceProxy<typeof pluginsContract> | undefined;
  private readonly config: ConfigStore | undefined;
  private readonly entries = new Map<string, PluginEntry>();
  private readonly changes = createChangeNotifier();
  private listCache: readonly InstalledPlugin[] | undefined;
  // 本机 host 的插件表一次次变，前端半的起停排成一队，一个做完再做下一个，每次都按那时的最新表来
  private reconciling: Promise<void> = Promise.resolve();

  constructor(ctx: Context, options: InstalledPluginsOptions) {
    super(ctx, 'installedPlugins');
    this.home = ctx;
    this.roster = options.roster;
    this.release = { channel: options.app.channel, build: parseVersion(options.app.version).build };
    this.hosts = options.hosts;
    this.hostPlugins = options.hosts?.proxy(pluginsContract);
    this.config = options.config;
    ctx.effect(
      () => options.roster.subscribe(() => this.handleChange()),
      'installedPlugins.roster',
    );
    const { hosts } = options;
    if (hosts !== undefined) {
      ctx.effect(() => hosts.subscribe(() => this.handleHostChange()), 'installedPlugins.hosts');
    }
  }

  /**
   * 装一组插件，等每个都有了结果（起好、失败、不兼容、在等服务，或者被停着）。
   * @throws 同一个 id 交了两次时：入口写错了
   */
  async install(sources: readonly PluginSource[]): Promise<void> {
    for (const source of sources) {
      if (this.entries.has(source.id)) {
        throw new Error(`插件 ${source.id} 交给加载器两次`);
      }
      this.entries.set(source.id, this.admit(source));
    }
    this.handleChange();
    await Promise.all(sources.map((source) => this.start(source.id)));
  }

  /**
   * 经本机 host 启用、停用一个插件：host 写 `config/plugins.json` 就返回，页面的前端半随 host 推回来的插件表起停，
   * 这里不改页面自己的状态。
   * @throws 没有连上本机 host 时；host 回的错（不在线、没有这个插件、系统插件不能停用）原样抛出
   */
  async setEnabled(pluginId: string, isEnabled: boolean): Promise<void> {
    const { plugins, hostId } = this.requireLocalHost();
    await plugins.call('setEnabled', { hostId, id: pluginId, enabled: isEnabled });
  }

  /**
   * 重新加载一个插件：host 报了它就让 host 重起后台半，页面有它的前端半就重起前端半。
   * @throws 两边都没有这个插件时；host 回的错（停用着的是 `CONFLICT`）原样抛出
   */
  async reload(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId);
    const isReportedByHost = this.hostReportOf(pluginId) !== null;
    if (entry === undefined && !isReportedByHost) {
      throw new Error(`没有插件 ${pluginId}`);
    }
    if (isReportedByHost) {
      const { plugins, hostId } = this.requireLocalHost();
      await plugins.call('reload', { hostId, id: pluginId });
    }
    if (entry !== undefined) {
      await this.restart(entry);
    }
  }

  list(): readonly InstalledPlugin[] {
    this.listCache ??= this.buildList();
    return this.listCache;
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 等本机 host 的插件表引起的前端半起停都做完；测试等页面稳下来用。 */
  whenReconciled(): Promise<void> {
    return this.reconciling;
  }

  /** 哪个插件在清单里声明了这个组件（模型类型 id）；页签找不到组件时外壳用它说「需要插件『…』」。 */
  declaring(componentType: string): InstalledPlugin | undefined {
    return this.list().find((plugin) =>
      contributionIdsOf({ contributes: plugin.declared }, 'components').includes(componentType),
    );
  }

  // 读清单、查兼容：定下来能不能装，不能装的原因记进诊断
  private admit(source: PluginSource): PluginEntry {
    const isDisabledByDefault = this.isDisabledByDefault(source);
    const base = { source, module: null, phase: 'pending' as const, isDisabledByDefault };
    const parts = { fiber: null, scope: null, activity: null };
    const rejectWith = (
      state: 'failed' | 'incompatible',
      diagnostics: readonly PluginDiagnostic[],
    ): PluginEntry => ({
      ...base,
      ...parts,
      rejected: state,
      identity: null,
      diagnostics: [...diagnostics],
    });
    const reading = readPluginManifest(source.manifest);
    if (!reading.ok) {
      return rejectWith(reading.state, reading.diagnostics);
    }
    const { manifest } = reading;
    if (manifest.id !== source.id) {
      const message = `清单里的 id 是 ${manifest.id}，交给加载器的是 ${source.id}`;
      return rejectWith('failed', [{ code: 'invalid-manifest', params: { field: 'id', message } }]);
    }
    if (source.role === 'third-party' && isReservedPluginId(manifest.id)) {
      return rejectWith('failed', [{ code: 'reserved-namespace', params: { id: manifest.id } }]);
    }
    const incompatibility = apiCompatibilityOf({ required: manifest.engines.api });
    if (incompatibility !== null) {
      return rejectWith('incompatible', [incompatibility]);
    }
    const version = fullVersionOf(manifest.version, this.release);
    const identity: PluginIdentity = { manifest, role: source.role, version };
    return { ...base, ...parts, rejected: null, identity, diagnostics: [...reading.diagnostics] };
  }

  private async start(pluginId: string): Promise<void> {
    const entry = this.requireEntry(pluginId);
    const { identity } = entry;
    if (identity === null || this.isStopped(entry) || entry.fiber !== null) {
      return;
    }
    const module = entry.module ?? (await this.loadModule(entry));
    if (module === null || this.isStopped(entry) || entry.fiber !== null) {
      return;
    }
    const { id } = identity.manifest;
    const started = Promise.withResolvers<Fiber>();
    const fiber = this.home.plugin({
      name: id,
      apply: (outer: Context) => {
        // 身份挂在真的 fiber 上：plugin() 返回的是包了一层 then 的对象，登记表从调用方往上找到的是这个
        entry.activity = this.roster.attach(outer.fiber, identity);
        const scope = outer.isolate('self');
        scope.provide('self', selfOf(identity));
        entry.scope = scope;
        started.resolve(
          scope.plugin({
            name: id,
            inject: [...module.inject],
            apply: (ctx: Context) => this.applyModule(entry, module, ctx),
          }),
        );
      },
    });
    entry.fiber = fiber;
    entry.phase = 'pending';
    this.handleChange();
    await this.settled(fiber, started.promise);
  }

  // 等外层起好、里层的 apply 有了结果（还在等服务的不等）。里层的 Promise 跟着插件的 fiber 走
  private async settled(outer: PromiseLike<Fiber>, inner: Promise<Fiber>): Promise<void> {
    try {
      await outer;
      await inner;
    } catch {
      // 失败已经记在条目上（markFailed），cordis 也记了错误日志；一个插件起不来不影响别的，不往外抛
    }
  }

  private async loadModule(entry: PluginEntry): Promise<PluginModule | null> {
    try {
      entry.module = moduleOf(await entry.source.load());
      return entry.module;
    } catch (error) {
      entry.phase = 'failed';
      entry.diagnostics.push({ code: 'load-failed', params: { message: messageOf(error) } });
      this.home.logger('plugins').error(`插件 ${entry.source.id} 的代码没加载上`, error);
      this.handleChange();
      return null;
    }
  }

  // 包一层 apply：知道它起好了、抛错了、被撤下了（服务没了），插件自己的 apply 照原样跑
  private applyModule(entry: PluginEntry, module: PluginModule, ctx: Context): unknown {
    ctx.effect(() => () => this.markStopped(entry), 'installedPlugins.phase');
    let result: unknown;
    try {
      result = module.apply(ctx);
    } catch (error) {
      this.markFailed(entry, error);
      throw error;
    }
    if (!isPromiseLike(result)) {
      this.markRunning(entry);
      return result;
    }
    return Promise.resolve(result).then(
      (value) => {
        this.markRunning(entry);
        return value;
      },
      (error: unknown) => {
        this.markFailed(entry, error);
        throw error;
      },
    );
  }

  private markRunning(entry: PluginEntry): void {
    entry.phase = 'running';
    this.handleChange();
  }

  private markFailed(entry: PluginEntry, error: unknown): void {
    entry.phase = 'failed';
    entry.diagnostics.push({ code: 'apply-failed', params: { message: messageOf(error) } });
    this.handleChange();
  }

  // 撤下来以后回到等服务；apply 失败以后 cordis 也会撤，那时保留「失败」
  private markStopped(entry: PluginEntry): void {
    if (entry.phase === 'running') {
      entry.phase = 'pending';
      this.handleChange();
    }
  }

  private async stop(entry: PluginEntry): Promise<void> {
    const { fiber } = entry;
    entry.fiber = null;
    entry.scope = null;
    entry.activity = null;
    entry.phase = 'pending';
    this.removeStartFailures(entry);
    this.handleChange();
    await fiber?.dispose();
  }

  // 重起时上一次 import、apply 的失败不再算数
  private removeStartFailures(entry: PluginEntry): void {
    const kept = entry.diagnostics.filter(
      (diagnostic) => diagnostic.code !== 'apply-failed' && diagnostic.code !== 'load-failed',
    );
    entry.diagnostics.splice(0, entry.diagnostics.length, ...kept);
  }

  private stateOf(entry: PluginEntry): PluginState {
    if (entry.rejected !== null) {
      return entry.rejected;
    }
    if (this.isStopped(entry)) {
      return 'disabled';
    }
    if (entry.phase === 'pending') {
      return 'waiting';
    }
    return entry.phase;
  }

  // 页面装着的插件：页面这边的事实，加上本机 host 对它的报告
  private describe(entry: PluginEntry): InstalledPlugin {
    const { source, activity } = entry;
    const clientState = this.stateOf(entry);
    const host = this.hostReportOf(source.id);
    return {
      id: source.id,
      ...this.manifestFieldsOf(entry),
      role: source.role,
      state: mergedStateOf(clientState, host?.state ?? null),
      clientState,
      host,
      diagnostics: mergedDiagnostics(
        this.clientDiagnosticsOf(entry, clientState),
        host?.diagnostics ?? [],
      ),
      registered: Object.fromEntries(activity?.registered ?? []),
      inject: entry.module?.inject ?? [],
    };
  }

  // 页面这边记的诊断：读清单、起插件时记的，登记表核对时记的，加上这会儿才算得出来的
  private clientDiagnosticsOf(entry: PluginEntry, clientState: PluginState): PluginDiagnostic[] {
    return [
      ...entry.diagnostics,
      ...(entry.activity?.diagnostics ?? []),
      ...this.liveDiagnostics(entry, clientState),
    ];
  }

  // 页面装着的，加上只有本机 host 报的（比如只有后台半的）
  private buildList(): readonly InstalledPlugin[] {
    const installed = [...this.entries.values()].map((entry) => this.describe(entry));
    const hostOnly = (this.hosts?.local()?.plugins ?? [])
      .filter((report) => !this.entries.has(report.id))
      .map(installedPluginOfHost);
    return [...installed, ...hostOnly].toSorted((first, second) =>
      first.id.localeCompare(second.id),
    );
  }

  // 清单读不出来的插件没有显示名、版本和声明：显示名用 id
  private manifestFieldsOf(
    entry: PluginEntry,
  ): Pick<InstalledPlugin, 'name' | 'version' | 'declared' | 'contract' | 'requiredApi' | 'icon'> {
    const { identity } = entry;
    if (identity === null) {
      return { name: entry.source.id, version: '', declared: {} };
    }
    return {
      name: identity.manifest.name,
      version: identity.version,
      contract: identity.manifest.contract,
      requiredApi: identity.manifest.engines.api,
      icon: identity.manifest.icon,
      declared: identity.manifest.contributes,
    };
  }

  // 这会儿才算得出来的：等的是哪些服务、声明了却没登记的
  private liveDiagnostics(entry: PluginEntry, clientState: PluginState): PluginDiagnostic[] {
    if (clientState === 'waiting') {
      return this.missingServices(entry);
    }
    if (clientState !== 'running' || entry.identity === null) {
      return [];
    }
    const { manifest } = entry.identity;
    return DECLARED_CONTRIBUTION_KINDS.flatMap((kindName) => {
      const registered = entry.activity?.registered.get(kindName) ?? [];
      const { key } = CONTRIBUTION_KINDS[kindName];
      return contributionIdsOf(manifest, kindName)
        .filter((id) => !registered.includes(id))
        .map((id) => ({ code: 'declared-not-registered', params: { kind: kindName, [key]: id } }));
    });
  }

  private missingServices(entry: PluginEntry): PluginDiagnostic[] {
    const { module, scope } = entry;
    if (module === null || scope === null) {
      return [];
    }
    const unknown = module.inject.filter((name) => !isPluginServiceName(name));
    const absent = module.inject.filter(
      (name) => isPluginServiceName(name) && scope.get(name) === undefined,
    );
    const diagnostics: PluginDiagnostic[] = unknown.map((service) => ({
      code: 'missing-service',
      params: { service },
    }));
    if (absent.length > 0) {
      diagnostics.push({ code: 'waiting-for-service', params: { services: absent.join(',') } });
    }
    return diagnostics;
  }

  private requireEntry(pluginId: string): PluginEntry {
    const entry = this.entries.get(pluginId);
    if (entry === undefined) {
      throw new Error(`没有插件 ${pluginId}`);
    }
    return entry;
  }

  // 装的时候本机 host 的报告多半还没到：先看上次留在本地的启用配置，没写再看来源表里页面自己的默认
  private isDisabledByDefault(source: PluginSource): boolean {
    const configured = this.config?.get(pluginsConfig).plugins[source.id]?.enabled;
    return configured === false || source.isDisabled === true;
  }

  // 现在该不该停着：系统插件不会停；本机 host 报了这个插件就看 host 的，没报用页面的默认
  private isStopped(entry: PluginEntry): boolean {
    if (entry.source.role === 'system') {
      return false;
    }
    const report = this.hostReportOf(entry.source.id);
    return report === null ? entry.isDisabledByDefault : isStoppedByHost(report.state);
  }

  /** 本机 host 对这个插件的原样报告；没有本机 host、host 没报插件表、没报这个插件时是 `null`。 */
  private hostReportOf(pluginId: string): PluginInfo | null {
    const plugins = this.hosts?.local()?.plugins ?? null;
    return plugins?.find((plugin) => plugin.id === pluginId) ?? null;
  }

  private requireLocalHost(): {
    readonly plugins: ServiceProxy<typeof pluginsContract>;
    readonly hostId: HostId;
  } {
    const hostId = this.hosts?.local()?.hostId ?? null;
    if (this.hostPlugins === undefined || hostId === null) {
      throw new Error('没有连上本机 host：启用、停用、重新加载都要经它');
    }
    return { plugins: this.hostPlugins, hostId };
  }

  private async restart(entry: PluginEntry): Promise<void> {
    await this.stop(entry);
    await this.start(entry.source.id);
  }

  // 本机 host 的插件表变了：列表跟着变，前端半该停的停、该起的起
  private handleHostChange(): void {
    this.handleChange();
    this.reconciling = this.reconciling
      .then(() => this.reconcile())
      .catch((error: unknown) =>
        this.home.logger('plugins').error('按本机 host 的插件表起停前端半时出错', error),
      );
  }

  // 载入失败的（`failed` 且没有 fiber）不在这里重试：每次 host 推一下都重新 import 一遍没有意义，等「重新加载」
  private async reconcile(): Promise<void> {
    for (const entry of this.entries.values()) {
      const isStopped = this.isStopped(entry);
      const isRunnable = entry.fiber === null && entry.phase !== 'failed';
      if (isStopped && entry.fiber !== null) {
        await this.stop(entry);
      } else if (!isStopped && isRunnable) {
        await this.start(entry.source.id);
      }
    }
  }

  private handleChange(): void {
    this.listCache = undefined;
    this.changes.notify();
  }
}
