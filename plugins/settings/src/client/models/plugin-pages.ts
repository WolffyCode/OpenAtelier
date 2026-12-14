import type { MarketPlugin, PluginDiagnosticInfo, PluginList } from '@openatelier/sdk';
import {
  cardContextOf,
  hasProblem,
  installedCardOf,
  isInstalled,
  marketCardOf,
  updatableIdsOf,
  type CardContext,
  type PluginCardView,
} from './plugin-cards.ts';
import { disableImpactOf, type DisableImpact } from './plugin-detail.ts';
import { noticesOf, type NoticeView } from './plugin-notices.ts';

/*
 * 「界面插件」页签的两页（需求 0257，设置定稿第 4.4.3、4.4.5 节）：已安装分组、「要处理」、搜索和筛选、个数；插件市场的搜索、
 * 筛选、个数、「个人插件」那一格。搜索和筛选在页面上做（设计第 14.2 节：骨架阶段清单不到 30 条）。都是纯函数。
 */

/** 种类筛选：全部，或者一种。 */
type KindFilter = 'all' | MarketPlugin['kind'];

/** 已安装的状态筛选：全部 / 已启用 / 已停用 / 有新版本 / 有问题。 */
type InstalledStatusFilter = 'all' | 'enabled' | 'disabled' | 'updates' | 'problems';

/** 市场的状态筛选：全部 / 未安装 / 已安装 / 有新版本。 */
export type MarketStatusFilter = 'all' | 'not-installed' | 'installed' | 'updates';

/** 已安装的排序：有新版本在前（默认），或者都按名字。 */
type InstalledSort = 'updates-first' | 'name';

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

/** 列表里的一张卡：卡本身，加上停用前展开着的那一块（只有点了停用、又有影响的那张有）。 */
export type ListedCard = PluginCardView & { readonly disable: DisableImpact | null };

/** 已安装里的一组：系统插件写「装了 n 个，共 m 个」，官方、个人插件只写个数。 */
interface InstalledGroup {
  readonly kind: MarketPlugin['kind'];
  readonly cards: readonly ListedCard[];
  /** 这一组装着的个数。 */
  readonly installedCount: number;
  /** 系统插件一共有几个（装着的加上总清单里 `kind: system` 的）；别的组是 null。 */
  readonly totalCount: number | null;
}

/** 「要处理」那一排最多几张（定稿第 4.4.3 节）。 */
const ATTENTION_MAX = 3;
const KIND_ORDER: readonly MarketPlugin['kind'][] = ['system', 'official', 'personal'];

/**
 * 「要处理」一张大卡下面那句（需求 0271，设置稿第 4.4.3 节）：有问题的写原因（插件的问题，或者换回时记的问题；都没有就只写
 * 状态），有新版本的写新版本改了什么的第一条（没写就不写）。
 */
type AttentionLine =
  | { readonly kind: 'problem'; readonly problem: PluginDiagnosticInfo | undefined }
  | { readonly kind: 'update'; readonly change: string | undefined };

/** 「要处理」里的一张大卡。 */
export interface AttentionCard {
  readonly card: ListedCard;
  readonly line: AttentionLine;
}

/** 状态小段后面的个数：已停用、有新版本、有问题（装着的，不看筛选）。 */
interface StatusCounts {
  readonly disabled: number;
  readonly updates: number;
  readonly problems: number;
}

/** 已安装这一页。 */
export interface InstalledPage {
  /** 要处理：有问题的在前、有新版本的在后，最多 3 张；搜了、筛了不出（定稿第 4.4.3 节）。 */
  readonly attention: readonly AttentionCard[];
  /** 要处理的一共几个（「看全部 n 个」）。 */
  readonly attentionCount: number;
  /** 「看全部 n 个」筛哪一种：有有问题的筛「有问题」，不然筛「有新版本」。 */
  readonly attentionFilter: 'problems' | 'updates';
  readonly statusCounts: StatusCounts;
  /** 有卡的组；一张卡都没有的组不画（0304 维护者定）。 */
  readonly groups: readonly InstalledGroup[];
  /** 筛出几个、共几个（装着的）。 */
  readonly shown: number;
  readonly total: number;
  /** 搜了、筛了以后一组都不剩：写「没有符合的插件」。 */
  readonly isNoneMatched: boolean;
}

/** 插件市场这一页。 */
export interface MarketPage {
  readonly cards: readonly ListedCard[];
  /** 「有新版本」小段后面的个数（市场里的，不看筛选）。 */
  readonly updatesCount: number;
  /** 筛了「个人插件」：那一格写「这一版个人插件要从本地导入」，带「从本地导入…」。 */
  readonly isPersonalNote: boolean;
  /** 从没拉到过总清单：整块写「还没拉到过总更新清单」。 */
  readonly isIndexMissing: boolean;
  /** 筛完一个都没有：写「没有符合的插件」（拉没拉到过清单都一样）。 */
  readonly isNoneMatched: boolean;
  readonly shown: number;
  readonly total: number;
}

/** 算一页要的：按现在的语言写名字、简介（搜索、排序用），停用前展开着的是哪一个。 */
export interface PageOptions {
  readonly displayOf: DisplayOf;
  readonly disablingId: string | null;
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
  // 没装的系统插件也在这一页（灰着），它不算「已停用」
  disabled: (plugin) => isInstalled(plugin) && !plugin.isEnabled,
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

type CardOf = (plugin: MarketPlugin, context: CardContext) => PluginCardView;

// 一张卡加上停用前展开的那一块：只有停用前点着的那个插件、又有影响时才有
function listedCardsOf(
  plugins: readonly MarketPlugin[],
  list: PluginList,
  shown: { readonly cardOf: CardOf; readonly disablingId: string | null },
): ListedCard[] {
  const context = cardContextOf(list);
  return plugins.map((plugin) => ({
    ...shown.cardOf(plugin, context),
    disable: plugin.id === shown.disablingId ? disableImpactOf(plugin, list) : null,
  }));
}

function attentionLineOf(plugin: MarketPlugin): AttentionLine {
  if (hasProblem(plugin)) {
    return { kind: 'problem', problem: plugin.problem ?? plugin.fallback?.problem };
  }
  return { kind: 'update', change: plugin.latest?.changes[0]?.title };
}

function attentionCardsOf(
  plugins: readonly MarketPlugin[],
  list: PluginList,
  shown: { readonly cardOf: CardOf; readonly disablingId: string | null },
): AttentionCard[] {
  const cards = listedCardsOf(plugins, list, shown);
  return plugins.flatMap((plugin, index) => {
    const card = cards[index];
    return card === undefined ? [] : [{ card, line: attentionLineOf(plugin) }];
  });
}

function countOf(
  plugins: readonly MarketPlugin[],
  test: (plugin: MarketPlugin) => boolean,
): number {
  return plugins.filter(test).length;
}

/** 已安装这一页：按筛选、排序分组，算「要处理」和个数。 */
export function installedPageOf(
  list: PluginList,
  filters: InstalledFilters,
  options: PageOptions,
): InstalledPage {
  const { displayOf, disablingId } = options;
  const shown = { cardOf: installedCardOf, disablingId };
  const candidates = list.plugins.filter(belongsToInstalled);
  const shownPlugins = candidates.filter(
    (plugin) =>
      matchesCommon(plugin, filters, displayOf) && INSTALLED_STATUS_TESTS[filters.status](plugin),
  );
  const groups = KIND_ORDER.flatMap((kind) => {
    const inGroup = shownPlugins.filter((plugin) => plugin.kind === kind);
    if (inGroup.length === 0) {
      return [];
    }
    const all = candidates.filter((plugin) => plugin.kind === kind);
    const sorted = sortedGroup(inGroup, { kind, sort: filters.sort, displayOf });
    return [
      {
        kind,
        cards: listedCardsOf(sorted, list, shown),
        installedCount: all.filter(isInstalled).length,
        totalCount: kind === 'system' ? all.length : null,
      },
    ];
  });
  const attention = isFiltered(filters) ? [] : attentionOf(candidates);
  const installed = candidates.filter(isInstalled);
  const total = installed.length;
  return {
    attention: attentionCardsOf(attention.slice(0, ATTENTION_MAX), list, shown),
    attentionCount: attention.length,
    attentionFilter: attention.some(hasProblem) ? 'problems' : 'updates',
    statusCounts: {
      disabled: countOf(installed, INSTALLED_STATUS_TESTS.disabled),
      updates: countOf(installed, INSTALLED_STATUS_TESTS.updates),
      problems: countOf(installed, INSTALLED_STATUS_TESTS.problems),
    },
    groups,
    shown: shownPlugins.filter(isInstalled).length,
    total,
    isNoneMatched: groups.length === 0,
  };
}

// 市场里有的：总清单里的、本机装着的（0304 维护者定：已装的也要看得到），加上卸载过的个人插件（「以前装过」的卡）。
// host 给的列表按插件 id 一个一条，装着的和总清单的条目是同一条，所以不会重复
function belongsToMarket(plugin: MarketPlugin): boolean {
  return plugin.latest !== null || isInstalled(plugin) || plugin.uninstalled !== undefined;
}

/**
 * 插件市场这一页：按筛选列。总清单里的照清单顺序在前，装着、清单里没有的（个人插件、没拉到过清单时的全部）按名字接着，以前
 * 装过的个人插件排最后。
 */
export function marketPageOf(
  list: PluginList,
  filters: PluginFilters<MarketStatusFilter>,
  options: PageOptions,
): MarketPage {
  const { displayOf, disablingId } = options;
  const candidates = list.plugins.filter(belongsToMarket);
  const shownPlugins = candidates.filter(
    (plugin) =>
      matchesCommon(plugin, filters, displayOf) && MARKET_STATUS_TESTS[filters.status](plugin),
  );
  const inIndex = shownPlugins.filter((plugin) => plugin.latest !== null);
  const notInIndex = shownPlugins.filter((plugin) => plugin.latest === null);
  const installedOnly = notInIndex.filter(isInstalled).toSorted(compareNames(displayOf));
  const formerlyPersonal = notInIndex.filter((plugin) => !isInstalled(plugin));
  return {
    cards: listedCardsOf([...inIndex, ...installedOnly, ...formerlyPersonal], list, {
      cardOf: marketCardOf,
      disablingId,
    }),
    updatesCount: countOf(candidates, MARKET_STATUS_TESTS.updates),
    isPersonalNote: filters.kind === 'personal',
    isIndexMissing: list.index.fetchedAt === null,
    isNoneMatched: shownPlugins.length === 0,
    shown: shownPlugins.length,
    total: candidates.length,
  };
}

/** 列表卡记着的：哪一页、两页各自的筛选、停用前展开着的是哪一个。 */
export interface ListInput {
  readonly list: PluginList;
  readonly page: 'installed' | 'market';
  readonly installedFilters: InstalledFilters;
  readonly marketFilters: PluginFilters<MarketStatusFilter>;
  readonly disablingId: string | null;
}

/** 列表卡要画的全部：顶上一条、提示、此刻那一页（另一页是 null）。 */
export interface PluginsListView {
  readonly top: {
    readonly page: 'installed' | 'market';
    /** 「已安装 n」的 n：装着的个数。 */
    readonly installedCount: number;
    readonly fetchedAt: string | null;
    readonly isChecking: boolean;
    /** 「全部更新（n）」的 n：能更新的个数，0 不出按钮。 */
    readonly updateAllCount: number;
    /** 连不上时「全部更新」灰着（要下载，跟卡上的更新一样）。 */
    readonly isUpdateAllEnabled: boolean;
  };
  readonly notices: readonly NoticeView[];
  readonly installed: InstalledPage | null;
  readonly market: MarketPage | null;
}

/** 列表卡此刻要画的。 */
export function pluginsListViewOf(input: ListInput, displayOf: DisplayOf): PluginsListView {
  const { list, page, disablingId } = input;
  const options = { displayOf, disablingId };
  return {
    top: {
      page,
      installedCount: list.plugins.filter(isInstalled).length,
      fetchedAt: list.index.fetchedAt,
      isChecking: list.index.isChecking,
      updateAllCount: updatableIdsOf(list).length,
      isUpdateAllEnabled: !cardContextOf(list).isOffline,
    },
    notices: noticesOf(list),
    installed: page === 'installed' ? installedPageOf(list, input.installedFilters, options) : null,
    market: page === 'market' ? marketPageOf(list, input.marketFilters, options) : null,
  };
}
