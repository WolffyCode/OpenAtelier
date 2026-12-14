import {
  createChangeNotifier,
  settingsContributionProblems,
  type DisplayText,
  type PluginMarketApi,
  type PluginSettingsTabs,
  type SettingsContribution,
  type SettingsGroup,
} from '@openatelier/sdk';
import {
  followsOf,
  OPEN_PAGES,
  type OwnSettingsEntry,
  type SettingsBadge,
  type SettingsEntry,
  type SettingsSearchItem,
} from './settings-definitions.ts';

/** 登记表从插件表门面读的那两样：清单里的设置条目、变了就通知。 */
export type SettingsSource = Pick<PluginMarketApi, 'settingsTabs' | 'subscribe'>;

const NO_ITEMS: readonly SettingsSearchItem[] = [];

// 清单里的搜索项点了开到它那一页，提示里带上是哪一项（需求 0270）
function contributedSearchOf(tab: SettingsContribution): () => readonly SettingsSearchItem[] {
  const items = (tab.search ?? []).map(({ id, title, keywords }) => ({
    title,
    ...(keywords === undefined ? {} : { keywords }),
    path: [],
    hints: { search: id },
  }));
  return () => items;
}

function contributedEntryOf(plugin: PluginSettingsTabs, tab: SettingsContribution): SettingsEntry {
  return {
    id: tab.id,
    ownerId: plugin.pluginId,
    ownerName: plugin.name,
    place: tab.place,
    order: tab.order,
    title: tab.title,
    icon: tab.icon,
    follows: tab.follows,
    hasSubpagesInNav: tab.hasSubpagesInNav ?? false,
    content: tab.content,
    search: contributedSearchOf(tab),
    badge: undefined,
    summary: undefined,
  };
}

// 同一个位置里：写了 order 的按它排、在前，没写的在后；一样的按 id
function byOrder(first: SettingsEntry, second: SettingsEntry): number {
  const firstOrder = first.order ?? Number.POSITIVE_INFINITY;
  const secondOrder = second.order ?? Number.POSITIVE_INFINITY;
  if (firstOrder !== secondOrder) {
    return firstOrder < secondOrder ? -1 : 1;
  }
  return first.id.localeCompare(second.id);
}

function parentOf(entry: SettingsEntry): string | undefined {
  const { place } = entry;
  if (place.kind === 'subpage') {
    return place.parent;
  }
  return place.kind === 'section' ? place.page : undefined;
}

/**
 * 设置的登记表（需求 0270）：设置自己的页、节（在 `apply` 里登记），加上登记着的插件在清单 `contributes.settingsTabs` 里写的
 * （经插件表门面读，不叫醒插件）。插件的条目在这里照「谁能挂在哪」再核一次，挂到别人名下的只认设置开放的页；被拒的不进表、记一条
 * 错误。父页不在表里的不出，父页来了它就出。插件停用、卸载、被安全模式挡着时注册表里没有它，它的条目跟着撤。
 */
export class SettingsRegistry {
  private readonly ownerId: string;
  private readonly ownerName: DisplayText;
  private readonly source: SettingsSource;
  private readonly logError: (message: string, error: unknown) => void;
  private readonly own = new Map<string, SettingsEntry>();
  private contributed: readonly SettingsEntry[] = [];
  private contributedKey = '';
  private hasReadContributed = false;
  private entries = new Map<string, SettingsEntry>();
  private readonly changes = createChangeNotifier();
  private readonly badgeChanges = createChangeNotifier();
  private readonly reported = new Set<string>();
  private revisionCount = 0;
  private readonly badgeWatchers = new Map<string, () => void>();
  // 有几个在订角标：有人订才去订各页的信号源（需求 0300）。打包时 apply 在替身 ctx 里跑、没人看角标，这时一订就碰到门面
  // 读不出东西的那几样（配置的 watch）
  private badgeSubscriberCount = 0;

  constructor(parts: {
    readonly owner: { readonly id: string; readonly name: DisplayText };
    readonly source: SettingsSource;
    readonly logError: (message: string, error: unknown) => void;
  }) {
    this.ownerId = parts.owner.id;
    this.ownerName = parts.owner.name;
    this.source = parts.source;
    this.logError = parts.logError;
    // 还没人读过登记表就不急着读：第一次读时自然是新的
    this.source.subscribe(() => {
      if (this.hasReadContributed && this.readContributed()) {
        this.notifyChanged();
      }
    });
  }

  /**
   * 登记设置自己的一页、一节；返回撤掉的函数。
   * @throws 同一个 id 已经登记过时
   */
  register(own: OwnSettingsEntry): () => void {
    if (this.own.has(own.id)) {
      throw new Error(`设置的 ${own.id} 已经登记过了`);
    }
    const entry: SettingsEntry = {
      id: own.id,
      ownerId: this.ownerId,
      ownerName: this.ownerName,
      place: own.place,
      order: own.order,
      title: own.title,
      icon: own.icon,
      follows: undefined,
      hasSubpagesInNav: own.place.kind === 'page' && own.hasSubpagesInNav === true,
      content: own.content,
      search: own.search ?? (() => NO_ITEMS),
      badge: own.badge,
      summary: own.summary,
    };
    this.own.set(own.id, entry);
    if (this.badgeSubscriberCount > 0) {
      this.watchBadge(entry);
    }
    this.rebuild();
    this.notifyChanged();
    return () => {
      if (this.own.get(own.id) !== entry) {
        return;
      }
      this.own.delete(own.id);
      this.badgeWatchers.get(own.id)?.();
      this.badgeWatchers.delete(own.id);
      this.rebuild();
      this.notifyChanged();
    };
  }

  /** 这一项是不是设置自己登记的（不是插件挂进来的）。 */
  isOwn(entry: SettingsEntry): boolean {
    return entry.ownerId === this.ownerId;
  }

  /** 按 id 找；不在表里是 `undefined`。 */
  get(id: string): SettingsEntry | undefined {
    return this.current().get(id);
  }

  /** 第几版：登记、撤掉一次加一，界面拿它判断要不要重算。 */
  revision(): number {
    this.current();
    return this.revisionCount;
  }

  /** 表里全部的，设置自己的在前。 */
  all(): readonly SettingsEntry[] {
    return [...this.current().values()];
  }

  /** 这一组的页。 */
  pages(group: SettingsGroup): readonly SettingsEntry[] {
    return this.all()
      .filter(({ place }) => place.kind === 'page' && place.group === group)
      .toSorted(byOrder);
  }

  /** 这一页下面挂的子页。 */
  subpages(pageId: string): readonly SettingsEntry[] {
    return this.childrenOf(pageId, 'subpage');
  }

  /** 插进这一页（或子页）第一层的节。 */
  sections(pageId: string): readonly SettingsEntry[] {
    return this.childrenOf(pageId, 'section');
  }

  /** 页、子页、节在哪一组；不在表里是 `undefined`。 */
  groupOf(id: string): SettingsGroup | undefined {
    const entry = this.current().get(id);
    if (entry === undefined) {
      return undefined;
    }
    const parent = parentOf(entry);
    if (parent !== undefined) {
      return this.groupOf(parent);
    }
    return entry.place.kind === 'page' ? entry.place.group : undefined;
  }

  /** 子页、节所在的那一页（顶上那一级）；页就是它自己。 */
  pageOf(id: string): SettingsEntry | undefined {
    const entry = this.current().get(id);
    const parent = entry === undefined ? undefined : parentOf(entry);
    return parent === undefined ? entry : this.pageOf(parent);
  }

  /** 这一页跟谁走：清单写了就照写的，没写按组；子页、节跟父页。 */
  followsOf(id: string): 'device' | 'host' | undefined {
    const page = this.pageOf(id);
    const group = this.groupOf(id);
    if (page === undefined || group === undefined) {
      return undefined;
    }
    return page.follows ?? followsOf(group);
  }

  /** 登记、撤掉了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /**
   * 这一项现在的角标；没有时是 `null`。信号源出错也当没有、记一条日志（同一项只记一次）：出错只影响角标，不把左栏和齿轮一起
   * 弄崩。
   */
  badgeOf(id: string): SettingsBadge | null {
    const source = this.current().get(id)?.badge;
    if (source === undefined) {
      return null;
    }
    try {
      return source.get();
    } catch (error: unknown) {
      this.reportOnce(`badge ${id}`, `设置的 ${id} 的角标读不出来`, error);
      return null;
    }
  }

  /** 所有角标合起来（齿轮上的小点用）：有红点是 `'alert'`，只有数字是 `'count'`，都没有是 `null`。 */
  // 「关于」的点不算进齿轮：齿轮上软件更新的点由侧边栏读软件更新门面（0275）
  systemBadge(): 'count' | 'alert' | null {
    const kinds = [...this.current().keys()].map((id) => this.badgeOf(id)?.kind);
    if (kinds.includes('alert')) {
      return 'alert';
    }
    return kinds.includes('count') ? 'count' : null;
  }

  /** 哪一项的角标变了、登记或撤掉了，就调 `listener`；返回取消订阅的函数。 */
  subscribeBadges(listener: () => void): () => void {
    const stop = this.badgeChanges.subscribe(listener);
    this.badgeSubscriberCount += 1;
    if (this.badgeSubscriberCount === 1) {
      this.own.forEach((entry) => this.watchBadge(entry));
    }
    let isStopped = false;
    return () => {
      if (isStopped) {
        return;
      }
      isStopped = true;
      stop();
      this.badgeSubscriberCount -= 1;
      if (this.badgeSubscriberCount === 0) {
        this.badgeWatchers.forEach((unsubscribe) => unsubscribe());
        this.badgeWatchers.clear();
      }
    };
  }

  private childrenOf(id: string, kind: 'subpage' | 'section'): readonly SettingsEntry[] {
    return this.all()
      .filter((entry) => entry.place.kind === kind && parentOf(entry) === id)
      .toSorted(byOrder);
  }

  private watchBadge(entry: SettingsEntry): void {
    const unsubscribe = entry.badge?.subscribe(() => this.badgeChanges.notify());
    if (unsubscribe !== undefined) {
      this.badgeWatchers.set(entry.id, unsubscribe);
    }
  }

  /**
   * 打包时 `apply` 在替身 ctx 里跑一遍，门面只能订阅、读不出东西：清单里的条目等第一次有人读登记表时再读。这一次不通知，
   * 读的人可能正在画（通知了就是在画的时候改别人的状态）；读到的就是全的。
   */
  private current(): ReadonlyMap<string, SettingsEntry> {
    if (!this.hasReadContributed) {
      this.readContributed();
    }
    return this.entries;
  }

  // 插件表门面变了（市场变了也会通知）：清单里的条目真变了才重建；回重建了没有
  private readContributed(): boolean {
    this.hasReadContributed = true;
    const plugins = this.source.settingsTabs();
    const key = JSON.stringify(plugins);
    if (key === this.contributedKey) {
      return false;
    }
    this.contributedKey = key;
    this.contributed = plugins.flatMap((plugin) => this.acceptedEntriesOf(plugin));
    this.rebuild();
    return true;
  }

  private acceptedEntriesOf(plugin: PluginSettingsTabs): SettingsEntry[] {
    const problems = settingsContributionProblems(
      { id: plugin.pluginId, kind: plugin.kind },
      plugin.tabs,
      (pageId) => OPEN_PAGES.has(pageId),
    );
    for (const { tabId, message } of problems) {
      this.reportOnce(`${plugin.pluginId} ${message}`, `设置不收 ${tabId}：${message}`, undefined);
    }
    const rejected = new Set(problems.map(({ tabId }) => tabId));
    return plugin.tabs
      .filter((tab) => !rejected.has(tab.id) && !this.own.has(tab.id))
      .map((tab) => contributedEntryOf(plugin, tab));
  }

  // 设置自己的在前；父页不在表里的不出（一路往上找，父页被拒了子页、节也不出）
  private rebuild(): void {
    const candidates = new Map(
      [...this.own.values(), ...this.contributed].map((entry) => [entry.id, entry]),
    );
    const isRooted = (entry: SettingsEntry, depth: number): boolean => {
      const parent = parentOf(entry);
      if (parent === undefined) {
        return true;
      }
      const parentEntry = candidates.get(parent);
      return parentEntry !== undefined && depth > 0 && isRooted(parentEntry, depth - 1);
    };
    const maxDepth = 2;
    this.entries = new Map([...candidates].filter(([, entry]) => isRooted(entry, maxDepth)));
    this.revisionCount += 1;
  }

  private notifyChanged(): void {
    this.changes.notify();
    this.badgeChanges.notify();
  }

  private reportOnce(key: string, message: string, error: unknown): void {
    if (this.reported.has(key)) {
      return;
    }
    this.reported.add(key);
    this.logError(message, error);
  }
}
