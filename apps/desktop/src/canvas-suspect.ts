import type { UiSuspectRequest } from '@openatelier/protocol';

// 主进程判画布可疑、报给 host 以后自己做什么（需求 0267 一审 M1）

/** 页面停 1.5 秒让提示看清再重载（apps/web 的 page-ui-group.ts）；再多等 5 秒还没开始重载，主进程自己来。 */
export const PAGE_RELOAD_FALLBACK_MS = 6500;

/**
 * 主进程这一步：渲染进程卡死（`unresponsive`）时页面的脚本跑不动，交给它也没人接，主进程自己把渲染进程弄掉再重载（不管 host
 * 回不回重载、回没回：重载以后按版本组再走一遍）；15 秒没第一帧（`no-first-frame`）时页面还活着，把 host 的回答交给页面，
 * 要重载时主进程另开兜底计时，到时还没看到页面开始重载就自己来。
 */
export type SuspectAction =
  | { readonly kind: 'crash-and-reload' }
  | {
      readonly kind: 'hand-to-page';
      readonly shouldReload: boolean;
      readonly hasFallback: boolean;
    };

/** 照可疑的原因和 host 的回答（没回到是 `undefined`）定主进程这一步。 */
export function suspectActionOf(
  reason: UiSuspectRequest['reason'],
  shouldReload: boolean | undefined,
): SuspectAction | undefined {
  if (reason === 'unresponsive') {
    return { kind: 'crash-and-reload' };
  }
  if (shouldReload === undefined) {
    return undefined;
  }
  return { kind: 'hand-to-page', shouldReload, hasFallback: shouldReload };
}

/**
 * 交给页面重载以后，这一次导航算不算页面开始重载了（复审 R1）：只认主框架、换了文档的导航；子框架的加载、同一个文档里的跳转
 * 不算，不然兜底计时会被它们误清。
 */
export function isPageReloadStart(navigation: {
  readonly isMainFrame: boolean;
  readonly isSameDocument: boolean;
}): boolean {
  return navigation.isMainFrame && !navigation.isSameDocument;
}
