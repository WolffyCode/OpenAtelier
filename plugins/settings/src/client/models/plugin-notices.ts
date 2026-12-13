import type { IndexStatus, MarketPlugin, PluginList, PluginNotice } from '@openatelier/sdk';
import {
  cardContextOf,
  hasProblem,
  isInstalled,
  repairOf,
  updatableIdsOf,
} from './plugin-cards.ts';

/*
 * 「界面插件」页签顶上的提示和左栏的角标（需求 0257，设计第 14.1、14.7 节，设置定稿第 4.4.2、4.4.9 节）。都是纯函数。
 */

/** 提示的颜色：红 = 出问题，黄 = 要留意（撤回、拉不到清单、没进废纸篓），蓝 = 告诉你一声。 */
export type NoticeTone = 'bad' | 'warn' | 'info';

/** 提示带的出路按钮。 */
export type NoticeAction =
  | 'details'
  | 'logs'
  | 'reload'
  | 'rollback'
  | 'update'
  | 'reinstall'
  | 'import'
  | 'update-all'
  | 'check';

/** 顶上的一条提示：host 推来的（能关），或者页面按列表算的（有新版本、拉不到清单，不能关）。 */
export interface NoticeView {
  /** 在这一排里认它：host 推来的是提示 id，页面算的是码（每种最多一条）。出路按钮按它找回这一条。 */
  readonly key: string;
  /** host 推来的提示的 id（能关）；页面算的没有。 */
  readonly id: string | undefined;
  readonly tone: NoticeTone;
  /** 按它选文案：host 的提示码，页面算的是 `updates-available`、`index-<原因>`、`index-missing`。 */
  readonly code: string;
  readonly params: Readonly<Record<string, string | number>>;
  readonly pluginId: string | undefined;
  readonly actions: readonly NoticeAction[];
  /**
   * 怎么写成一句话：`diagnostic` host 的提示按诊断码表写（`diag:<码>`），`page` 页面算的按 `notice:<码>` 写，
   * `uninstalled-personal` 卸载了个人插件另有一句（之后市场里留一张「以前装过」的卡）。
   */
  readonly wording: 'diagnostic' | 'page' | 'uninstalled-personal';
}

const BAD_CODES: ReadonlySet<string> = new Set([
  'fallback',
  'fallback-bundled',
  'fallback-none',
  'disabled-by-problem',
  'damaged',
  'partial-install',
  'operation-failed',
  'import-rejected',
  // 装过的插件一下子全没了：要亮设置入口的角标，用户才会来看（需求 0278）
  'store-reset',
]);
const WARN_CODES: ReadonlySet<string> = new Set(['withdrawn', 'pending-trash']);

// 每种提示带什么出路（设计第 14.7 节）；表里没有的只能关
const NOTICE_ACTIONS: Readonly<Record<string, readonly NoticeAction[]>> = {
  fallback: ['details', 'logs'],
  'fallback-bundled': ['details', 'logs'],
  'fallback-none': ['details', 'logs'],
  'disabled-by-problem': ['details', 'logs', 'reload', 'rollback'],
  withdrawn: ['details', 'rollback'],
  'partial-install': ['details'],
  'operation-failed': ['details'],
  damaged: ['details'],
  'bundled-applied': ['details', 'rollback'],
};

/** 一条 host 推来的提示是什么颜色；认不出的码当蓝的。 */
export function toneOfNotice(code: string): NoticeTone {
  if (BAD_CODES.has(code)) {
    return 'bad';
  }
  return WARN_CODES.has(code) ? 'warn' : 'info';
}

function actionsOf(notice: PluginNotice, list: PluginList): readonly NoticeAction[] {
  const { code } = notice.problem;
  const actions = Object.hasOwn(NOTICE_ACTIONS, code) ? (NOTICE_ACTIONS[code] ?? []) : [];
  const { pluginId } = notice;
  // 跟哪个插件都无关的提示没有「看详情」这类出路
  if (pluginId === undefined) {
    return [];
  }
  // 没留上一个版本的，不给「回到上一个版本」
  const plugin = list.plugins.find(({ id }) => id === pluginId);
  const hasPrevious = plugin?.previousVersion !== undefined;
  const offered = actions.filter((action) => action !== 'rollback' || hasPrevious);
  const repair = code === 'damaged' && plugin !== undefined ? repairActionOf(plugin) : undefined;
  return repair === undefined ? offered : [repair, ...offered];
}

// 文件被改过的那一条先给修的出路（需求 0260）：总清单里有新版本就更新，不然照卡上的（重新装一次、从本地导入…）
function repairActionOf(plugin: MarketPlugin): NoticeAction | undefined {
  if (plugin.hasUpdate) {
    return 'update';
  }
  return repairOf(plugin) ?? undefined;
}

function isPersonalUninstall(notice: PluginNotice): boolean {
  return notice.problem.code === 'uninstalled' && notice.problem.params?.['kind'] === 'personal';
}

function hostNoticeOf(notice: PluginNotice, list: PluginList): NoticeView {
  return {
    key: notice.id,
    id: notice.id,
    tone: toneOfNotice(notice.problem.code),
    code: notice.problem.code,
    params: { ...notice.problem.params },
    pluginId: notice.pluginId,
    actions: actionsOf(notice, list),
    wording: isPersonalUninstall(notice) ? 'uninstalled-personal' : 'diagnostic',
  };
}

/**
 * 拉不到清单的那一条（连不上、GitHub 报错带状态码、清单有问题），写原因和上次拉到的时间，带「重试」；从没拉到过的换一句
 * （`index-<原因>-never`），不留空括号。没出错是 undefined。
 */
function indexNoticeOf(index: IndexStatus): NoticeView | undefined {
  if (index.error === undefined) {
    return undefined;
  }
  const isNever = index.fetchedAt === null;
  const code = `index-${index.error.kind}${isNever ? '-never' : ''}`;
  return {
    key: code,
    id: undefined,
    tone: 'warn',
    code,
    params: {
      ...(index.error.status === undefined ? {} : { status: index.error.status }),
      ...(index.fetchedAt === null ? {} : { fetchedAt: index.fetchedAt }),
    },
    pluginId: undefined,
    actions: ['check'],
    wording: 'page',
  };
}

// 「n 个插件有新版本」数装着、有新版本的；「全部更新」只在有能更新的（不用先更新软件的）、又连得上的时候给
function canUpdateAll(list: PluginList): boolean {
  return updatableIdsOf(list).length > 0 && !cardContextOf(list).isOffline;
}

function updatesNoticeOf(list: PluginList): NoticeView | undefined {
  const count = updateCountOf(list);
  if (count === 0) {
    return undefined;
  }
  const code = 'updates-available';
  return {
    key: code,
    id: undefined,
    tone: 'info',
    code,
    params: { count },
    pluginId: undefined,
    actions: canUpdateAll(list) ? ['update-all'] : [],
    wording: 'page',
  };
}

const TONE_ORDER: readonly NoticeTone[] = ['bad', 'warn', 'info'];

/** 顶上的提示：红的在前、黄的、蓝的；同色的照 host 给的先后，页面算的排在同色的最后。 */
export function noticesOf(list: PluginList): NoticeView[] {
  const all = [
    ...list.notices.map((notice) => hostNoticeOf(notice, list)),
    indexNoticeOf(list.index),
    updatesNoticeOf(list),
  ].filter((notice) => notice !== undefined);
  return TONE_ORDER.flatMap((tone) => all.filter((notice) => notice.tone === tone));
}

/** 装着、有新版本的个数（左栏数字、顶上「n 个插件有新版本」、「全部更新（n）」）。 */
function updateCountOf(list: PluginList): number {
  return list.plugins.filter((plugin) => isInstalled(plugin) && plugin.hasUpdate).length;
}

/** 左栏「插件」后面的角标：有红色提示或有插件出问题是红点，不然是有新版本的个数，都没有不画。 */
export type PluginsBadge =
  { readonly kind: 'count'; readonly count: number } | { readonly kind: 'alert' };

export function badgeOf(list: PluginList | undefined): PluginsBadge | null {
  if (list === undefined) {
    return null;
  }
  const isAlarming =
    list.notices.some((notice) => toneOfNotice(notice.problem.code) === 'bad') ||
    list.plugins.some(hasProblem);
  if (isAlarming) {
    return { kind: 'alert' };
  }
  const count = updateCountOf(list);
  return count === 0 ? null : { kind: 'count', count };
}

/** 离上次拉到总清单超过这么久，打开页签就自己查一次（主人定，设计第 14.2 节）。 */
const AUTO_CHECK_AFTER_MS = 600_000;

/** 打开页签时要不要自己查一次：没在查，并且从没拉到过、或者上次拉到离现在超过 10 分钟。 */
export function shouldAutoCheck(index: IndexStatus, now: number): boolean {
  if (index.isChecking) {
    return false;
  }
  return index.fetchedAt === null || now - Date.parse(index.fetchedAt) > AUTO_CHECK_AFTER_MS;
}
