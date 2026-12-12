import { createChangeNotifier } from '@openatelier/sdk';
import type { SettingsTabDefinition } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { PluginTable } from '../plugins/plugin-table.ts';

/** 设置页签分两组：壳子登记的是系统的，插件登记的都是组件的（需求 0235）。 */
export type SettingsTabGroup = 'system' | 'component';

/** 左栏页签后面的角标：数字（比如有几个新版本），或者一个红点（出了问题）。 */
export type SettingsTabBadge =
  { readonly kind: 'count'; readonly count: number } | { readonly kind: 'alert' };

/** 角标的信号源：页签内容那边给，框架只负责画（需求 0235）。 */
export interface SettingsTabBadgeSource {
  /** 现在的角标；没有时是 `null`。 */
  get(): SettingsTabBadge | null;
  /** 角标变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 壳子登记的一个系统页签（需求 0235）：不经插件，0 个插件时也在。 */
export interface SystemSettingsTab {
  readonly definition: SettingsTabDefinition;
  /** 在「系统设置」一组里的先后，小的在前；跟登记的先后无关。 */
  readonly order: number;
  /** 左栏这一项的角标；不给就不画。 */
  readonly badge?: SettingsTabBadgeSource | undefined;
}

interface SystemEntry {
  readonly tab: SystemSettingsTab;
  readonly stopWatchingBadge: () => void;
}

// 第 2 版插件的 ctx 里没有 settingsTabs（需求 0252 出入第 1 条：插件往设置里加页签，等设置的扩展机制），这个成员只给壳子和
// 内核测试用，类型由内核自己声明
declare module 'cordis' {
  interface Context {
    settingsTabs: SettingsTabRegistryService;
  }
}

/**
 * 设置页签登记表 `ctx.settingsTabs` 的实现（需求 0048）：`register` 登记组件的页签，登记是登记方 fiber 上的副作用，登记方
 * 卸掉时自动撤掉；系统页签由壳子经 `registerSystem` 登记（需求 0235）。
 */
export class SettingsTabRegistryService extends Service {
  private readonly systemTabs = new Map<string, SystemEntry>();
  private readonly componentTabs = new Map<string, SettingsTabDefinition>();
  private readonly changes = createChangeNotifier();
  private readonly badgeChanges = createChangeNotifier();
  // 角标读出错过的页签：界面每次重画都会读，同一个页签只记第一次
  private readonly failedBadges = new Set<string>();
  private listCache: Partial<Record<SettingsTabGroup, readonly SettingsTabDefinition[]>> = {};
  private readonly pluginTable: PluginTable;

  constructor(ctx: Context, pluginTable: PluginTable) {
    super(ctx, 'settingsTabs');
    this.pluginTable = pluginTable;
  }

  /**
   * 登记一个组件的设置页签；返回撤掉登记的函数。登记方卸掉时页签自动撤掉，正看着它就回到第一个页签。
   * @throws 同一个页签 id 已经登记过时
   */
  register(tab: SettingsTabDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      this.assertFree(tab.id);
      const forget = this.pluginTable.note(this.ctx.fiber, 'settingsTabs', tab.id);
      this.componentTabs.set(tab.id, tab);
      this.handleChange();
      return () => {
        this.componentTabs.delete(tab.id);
        forget();
        this.handleChange();
      };
    }, `ctx.settingsTabs.register(${tab.id})`);
  }

  /**
   * 壳子登记一个系统页签；返回撤掉登记的函数。只给壳子：sdk 的接口里没有它，插件经 `ctx.settingsTabs` 硬调也被拒。
   * 这是防误用、不是隔离：认的是调用方的 fiber 上有没有插件身份，没有身份的一律当壳子（插件本来就不是沙箱）。
   * @throws 调用方是插件加载器装的插件时；同一个页签 id 已经登记过时
   */
  registerSystem(tab: SystemSettingsTab): () => void {
    const { id } = tab.definition;
    const caller = this.pluginTable.identityOf(this.ctx.fiber);
    if (caller !== undefined) {
      throw new Error(`插件 ${caller.id} 不能登记系统设置页签 ${id}：系统页签只由壳子登记`);
    }
    this.assertFree(id);
    const notifyBadge = (): void => this.badgeChanges.notify();
    const entry: SystemEntry = {
      tab,
      stopWatchingBadge: tab.badge?.subscribe(notifyBadge) ?? (() => undefined),
    };
    this.systemTabs.set(id, entry);
    this.handleChange();
    notifyBadge();
    return () => {
      // 撤过一次以后同一个 id 又被登记了，那份不归这个函数撤
      if (this.systemTabs.get(id) !== entry) {
        return;
      }
      entry.stopWatchingBadge();
      this.failedBadges.delete(id);
      this.systemTabs.delete(id);
      this.handleChange();
      notifyBadge();
    };
  }

  /** 按 id 找页签；没登记时返回 `undefined`。 */
  get(tabId: string): SettingsTabDefinition | undefined {
    return this.systemTabs.get(tabId)?.tab.definition ?? this.componentTabs.get(tabId);
  }

  /**
   * 一组里的页签。系统的按登记时给的顺序；组件的按 id 排：插件是异步装上的，按登记先后排每次会不一样。
   * 登记表没变时返回同一个数组。
   */
  list(group: SettingsTabGroup): readonly SettingsTabDefinition[] {
    const cached = this.listCache[group];
    if (cached !== undefined) {
      return cached;
    }
    const listed = group === 'system' ? this.sortedSystemTabs() : this.sortedComponentTabs();
    this.listCache[group] = listed;
    return listed;
  }

  /** 打开设置默认停在哪个页签：第一个系统的，没有就是第一个组件的；一个都没登记时是 `undefined`。 */
  first(): SettingsTabDefinition | undefined {
    return this.list('system')[0] ?? this.list('component')[0];
  }

  /** 登记表变了（登记、撤掉）就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /**
   * 这个页签现在的角标；不是系统页签、没给信号源、信号源说没有时是 `null`。信号源出错也当没有、记一条日志（同一个页签只记一次）：
   * 出错只影响角标，不把设置左栏和浮岛齿轮一起弄崩。
   */
  badgeOf(tabId: string): SettingsTabBadge | null {
    const source = this.systemTabs.get(tabId)?.tab.badge;
    if (source === undefined) {
      return null;
    }
    try {
      return source.get();
    } catch (error: unknown) {
      if (!this.failedBadges.has(tabId)) {
        this.failedBadges.add(tabId);
        this.ctx.logger('settings').error(`设置页签 ${tabId} 的角标读不出来`, error);
      }
      return null;
    }
  }

  /** 所有系统页签的角标合起来（浮岛齿轮上的小点用）：有红点是 `'alert'`，只有数字是 `'count'`，都没有是 `null`。 */
  systemBadge(): SettingsTabBadge['kind'] | null {
    const kinds = [...this.systemTabs.keys()].map((tabId) => this.badgeOf(tabId)?.kind);
    if (kinds.includes('alert')) {
      return 'alert';
    }
    return kinds.includes('count') ? 'count' : null;
  }

  /** 哪个系统页签的角标变了、系统页签登记或撤掉了，就调 `listener`；返回取消订阅的函数。 */
  subscribeBadges(listener: () => void): () => void {
    return this.badgeChanges.subscribe(listener);
  }

  private assertFree(tabId: string): void {
    if (this.get(tabId) !== undefined) {
      throw new Error(`设置页签 ${tabId} 已经登记过了`);
    }
  }

  private sortedSystemTabs(): readonly SettingsTabDefinition[] {
    const entries = [...this.systemTabs.values()].toSorted(
      (first, second) =>
        first.tab.order - second.tab.order ||
        first.tab.definition.id.localeCompare(second.tab.definition.id),
    );
    return entries.map((entry) => entry.tab.definition);
  }

  private sortedComponentTabs(): readonly SettingsTabDefinition[] {
    return [...this.componentTabs.values()].toSorted((first, second) =>
      first.id.localeCompare(second.id),
    );
  }

  private handleChange(): void {
    this.listCache = {};
    this.changes.notify();
  }
}
