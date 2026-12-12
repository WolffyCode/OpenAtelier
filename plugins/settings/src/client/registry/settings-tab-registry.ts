import { createChangeNotifier, type SettingsTabDefinition } from '@openatelier/sdk';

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

/** 设置自己登记的一个系统页签（需求 0235）。 */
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

/**
 * 设置的页签登记表（需求 0048、0235、0269）：只有设置自己的系统页签，跟着设置插件走，不开门面。别的插件往设置里注册的口子由
 * 0270 按新的注册机制做。
 */
export class SettingsTabRegistry {
  private readonly systemTabs = new Map<string, SystemEntry>();
  private readonly changes = createChangeNotifier();
  private readonly badgeChanges = createChangeNotifier();
  // 角标读出错过的页签：界面每次重画都会读，同一个页签只记第一次
  private readonly failedBadges = new Set<string>();
  private listCache: readonly SettingsTabDefinition[] | undefined;
  private readonly logError: (message: string, error: unknown) => void;

  constructor(logError: (message: string, error: unknown) => void) {
    this.logError = logError;
  }

  /**
   * 登记一个系统页签；返回撤掉登记的函数。
   * @throws 同一个页签 id 已经登记过时
   */
  register(tab: SystemSettingsTab): () => void {
    const { id } = tab.definition;
    if (this.systemTabs.has(id)) {
      throw new Error(`设置页签 ${id} 已经登记过了`);
    }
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
    return this.systemTabs.get(tabId)?.tab.definition;
  }

  /** 登记着的页签，按登记时给的顺序；登记表没变时返回同一个数组。 */
  list(): readonly SettingsTabDefinition[] {
    this.listCache ??= [...this.systemTabs.values()]
      .toSorted(
        (first, second) =>
          first.tab.order - second.tab.order ||
          first.tab.definition.id.localeCompare(second.tab.definition.id),
      )
      .map((entry) => entry.tab.definition);
    return this.listCache;
  }

  /** 打开设置默认停在哪个页签：第一个；一个都没登记时是 `undefined`。 */
  first(): SettingsTabDefinition | undefined {
    return this.list()[0];
  }

  /** 登记表变了（登记、撤掉）就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /**
   * 这个页签现在的角标；没登记、没给信号源、信号源说没有时是 `null`。信号源出错也当没有、记一条日志（同一个页签只记一次）：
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
        this.logError(`设置页签 ${tabId} 的角标读不出来`, error);
      }
      return null;
    }
  }

  /** 所有页签的角标合起来（浮岛齿轮上的小点用）：有红点是 `'alert'`，只有数字是 `'count'`，都没有是 `null`。 */
  systemBadge(): SettingsTabBadge['kind'] | null {
    const kinds = [...this.systemTabs.keys()].map((tabId) => this.badgeOf(tabId)?.kind);
    if (kinds.includes('alert')) {
      return 'alert';
    }
    return kinds.includes('count') ? 'count' : null;
  }

  /** 哪个页签的角标变了、页签登记或撤掉了，就调 `listener`；返回取消订阅的函数。 */
  subscribeBadges(listener: () => void): () => void {
    return this.badgeChanges.subscribe(listener);
  }

  private handleChange(): void {
    this.listCache = undefined;
    this.changes.notify();
  }
}
