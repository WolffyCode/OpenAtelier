import { z } from 'zod';
import { pluginIdOfService } from './contract.ts';
import { displayTextSchema } from './display-text.ts';
import type { PluginKind } from './plugin-kinds.ts';

/**
 * 插件往设置里挂的页、子页、一节（需求 0270）：清单 `contributes.settingsTabs` 里静态写好，设置建左栏、搜索时只读它，不叫醒插件；
 * 点开那一页才挂 `content`、由内核按 `component:` 叫醒插件。线上数据（装、注册都读），所以在协议里。
 */

/** 设置左栏的三组：系统（跟设备）、组件（各组件在这台设备上的偏好）、主机（跟主机）。 */
export const SETTINGS_GROUPS = ['system', 'components', 'host'] as const;

/** 设置左栏的一组，见 {@link SETTINGS_GROUPS}。 */
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

/** 一页的设置跟谁走：存在这台设备上，还是存在主机上。 */
export const SETTINGS_FOLLOWS = ['device', 'host'] as const;

const searchItemSchema = z.object({
  id: z.string().min(1),
  title: displayTextSchema,
  keywords: z.array(displayTextSchema).optional(),
});

/** 清单里的一条，见 {@link SettingsContribution}。 */
export const settingsContributionSchema = z.object({
  /** `<插件 id>/<名字>`。 */
  id: z.string().min(1),
  /** 在某个组里新开一页、在某一页下面挂子页、往某一页（或子页）的第一层插一节。 */
  place: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('page'), group: z.enum(SETTINGS_GROUPS) }),
    z.object({ kind: z.literal('subpage'), parent: z.string().min(1) }),
    z.object({ kind: z.literal('section'), page: z.string().min(1) }),
  ]),
  /** 同一个位置里的先后，小的在前；不写的排在写了的后面，按 id 排（登记表不知道用的是哪种语言，排不了标题）。 */
  order: z.number().optional(),
  title: displayTextSchema,
  icon: z.string().min(1).optional(),
  /** 只有新开一页能写；不写按组：系统、组件跟设备，主机跟主机。子页、节跟着父页走。 */
  follows: z.enum(SETTINGS_FOLLOWS).optional(),
  /** 只有新开一页能写：这一页的子页也列在设置左栏里（需求 0301）；不写只列这一页，子页从这一页的第一层点进去。 */
  hasSubpagesInNav: z.boolean().optional(),
  /** 这一页（这一节）的根组件，自己登记的组件 id。 */
  content: z.string().min(1),
  /** 能被搜到的项，静态写在清单里：搜索时不叫醒插件。 */
  search: z.array(searchItemSchema).optional(),
});

/** 插件往设置里挂的一条（需求 0270）。 */
export type SettingsContribution = z.output<typeof settingsContributionSchema>;

/** 挂这些条目的插件：是谁、哪一种。 */
export interface SettingsContributor {
  readonly id: string;
  readonly kind?: PluginKind | undefined;
}

/** 一条问题：哪一条、哪里不对。 */
export interface SettingsContributionProblem {
  readonly tabId: string;
  readonly message: string;
}

function isOwnName(pluginId: string, name: string): boolean {
  return pluginIdOfService(name) === pluginId;
}

function followsProblem(tab: SettingsContribution): string | undefined {
  if (tab.follows === undefined) {
    return undefined;
  }
  if (tab.place.kind !== 'page') {
    return 'follows 只有新开一页能写：子页、节跟着父页走';
  }
  const isSystemOnHost = tab.place.group === 'system' && tab.follows === 'host';
  return isSystemOnHost ? '系统组的页都跟设备走，不能写 follows: host' : undefined;
}

function hasSubpagesInNavProblem(tab: SettingsContribution): string | undefined {
  const isOnPageOnly = tab.hasSubpagesInNav === undefined || tab.place.kind === 'page';
  return isOnPageOnly ? undefined : 'hasSubpagesInNav 只有新开一页能写：子页、节不往左栏里放东西';
}

// 挂到自己名下的：子页的父页、节所在的页要是同一份清单里写了的；树最多三级，子页只挂在页下面
function ownParentProblem(
  tab: SettingsContribution,
  parent: string,
  tabs: readonly SettingsContribution[],
): string | undefined {
  const target = tabs.find((each) => each.id === parent);
  if (target === undefined) {
    return `挂到的页 ${parent} 不在这份清单里`;
  }
  const isSubpageUnderSubpage = tab.place.kind === 'subpage' && target.place.kind !== 'page';
  if (isSubpageUnderSubpage) {
    return `子页只能挂在页下面，${parent} 不是页`;
  }
  return target.place.kind === 'section' ? `${parent} 是一节，不能往里挂` : undefined;
}

// 挂到别人名下的：只有系统插件能，而且只能挂到开放出来的页
function foreignParentProblem(
  contributor: SettingsContributor,
  parent: string,
  isOpenPage: (pageId: string) => boolean,
): string | undefined {
  if (contributor.kind !== 'system') {
    return `只有系统插件能挂到别的插件的页 ${parent} 下面：第三方插件只能挂在自己的页下面`;
  }
  return isOpenPage(parent) ? undefined : `${parent} 不是设置开放给别人挂的页`;
}

function placeProblem(
  contributor: SettingsContributor,
  tab: SettingsContribution,
  context: SettingsContributionContext,
): string | undefined {
  const { place } = tab;
  if (place.kind === 'page') {
    const isThirdPartyInSystem = place.group === 'system' && contributor.kind !== 'system';
    return isThirdPartyInSystem ? '第三方插件只能在「组件」「主机」组开页' : undefined;
  }
  const parent = place.kind === 'subpage' ? place.parent : place.page;
  return isOwnName(contributor.id, parent)
    ? ownParentProblem(tab, parent, context.tabs)
    : foreignParentProblem(contributor, parent, context.isOpenPage);
}

/** 核一份清单的条目要的：同一份清单的全部条目，挂到别人名下的那一页开不开放。 */
interface SettingsContributionContext {
  readonly tabs: readonly SettingsContribution[];
  readonly isOpenPage: (pageId: string) => boolean;
}

function tabProblems(
  contributor: SettingsContributor,
  tab: SettingsContribution,
  context: SettingsContributionContext,
): string[] {
  const problems = [
    isOwnName(contributor.id, tab.id) ? undefined : `${tab.id} 不在 ${contributor.id} 名下`,
    isOwnName(contributor.id, tab.content) ? undefined : `内容 ${tab.content} 不是自己的组件`,
    followsProblem(tab),
    hasSubpagesInNavProblem(tab),
    placeProblem(contributor, tab, context),
  ];
  return problems.filter((problem) => problem !== undefined);
}

/**
 * 谁能挂在哪（需求 0270）：id、内容在自己名下；`follows`、`hasSubpagesInNav` 只有页写；第三方插件只能在「组件」「主机」组开页、只能挂在自己的页下面；
 * 系统插件还能开「系统」组的页、挂到别人开放的页（`isOpenPage` 说哪些开放）。打包、装的时候和设置注册时各核一次，都用这一份。
 */
export function settingsContributionProblems(
  contributor: SettingsContributor,
  tabs: readonly SettingsContribution[],
  isOpenPage: (pageId: string) => boolean,
): SettingsContributionProblem[] {
  const context = { tabs, isOpenPage };
  const seen = new Set<string>();
  const problems: SettingsContributionProblem[] = [];
  for (const tab of tabs) {
    if (seen.has(tab.id)) {
      problems.push({ tabId: tab.id, message: `${tab.id} 写了两条` });
    }
    seen.add(tab.id);
    const messages = tabProblems(contributor, tab, context);
    problems.push(...messages.map((message) => ({ tabId: tab.id, message })));
  }
  return problems;
}
