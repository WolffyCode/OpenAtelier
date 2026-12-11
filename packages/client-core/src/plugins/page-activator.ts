import {
  pluginsContract,
  type HostId,
  type PluginId,
  type RegistryEntry,
} from '@openatelier/protocol';
import type { ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import type { Context } from 'cordis';
import type { PageLoader, PageLoadOutcome, PageLoadTarget } from './page-loader.ts';
import { pluginFilesBase, pluginFileUrl } from './plugin-files-base.ts';
import { rulePluginOf, type PluginTable, type TableEntry } from './plugin-table.ts';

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
}

const PAGE_FILE = 'page.js';
const PAGE_PART = 'page';
const HOST_PART = 'host';

/**
 * 页面这一侧的触发器（需求 0250，方案第 1.1 节的 `PageActivator`，设计第 4 节）：跟着提供这个页面的本机 host 的注册表
 * （开场是 `welcome.plugins`，之后是 `registry` 话题）和测试构建的夹具表，交给插件表登记（代码不跑）；条件来了才叫加载器起
 * 插件的前端部分。同一个插件同时只起一次，起过的不再起，直到注册表撤掉它、换了版本或代数；取不到的下次触发再取。前端部分
 * 触发时插件有后台部分，先请 host 把它带起来（`activate`），有了结果再起前端部分。
 */
export class PageActivator {
  private readonly home: Context;
  private readonly options: PageActivatorOptions;
  private readonly activations = new Map<PluginId, Promise<void>>();
  /** 登记进扩展点登记表的插件，和登记时的那一份（序列化了比，没变的不重登）。 */
  private readonly extensionOwners = new Map<PluginId, string>();
  // 每个插件的后台部分在哪几台连着的 host 上：按各台 host 的注册表认（测试构建编进页面的夹具自己那一条只写前端部分；
  // 别的 host 只提供后台部分、不往页面登记，设计第 18 节）；只算在线的。过渡做法：触发时这几台都叫醒，多主机下会多起；K7 页签带上
  // hostId 以后收窄成只叫页签所在的那台（需求 0250「已定的默认」）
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
        options.pluginTable.onRequest((condition) => {
          this.trigger(condition).catch((error: unknown) =>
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

  /** 触发认这个条件的插件，等它们都有了结果；起不来、取不到都不抛。 */
  trigger(condition: string): Promise<void> {
    const ids = this.options.pluginTable.idsFor(condition);
    return Promise.all(ids.map((id) => this.activate(id))).then(() => undefined);
  }

  /** 等订上 `ctx.hosts`、注册表引起的登记和停掉、进行中的触发都做完；测试等页面稳下来用。 */
  async whenSettled(): Promise<void> {
    await this.watching.promise;
    await this.syncing;
    await Promise.all(this.activations.values());
  }

  /**
   * 触发一个插件的前端部分（口子按条目只叫醒一个时用，K6）：没登记的什么都不做；在起的等同一个结果；起过的马上回。
   */
  activate(id: PluginId): Promise<void> {
    const existing = this.activations.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const target = this.targetOf(id);
    if (target === undefined) {
      return Promise.resolve();
    }
    const activation: Promise<void> = this.run(target).then((outcome) => {
      // 取不到只在这个窗口算：忘掉这次，下次触发（重连后）再取。换代以后这一条可能已经是新一代的，不是这一次就不动
      if (outcome === 'unreachable' && this.activations.get(id) === activation) {
        this.activations.delete(id);
      }
    });
    this.activations.set(id, activation);
    return activation;
  }

  private async run(target: PageLoadTarget): Promise<PageLoadOutcome | 'stale'> {
    const { entry } = target;
    const hostIds = this.hostPartsOf.get(entry.id) ?? [];
    await Promise.all(hostIds.map((hostId) => this.activateHostPart(hostId, entry.id)));
    // 等 host 的时候注册表可能换了代、撤了它：作废的这一次不起
    if (!this.isRegisteredGeneration(entry)) {
      return 'stale';
    }
    return this.options.loader.load(target);
  }

  private isRegisteredGeneration(entry: RegistryEntry): boolean {
    const current = this.options.pluginTable.entryOf(entry.id)?.entry;
    return current?.version === entry.version && current.generation === entry.generation;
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
    const base = pluginFilesBase(hostId, { origin: this.options.origin, localHostId: hostId });
    if (base === undefined) {
      return undefined;
    }
    return { ...tableEntry, entryModule: { url: pluginFileUrl(base, entry, PAGE_FILE) } };
  }

  private handleHostChange(): void {
    this.syncing = this.syncing
      .then(() => this.sync())
      .catch((error: unknown) =>
        this.home.logger('plugins').error('按本机 host 的注册表登记前端部分时出错', error),
      );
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
    const registered: TableEntry[] = (local?.plugins ?? [])
      .filter((entry) => entry.page.parts.includes(PAGE_PART))
      .map((entry) => ({ entry, hostId }));
    const entries = [...builtIn, ...registered];
    const stale = this.options.pluginTable.apply(entries);
    this.syncExtensions(entries);
    for (const id of stale) {
      this.activations.delete(id);
      await this.options.loader.unload(id);
    }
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
