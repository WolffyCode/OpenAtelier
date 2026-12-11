import type { MarketPlugin, PluginList } from '@openatelier/protocol';
import {
  hasProblem,
  installedCardOf,
  isInstalled,
  marketCardOf,
  type PluginCardView,
} from './plugin-cards.ts';

/*
 * 「界面插件」页签的两页（需求 0257，设置定稿第 4.4.3、4.4.5 节）：已安装分组、「要处理」、搜索和筛选、个数；插件市场的搜索、
 * 筛选、个数、「个人插件」那一格。搜索和筛选在页面上做（设计第 14.2 节：骨架阶段清单不到 30 条）。都是纯函数。
 */

/** 种类筛选：全部，或者一种。 */
export type KindFilter = 'all' | MarketPlugin['kind'];

/** 已安装的状态筛选：全部 / 已启用 / 已停用 / 有新版本 / 有问题。 */
export type InstalledStatusFilter = 'all' | 'enabled' | 'disabled' | 'updates' | 'problems';

/** 市场的状态筛选：全部 / 未安装 / 已安装 / 有新版本。 */
export type MarketStatusFilter = 'all' | 'not-installed' | 'installed' | 'updates';

/** 已安装的排序：有新版本在前（默认），或者都按名字。 */
export type InstalledSort = 'updates-first' | 'name';

/** 两页共用的搜索和筛选。`category` 是 `all` 或者一个市场分类。 */
export interface PluginFilters<Status> {
  readonly query: string;
  readonly category: string;
  readonly kind: KindFilter;
  readonly status: Status;
}

/** 已安装的筛选加排序。 */
export interface InstalledFilters extends PluginFilters<InstalledStatusFilter> {
  readonly sort: InstalledSort;
}

export const DEFAULT_INSTALLED_FILTERS: InstalledFilters = {
  query: '',
  category: 'all',
  kind: 'all',
  status: 'all',
  sort: 'updates-first',
};

export const DEFAULT_MARKET_FILTERS: PluginFilters<MarketStatusFilter> = {
  query: '',
  category: 'all',
  kind: 'all',
  status: 'all',
};

/** 搜索要的：把插件的名字、简介按现在的语言写成字。 */
export type DisplayOf = (plugin: MarketPlugin) => {
  readonly name: string;
  readonly description: string;
};

/** 已安装里的一组：系统插件写「装了 n 个，共 m 个」，官方、个人插件只写个数。 */
export interface InstalledGroup {
  readonly kind: MarketPlugin['kind'];
  readonly cards: readonly PluginCardView[];
  /** 这一组装着的个数。 */
  readonly installedCount: number;
  /** 系统插件一共有几个（装着的加上总清单里 `kind: system` 的）；别的组是 null。 */
  readonly totalCount: number | null;
}

/** 「要处理」那一排最多几张（定稿第 4.4.3 节）。 */
const ATTENTION_MAX = 3;
const KIND_ORDER: readonly MarketPlugin['kind'][] = ['system', 'official', 'personal'];

/** 已安装这一页。 */
export interface InstalledPage {
  /** 要处理：有问题的在前、有新版本的在后，最多 3 张；搜了、筛了不出（定稿第 4.4.3 节）。 */
  readonly attention: readonly PluginCardView[];
  /** 要处理的一共几个（「看全部 n 个」）。 */
  readonly attentionCount: number;
  readonly groups: readonly InstalledGroup[];
  /** 筛出几个、共几个（装着的）。 */
  readonly shown: number;
  readonly total: number;
}

/** 插件市场这一页。 */
export interface MarketPage {
  readonly cards: readonly PluginCardView[];
  /** 筛了「个人插件」：那一格写「这一版个人插件要从本地导入」，带「从本地导入…」。 */
  readonly isPersonalNote: boolean;
  /** 从没拉到过总清单：整块写「还没拉到过总更新清单」。 */
  readonly isIndexMissing: boolean;
  readonly shown: number;
  readonly total: number;
}

function isFiltered<Status>(filters: PluginFilters<Status>): boolean {
  return (
    filters.query.trim() !== '' ||
    filters.category !== 'all' ||
    filters.kind !== 'all' ||
    filters.status !== 'all'
  );
}

// 名字、简介、作者、id 里有没有搜的字（不分大小写）
function matchesQuery(plugin: MarketPlugin, query: string, displayOf: DisplayOf): boolean {
  const wanted = query.trim().toLocaleLowerCase();
  if (wanted === '') {
    return true;
  }
  const { name, description } = displayOf(plugin);
  const haystack = [name, description, plugin.author ?? '', plugin.id];
  return haystack.some((text) => text.toLocaleLowerCase().includes(wanted));
}

function matchesCommon<Status>(
  plugin: MarketPlugin,
  filters: PluginFilters<Status>,
  displayOf: DisplayOf,
): boolean {
  const isKindOk = filters.kind === 'all' || plugin.kind === filters.kind;
  const isCategoryOk = filters.category === 'all' || plugin.categories.includes(filters.category);
  return isKindOk && isCategoryOk && matchesQuery(plugin, filters.query, displayOf);
}

const INSTALLED_STATUS_TESTS: Readonly<
  Record<InstalledStatusFilter, (plugin: MarketPlugin) => boolean>
> = {
  all: () => true,
  enabled: (plugin) => plugin.isEnabled,
  disabled: (plugin) => !plugin.isEnabled,
  updates: (plugin) => plugin.hasUpdate,
  problems: hasProblem,
};

const MARKET_STATUS_TESTS: Readonly<Record<MarketStatusFilter, (plugin: MarketPlugin) => boolean>> =
  {
    all: () => true,
    'not-installed': (plugin) => !isInstalled(plugin),
    installed: isInstalled,
    updates: (plugin) => plugin.hasUpdate,
  };

// 没装的系统插件也列在系统插件那一组（灰着带「安装」）；卸载过的不在已安装里
function belongsToInstalled(plugin: MarketPlugin): boolean {
  return isInstalled(plugin) || (plugin.kind === 'system' && plugin.uninstalled === undefined);
}

function compareNames(displayOf: DisplayOf): (a: MarketPlugin, b: MarketPlugin) => number {
  return (a, b) => displayOf(a).name.localeCompare(displayOf(b).name);
}

// 每组有新版本的排前面，其余系统插件照总清单的顺序（列表本来的顺序）、自定义插件按名字；排序选「名字」就都按名字
function sortedGroup(
  plugins: readonly MarketPlugin[],
  options: {
    readonly kind: MarketPlugin['kind'];
    readonly sort: InstalledSort;
    readonly displayOf: DisplayOf;
  },
): MarketPlugin[] {
  const byName = compareNames(options.displayOf);
  if (options.sort === 'name') {
    return plugins.toSorted(byName);
  }
  const rest = options.kind === 'system' ? [...plugins] : plugins.toSorted(byName);
  return [
    ...rest.filter((plugin) => plugin.hasUpdate),
    ...rest.filter((plugin) => !plugin.hasUpdate),
  ];
}

function attentionOf(plugins: readonly MarketPlugin[]): MarketPlugin[] {
  const installed = plugins.filter(isInstalled);
  const problems = installed.filter(hasProblem);
  const updates = installed.filter((plugin) => plugin.hasUpdate && !hasProblem(plugin));
  return [...problems, ...updates];
}

/** 已安装这一页：按筛选、排序分组，算「要处理」和个数。 */
export function installedPageOf(
  list: PluginList,
  filters: InstalledFilters,
  displayOf: DisplayOf,
): InstalledPage {
  const candidates = list.plugins.filter(belongsToInstalled);
  const shownPlugins = candidates.filter(
    (plugin) =>
      matchesCommon(plugin, filters, displayOf) && INSTALLED_STATUS_TESTS[filters.status](plugin),
  );
  const groups = KIND_ORDER.map((kind) => {
    const all = candidates.filter((plugin) => plugin.kind === kind);
    const inGroup = shownPlugins.filter((plugin) => plugin.kind === kind);
    const sorted = sortedGroup(inGroup, { kind, sort: filters.sort, displayOf });
    return {
      kind,
      cards: sorted.map(installedCardOf),
      installedCount: all.filter(isInstalled).length,
      totalCount: kind === 'system' ? all.length : null,
    };
  });
  const attention = isFiltered(filters) ? [] : attentionOf(candidates);
  return {
    attention: attention.slice(0, ATTENTION_MAX).map(installedCardOf),
    attentionCount: attention.length,
    groups,
    shown: shownPlugins.filter(isInstalled).length,
    total: candidates.filter(isInstalled).length,
  };
}

// 市场里有的：总清单里的，加上卸载过的个人插件（「以前装过」的卡）
function belongsToMarket(plugin: MarketPlugin): boolean {
  return plugin.latest !== null || plugin.uninstalled !== undefined;
}

/** 插件市场这一页：按筛选列，以前装过的个人插件排在后面。 */
export function marketPageOf(
  list: PluginList,
  filters: PluginFilters<MarketStatusFilter>,
  displayOf: DisplayOf,
): MarketPage {
  const candidates = list.plugins.filter(belongsToMarket);
  const shownPlugins = candidates.filter(
    (plugin) =>
      matchesCommon(plugin, filters, displayOf) && MARKET_STATUS_TESTS[filters.status](plugin),
  );
  const inIndex = shownPlugins.filter((plugin) => plugin.latest !== null);
  const formerlyPersonal = shownPlugins.filter((plugin) => plugin.latest === null);
  return {
    cards: [...inIndex, ...formerlyPersonal].map(marketCardOf),
    isPersonalNote: filters.kind === 'personal',
    isIndexMissing: list.index.fetchedAt === null,
    shown: shownPlugins.length,
    total: candidates.length,
  };
}

/** 有新版本、能装的插件 id（「全部更新」带它们）；要先更新软件的不在里面。 */
export function updatableIdsOf(list: PluginList): string[] {
  return list.plugins
    .filter((plugin) => plugin.hasUpdate && plugin.latest?.isInstallable === true)
    .map(({ id }) => id);
}
