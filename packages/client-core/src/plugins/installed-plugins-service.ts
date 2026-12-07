import {
  apiCompatibilityOf,
  CONTRIBUTION_KINDS,
  DECLARED_CONTRIBUTION_KINDS,
  contributionIdsOf,
  fullVersionOf,
  isPluginServiceName,
  isReservedPluginId,
  parseVersion,
  readPluginManifest,
  type AppInfo,
  type InstalledPlugin,
  type InstalledPlugins,
  type PluginDiagnostic,
  type PluginRole,
  type PluginSelf,
  type PluginState,
} from '@openatelier/sdk';
import { Service, type Context, type Fiber } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import type { PluginActivity, PluginIdentity, PluginRoster } from './plugin-roster.ts';

/** 一个要装的插件从哪来：出厂表、示例表里的一项，或者测试给的。 */
export interface PluginSource {
  readonly id: string;
  readonly role: PluginRole;
  /** `plugin.json` 的原文，由加载器读。 */
  readonly manifest: unknown;
  /** import 插件的前端半，得到它的入口模块。 */
  readonly load: () => Promise<unknown>;
  /** 一开始就停用，等调 `setEnabled` 再起；不写是启用的。 */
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
  module: PluginModule | null;
  phase: Phase;
  isDisabled: boolean;
  fiber: Fiber | null;
  scope: Context | null;
  activity: PluginActivity | null;
}

/** {@link InstalledPluginsService} 的依赖。 */
export interface InstalledPluginsOptions {
  readonly roster: PluginRoster;
  /** 软件的版本和通道：插件的完整版本号用同一个通道和构建信息。 */
  readonly app: AppInfo;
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
  private readonly entries = new Map<string, PluginEntry>();
  private readonly changes = createChangeNotifier();
  private listCache: readonly InstalledPlugin[] | undefined;

  constructor(ctx: Context, options: InstalledPluginsOptions) {
    super(ctx, 'installedPlugins');
    this.home = ctx;
    this.roster = options.roster;
    this.release = { channel: options.app.channel, build: parseVersion(options.app.version).build };
    ctx.effect(
      () => options.roster.subscribe(() => this.handleChange()),
      'installedPlugins.roster',
    );
  }

  /**
   * 装一组插件，等每个都有了结果（起好、失败、不兼容或者在等服务）。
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
   * 停用、启用一个插件：停用时它登记的都撤掉，开着的卡变成占位；启用时从头再起。这一份只给测试钩子用，以后换成经 host
   * 写 `config/plugins.json`（需求 0111）。
   * @throws 没有这个插件时
   */
  async setEnabled(pluginId: string, isEnabled: boolean): Promise<void> {
    const entry = this.requireEntry(pluginId);
    entry.isDisabled = !isEnabled;
    this.handleChange();
    if (isEnabled) {
      await this.start(pluginId);
      return;
    }
    await this.stop(entry);
  }

  list(): readonly InstalledPlugin[] {
    this.listCache ??= [...this.entries.values()]
      .map((entry) => this.describe(entry))
      .toSorted((first, second) => first.id.localeCompare(second.id));
    return this.listCache;
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 哪个插件在清单里声明了这个组件（模型类型 id）；页签找不到组件时外壳用它说「需要插件『…』」。 */
  declaring(componentType: string): InstalledPlugin | undefined {
    return this.list().find((plugin) =>
      contributionIdsOf({ contributes: plugin.declared }, 'components').includes(componentType),
    );
  }

  // 读清单、查兼容：定下来能不能装，不能装的原因记进诊断
  private admit(source: PluginSource): PluginEntry {
    const isDisabled = source.isDisabled ?? false;
    const base = { source, module: null, phase: 'pending' as const, isDisabled };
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
    if (identity === null || entry.isDisabled || entry.fiber !== null) {
      return;
    }
    const module = entry.module ?? (await this.loadModule(entry));
    if (module === null || entry.isDisabled || entry.fiber !== null) {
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
    if (entry.isDisabled) {
      return 'disabled';
    }
    if (entry.phase === 'pending') {
      return 'waiting';
    }
    return entry.phase;
  }

  private describe(entry: PluginEntry): InstalledPlugin {
    const { source, activity } = entry;
    const state = this.stateOf(entry);
    return {
      id: source.id,
      ...this.manifestFieldsOf(entry),
      role: source.role,
      state,
      diagnostics: [
        ...entry.diagnostics,
        ...(activity?.diagnostics ?? []),
        ...this.liveDiagnostics(entry, state),
      ],
      registered: Object.fromEntries(activity?.registered ?? []),
      inject: entry.module?.inject ?? [],
    };
  }

  // 清单读不出来的插件没有显示名、版本和声明：显示名用 id
  private manifestFieldsOf(
    entry: PluginEntry,
  ): Pick<InstalledPlugin, 'name' | 'version' | 'declared' | 'contract'> {
    const { identity } = entry;
    if (identity === null) {
      return { name: entry.source.id, version: '', declared: {} };
    }
    return {
      name: identity.manifest.name,
      version: identity.version,
      contract: identity.manifest.contract,
      declared: identity.manifest.contributes,
    };
  }

  // 这会儿才算得出来的：等的是哪些服务、声明了却没登记的
  private liveDiagnostics(entry: PluginEntry, state: PluginState): PluginDiagnostic[] {
    if (state === 'waiting') {
      return this.missingServices(entry);
    }
    if (state !== 'running' || entry.identity === null) {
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

  private handleChange(): void {
    this.listCache = undefined;
    this.changes.notify();
  }
}
