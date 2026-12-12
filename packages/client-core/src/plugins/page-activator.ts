import {
  PLUGIN_PAGE_FILES,
  pluginsContract,
  STARTUP_CONDITION,
  type HostId,
  type PluginId,
  type RegistryEntry,
} from '@openatelier/protocol';
import type { ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import type { Context } from 'cordis';
import type { PageLoader, PageLoadOutcome, PageLoadTarget } from './page-loader.ts';
import { pluginFilesBase, pluginFileUrl } from './plugin-files-base.ts';
import {
  isSameGeneration,
  rulePluginOf,
  type PluginTable,
  type TableEntry,
} from './plugin-table.ts';

/**
 * 测试构建编进页面的一个夹具插件（需求 0242，主对话定的出入：删的是出厂表，测试构建的夹具表留着、改成第 2 版）：注册表的
 * 一条照它的第 2 版源清单拼，代码由构建按包名 import；登记、触发跟注册表里的同一条，只是模块不按地址取。
 */
export interface BuiltInPlugin {
  readonly entry: RegistryEntry;
  readonly load: () => Promise<unknown>;
}

/** {@link PageActivator} 要的东西。 */
export interface PageActivatorOptions {
  readonly pluginTable: PluginTable;
  readonly loader: PageLoader;
  /** 页面侧的扩展点登记表：跟着插件表登记口子和条目（需求 0252）。 */
  readonly extensions: ExtensionRegistry;
  /** 页面的源（`location.origin`）：前端部分一律同源取（方案第 2.10 节）。 */
  readonly origin: string;
  /** 测试构建编进页面的夹具插件（只有 mode=test 的构建有，别的构建不给）。 */
  readonly builtIn?: readonly BuiltInPlugin[];
  /** 一个插件这一次起出了结果（作废的不算）：界面系统插件的版本组按它定要不要整页重载（需求 0265）。 */
  readonly onOutcome?: (entry: RegistryEntry, outcome: PageLoadOutcome) => void;
  /**
   * 注册表里一个这个窗口起过的插件换了版本或代数（需求 0269）：回真是界面系统插件版本组里的，旧的照跑、这个窗口里不再起新的，
   * 由回调提示或整页重载；回假照旧停旧起新（官方插件的卡在页里热换）。
   */
  readonly onReplaced?: (running: RegistryEntry, next: RegistryEntry) => boolean;
}

/** 起一个插件前端部分的一次：起的是注册表里哪一代，什么时候有结果。 */
interface Activation {
  readonly entry: RegistryEntry;
  readonly done: Promise<void>;
}

const PAGE_PART = 'page';
const HOST_PART = 'host';

/**
 * 页面这一侧的触发器（需求 0250、0255、0265，方案第 1.1 节的 `PageActivator`，设计第 4 节）：系统插件页面一起来就起；跟着提供这个页面的本机 host 的注册表
 * （开场是 `welcome.plugins`，之后是 `registry` 话题）和测试构建的夹具表，交给插件表登记（代码不跑）；条件来了才叫加载器起
 * 插件的前端部分。同一个插件同时只起一次，起过的不再起，直到注册表撤掉它、换了版本或代数；取不到的等本机 host 重连上再取。
 * 前端部分触发时插件有后台部分，先请主机把它带起来（`activate`），有了结果再起前端部分。请哪几台主机由叫的一方定：页签要组件
 * 只请页签对着的那台，没记主机的一台不请；口子按条目、按名字叫醒的请所有列着它后台部分的（读方在哪台由口子自己定，多主机
 * 那一版再定叫哪台）。每一步记进插件表，页签按它画占位。
 */
export class PageActivator {
  private readonly home: Context;
  private readonly options: PageActivatorOptions;
  private readonly activations = new Map<PluginId, Activation>();
  // 换了版本也照跑旧的那几个（需求 0269，界面系统插件）：这个窗口里不再起它们，重新载入界面以后才换
  private readonly keptRunning = new Set<PluginId>();
  // 请过哪台主机带起哪个插件的后台部分（键是主机加插件）：host 那边同一个插件只起一次，这里只省掉重复的请求。连接一变就清，
  // host 重起过的要再请
  private readonly hostRequests = new Map<string, Promise<void>>();
  // 取不到的插件和当时要请的主机：本机 host 再连上时再取（设计第 10.6 节「取文件失败不算起不来」）
  private readonly retryOnReconnect = new Map<PluginId, readonly HostId[] | undefined>();
  /** 登记进扩展点登记表的插件，和登记时的那一份（序列化了比，没变的不重登）。 */
  private readonly extensionOwners = new Map<PluginId, string>();
  // 每个插件的后台部分在哪几台连着的 host 上：按各台 host 的注册表认（测试构建编进页面的夹具自己那一条只写前端部分；
  // 别的 host 只提供后台部分、不往页面登记，设计第 18 节）；只算在线的
  private hostPartsOf: ReadonlyMap<PluginId, readonly HostId[]> = new Map();
  // 注册表一次次变，登记、停掉排成一队，一个做完再做下一个，每次都按那时的最新表来
  private syncing: Promise<void> = Promise.resolve();
  // ctx.hosts 就位、订上它的变化那一刻：inject 的回调在微任务里才跑，那之前登记还没开始
  private readonly watching = Promise.withResolvers<void>();

  constructor(ctx: Context, options: PageActivatorOptions) {
    this.home = ctx;
    this.options = options;
    // 外壳要画的组件没挂上（插件表转来的）
    ctx.effect(
      () =>
        options.pluginTable.onRequest((condition, hostIds) => {
          this.trigger(condition, hostIds).catch((error: unknown) =>
            this.home.logger('plugins').error(`触发 ${condition} 时出错`, error),
          );
        }),
      'plugins.requests',
    );
    ctx.inject(['hosts'], (scope) => {
      scope.effect(() => scope.hosts.subscribe(() => this.handleHostChange()), 'plugins.registry');
      this.handleHostChange();
      this.watching.resolve();
    });
  }

  /**
   * 触发认这个条件的插件，等它们都有了结果；起不来、取不到都不抛。`hostIds` 是请哪几台主机带起后台部分，不给就请所有列着它
   * 后台部分的。
   */
  trigger(condition: string, hostIds?: readonly HostId[]): Promise<void> {
    const ids = this.options.pluginTable.idsFor(condition);
    return Promise.all(ids.map((id) => this.activate(id, hostIds))).then(() => undefined);
  }

  /** 等订上 `ctx.hosts`、注册表引起的登记和停掉、进行中的触发都做完；测试等页面稳下来用。 */
  async whenSettled(): Promise<void> {
    await this.watching.promise;
    await this.syncing;
    await Promise.all([...this.activations.values()].map(({ done }) => done));
  }

  /**
   * 触发一个插件的前端部分（口子按条目只叫醒一个时用，K6）：没登记的什么都不做；在起的等同一个结果；起过的马上回。
   * `hostIds` 同 {@link PageActivator.trigger}：前端部分起过了，这次要的主机还没请过的照样请。
   */
  activate(id: PluginId, hostIds?: readonly HostId[]): Promise<void> {
    const target = this.targetOf(id);
    const existing = this.activations.get(id);
    if (target === undefined || this.keptRunning.has(id)) {
      return existing?.done ?? Promise.resolve();
    }
    const hostParts = this.requestHostParts(id, hostIds);
    // 注册表换了代、插件表一变就有页签来要：旧那一代的那一次还没被清掉，不算数，起新一代
    if (existing !== undefined && isSameGeneration(existing.entry, target.entry)) {
      return Promise.all([existing.done, hostParts]).then(() => undefined);
    }
    // 旧那一代还在起的那一次马上作废：新一代要等主机带起后台部分才 load，这期间旧代码不能先起来画一下
    if (existing !== undefined) {
      this.options.loader.cancel(id);
    }
    this.retryOnReconnect.delete(id);
    const done: Promise<void> = hostParts
      .then(() => this.load(target))
      .then((outcome) => {
        // 又起了一次、换了代：不是这一次的结果不记
        if (this.activations.get(id)?.done === done) {
          this.settle(id, { outcome, hostIds });
          this.options.onOutcome?.(target.entry, outcome);
        }
      });
    this.activations.set(id, { entry: target.entry, done });
    // 先记下这一次再通知：订插件表的一方在通知里又要它时，拿到的是这一次，不再起一次
    this.options.pluginTable.setPageStatus(id, { phase: 'starting' });
    return done;
  }

  private async load(target: PageLoadTarget): Promise<PageLoadOutcome> {
    // 等主机的时候注册表可能换了代、撤了它：作废的这一次不起
    if (!this.isRegisteredGeneration(target.entry)) {
      return 'superseded';
    }
    return this.options.loader.load(target);
  }

  private settle(
    id: PluginId,
    run: { readonly outcome: PageLoadOutcome; readonly hostIds: readonly HostId[] | undefined },
  ): void {
    const { pluginTable } = this.options;
    const { outcome } = run;
    if (outcome === 'superseded') {
      return;
    }
    if (outcome === 'started') {
      pluginTable.setPageStatus(id, { phase: 'started' });
      return;
    }
    if (outcome === 'unreachable') {
      // 取不到只在这个窗口算：忘掉这次，本机 host 再连上时再取
      this.activations.delete(id);
      this.retryOnReconnect.set(id, run.hostIds);
      pluginTable.setPageStatus(id, { phase: 'unreachable' });
      return;
    }
    pluginTable.setPageStatus(id, { phase: 'failed', diagnostic: outcome.failed });
  }

  // 列着这个插件后台部分的在线主机里，叫的一方要的那几台（不给就全部），每台请一次
  private requestHostParts(id: PluginId, hostIds: readonly HostId[] | undefined): Promise<void> {
    const listed = this.hostPartsOf.get(id) ?? [];
    const chosen = hostIds === undefined ? listed : listed.filter((each) => hostIds.includes(each));
    const requests = chosen.map((hostId) => {
      const key = JSON.stringify([hostId, id]);
      const existing = this.hostRequests.get(key);
      if (existing !== undefined) {
        return existing;
      }
      const request = this.activateHostPart(hostId, id);
      this.hostRequests.set(key, request);
      return request;
    });
    return Promise.all(requests).then(() => undefined);
  }

  // 换了版本、还登记着的：问版本组要不要照跑旧的；问过一次就记下，之后注册表再变也不再问
  private keepsRunning(running: RegistryEntry): boolean {
    if (this.keptRunning.has(running.id)) {
      return true;
    }
    const next = this.options.pluginTable.entryOf(running.id)?.entry;
    if (next === undefined || this.options.onReplaced?.(running, next) !== true) {
      return false;
    }
    this.keptRunning.add(running.id);
    return true;
  }

  private isRegisteredGeneration(entry: RegistryEntry): boolean {
    const current = this.options.pluginTable.entryOf(entry.id)?.entry;
    return current !== undefined && isSameGeneration(current, entry);
  }

  // 后台部分在 host 上只有一份，host 那边同一个插件只起一次。等它有了结果再起前端部分：前端部分一起来就要跟它说话
  // （设计第 4.2 节）；起不来、请不到也照样起前端部分，由它自己显示连不上
  private async activateHostPart(hostId: HostId, id: PluginId): Promise<void> {
    const hosts = this.home.get('hosts');
    try {
      await hosts?.proxy(pluginsContract).call('activate', { hostId, id });
    } catch (error) {
      this.home.logger('plugins').warn(`插件 ${id} 的后台部分没请 host 带起来`, error);
    }
  }

  private targetOf(id: PluginId): PageLoadTarget | undefined {
    const tableEntry = this.options.pluginTable.entryOf(id);
    if (tableEntry === undefined) {
      return undefined;
    }
    const builtIn = this.options.builtIn?.find((plugin) => plugin.entry.id === id);
    if (builtIn !== undefined) {
      return { ...tableEntry, entryModule: { load: builtIn.load } };
    }
    const { hostId, entry } = tableEntry;
    if (hostId === null) {
      return undefined;
    }
    // 本机 host 是哪台照实交：别的 host 的条目这一版不取前端部分（设计第 10.5 节），口子就在 pluginFilesBase 那一处
    const localHostId = this.home.get('hosts')?.local()?.hostId ?? null;
    const base = pluginFilesBase(hostId, { origin: this.options.origin, localHostId });
    if (base === undefined) {
      return undefined;
    }
    const hasStyle = entry.page.parts.includes('style');
    return {
      ...tableEntry,
      entryModule: {
        url: pluginFileUrl(base, entry, PLUGIN_PAGE_FILES.page),
        styleUrl: hasStyle ? pluginFileUrl(base, entry, PLUGIN_PAGE_FILES.style) : undefined,
      },
    };
  }

  private handleHostChange(): void {
    this.syncing = this.syncing
      .then(() => this.sync())
      .then(() => this.retryUnreachable())
      .then(() => this.startSystemPlugins())
      .catch((error: unknown) =>
        this.home.logger('plugins').error('按本机 host 的注册表登记前端部分时出错', error),
      );
  }

  // 系统插件的前端部分页面一起来就起（`startup`，需求 0265），并行起、各等各的 10 秒。不等它们起完：登记、停掉排成的那一队不能被
  // 起插件卡住；起过的再触发马上回
  private startSystemPlugins(): void {
    this.trigger(STARTUP_CONDITION).catch((error: unknown) =>
      this.home.logger('plugins').error('起系统插件的前端部分时出错', error),
    );
  }

  // 本机 host 在线了：取不到的那几个再取一次（还取不到的记回去，等下次连接变）
  private retryUnreachable(): void {
    const isLocalOnline = this.home.get('hosts')?.local()?.state === 'online';
    if (!isLocalOnline) {
      return;
    }
    const pending = [...this.retryOnReconnect];
    this.retryOnReconnect.clear();
    for (const [id, hostIds] of pending) {
      this.activate(id, hostIds).catch((error: unknown) =>
        this.home.logger('plugins').error(`重连后再取插件 ${id} 时出错`, error),
      );
    }
  }

  private hostPartsOnConnectedHosts(): Map<PluginId, HostId[]> {
    const hostParts = new Map<PluginId, HostId[]>();
    for (const { hostId, plugins, state } of this.home.get('hosts')?.list() ?? []) {
      // 只问在线的：断线、重连中的连接还留着上次的注册表，问它要排队等到连上（最多 60 秒），前端部分跟着干等
      if (hostId === null || state !== 'online') {
        continue;
      }
      const withHostPart = (plugins ?? []).filter((entry) => entry.page.parts.includes(HOST_PART));
      for (const { id } of withHostPart) {
        hostParts.set(id, [...(hostParts.get(id) ?? []), hostId]);
      }
    }
    return hostParts;
  }

  // 本机 host 注册表里有前端部分的，加上夹具：交给插件表登记；撤掉、换了版本或代数的停掉在跑的那一代
  private async sync(): Promise<void> {
    const local = this.home.get('hosts')?.local();
    const hostId = local?.hostId ?? null;
    const builtIn: TableEntry[] = (this.options.builtIn ?? []).map(({ entry }) => ({
      entry,
      hostId,
    }));
    this.hostPartsOf = this.hostPartsOnConnectedHosts();
    this.hostRequests.clear();
    const registered: TableEntry[] = (local?.plugins ?? [])
      .filter((entry) => entry.page.parts.includes(PAGE_PART))
      .map((entry) => ({ entry, hostId }));
    const entries = [...builtIn, ...registered];
    const stale = this.options.pluginTable.apply(entries);
    this.syncExtensions(entries);
    for (const id of stale) {
      await this.stopStale(id);
    }
  }

  // 撤掉、换了版本或代数的一个：停掉在跑的那一代；界面系统插件换了版本的照跑旧的（需求 0269）
  private async stopStale(id: PluginId): Promise<void> {
    this.retryOnReconnect.delete(id);
    // 插件表一换就有页签请了新一代：旧那一次它已经作废了，旧的那一代等它起的时候自己停掉，这里再停会把它作废
    const current = this.activations.get(id);
    const isNewerStarting = current !== undefined && this.isRegisteredGeneration(current.entry);
    if (isNewerStarting || (current !== undefined && this.keepsRunning(current.entry))) {
      return;
    }
    this.activations.delete(id);
    await this.options.loader.unload(id);
  }

  // 口子和条目的静态部分跟着插件表登记：没了的撤掉，变了的（换了代、换了种类）重登，一批做完登记表再整体核一次。
  // 连接每变一次都会走到这里，没变的不重登，免得每次都整表重核、通知读的一方
  private syncExtensions(entries: readonly TableEntry[]): void {
    const { extensions } = this.options;
    const present = new Set(entries.map(({ entry }) => entry.id));
    extensions.batch(() => {
      for (const id of this.extensionOwners.keys()) {
        if (!present.has(id)) {
          extensions.unregister(id);
          this.extensionOwners.delete(id);
        }
      }
      for (const { entry } of entries) {
        const plugin = { ...rulePluginOf(entry), registrations: entry.page.registrations };
        const registered = JSON.stringify(plugin);
        if (this.extensionOwners.get(entry.id) === registered) {
          continue;
        }
        extensions.register(plugin);
        this.extensionOwners.set(entry.id, registered);
      }
    });
  }
}
