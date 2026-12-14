import type { DisplayText, JsonValue, SettingsContribution, SettingsGroup } from '@openatelier/sdk';

/** 往下开的一层，就是一次打开请求的 `kind` 和 `target`。 */
export interface SettingsStep {
  readonly kind: string;
  readonly target: JsonValue;
}

/** 设置里能被搜到的一项。 */
export interface SettingsSearchItem {
  readonly title: DisplayText;
  /** 在页里的哪一处，显示在名字下面，也参与搜索。 */
  readonly under?: DisplayText | undefined;
  /** 显示在右边，也参与搜索，比如快捷键的键。 */
  readonly detail?: DisplayText | undefined;
  /** 不显示、只参与搜索的词（插件清单里写的 `keywords`）。 */
  readonly keywords?: readonly DisplayText[] | undefined;
  /** 点了以后从这一页的第一层依次往下开到哪；空的就停在第一层。 */
  readonly path: readonly SettingsStep[];
  /** 交给最后一层的 `reveal`，比如滚到哪一行。 */
  readonly hints?: JsonValue | undefined;
}

/** 打开一页时，开到这一页里的哪儿。 */
export interface SettingsDestination {
  /** 从这一页的第一层依次往下开什么；不写、空的就停在第一层。 */
  readonly path?: readonly SettingsStep[] | undefined;
  /** 交给最后一层的 `reveal`。 */
  readonly hints?: JsonValue | undefined;
  /** `hints` 只交给这一条（一节）的内容；不写交给最后一层里每一份有 `reveal` 的。 */
  readonly entryId?: string | undefined;
}

/** 左栏一项后面的角标：数字（比如有几个新版本），或者一个红点（出了问题）。 */
export type SettingsBadge =
  | { readonly kind: 'count'; readonly count: number }
  | { readonly kind: 'alert' }
  // 「关于」后面的点（需求 0288）：软件更新该提醒时，颜色照门面的 signal；`summary` 是组的总览页那一行写的一句
  | { readonly kind: 'dot'; readonly tone: 'info' | 'warning'; readonly summary: DisplayText };

/** 角标的信号源：页的内容那边给，框架只负责画（需求 0235）。 */
export interface SettingsBadgeSource {
  /** 现在的角标；没有时是 `null`。 */
  get(): SettingsBadge | null;
  /** 角标变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 子页在父页第一层那一行写的：一句说明、右边现在的值，`isChanged` 时那一行左边一道蓝线（需求 0287）。 */
export interface SettingsRowSummary {
  readonly description: DisplayText;
  readonly value: DisplayText;
  readonly isChanged: boolean;
}

/** 那一行的信号源：子页的内容那边给，框架只负责画。 */
export interface SettingsRowSummarySource {
  get(): SettingsRowSummary;
  /** 变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}

/**
 * 设置自己登记的一页、一节（需求 0270）：跟插件清单里来的条目同一个样子，多了现取的搜索项和角标。`content` 不写的页没有自己的
 * 内容，第一层只有插进来的节。
 */
export interface OwnSettingsEntry {
  readonly id: string;
  readonly place: SettingsContribution['place'];
  readonly order?: number | undefined;
  readonly title: DisplayText;
  readonly icon?: string | undefined;
  /** 只有页能写：子页也列在左栏里（需求 0301）；不写只列这一页。 */
  readonly hasSubpagesInNav?: boolean | undefined;
  readonly content?: string | undefined;
  /** 能被搜到的东西，每次搜索现取。 */
  readonly search?: (() => readonly SettingsSearchItem[]) | undefined;
  readonly badge?: SettingsBadgeSource | undefined;
  /** 子页在父页那一行写什么（需求 0287）；不写只写名字。 */
  readonly summary?: SettingsRowSummarySource | undefined;
}

/** 登记表里的一项：设置自己的，或者插件清单里来的。 */
export interface SettingsEntry {
  readonly id: string;
  /** 谁登记的：设置自己，或者挂进来的插件。 */
  readonly ownerId: string;
  readonly ownerName: DisplayText;
  readonly place: SettingsContribution['place'];
  readonly order: number | undefined;
  readonly title: DisplayText;
  readonly icon: string | undefined;
  /** 清单里写的跟谁走（只有页写）；没写按组。 */
  readonly follows: 'device' | 'host' | undefined;
  /** 这一页的子页列不列在左栏里（需求 0301）；子页、节都是 `false`。 */
  readonly hasSubpagesInNav: boolean;
  readonly content: string | undefined;
  readonly search: () => readonly SettingsSearchItem[];
  readonly badge: SettingsBadgeSource | undefined;
  readonly summary: SettingsRowSummarySource | undefined;
}

/** 设置自己的页（需求 0270）。 */
export const SETTINGS_PAGES = {
  general: 'openatelier.settings/general',
  appearance: 'openatelier.settings/appearance',
  fonts: 'openatelier.settings/fonts',
  shortcuts: 'openatelier.settings/shortcuts',
  plugins: 'openatelier.settings/plugins',
  about: 'openatelier.settings/about',
  hostOverview: 'openatelier.settings/host-overview',
} as const;

/**
 * 开放给别的插件挂的页（需求 0270）：系统插件能往这几页里插一节、挂子页。是设置对外的承诺，`docs/plugins.md` 有同一张表，
 * 只加不改：改名、删页要涨口子 `openatelier.settings/pages` 的大版本。
 */
export const OPEN_PAGES: ReadonlySet<string> = new Set([
  SETTINGS_PAGES.general,
  SETTINGS_PAGES.appearance,
]);

/** 这一组的页跟谁走：系统、组件跟这台设备，主机跟主机。 */
export function followsOf(group: SettingsGroup): 'device' | 'host' {
  return group === 'host' ? 'host' : 'device';
}
