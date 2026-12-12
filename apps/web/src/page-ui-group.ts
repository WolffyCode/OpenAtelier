import type { PagePluginsParts, UiGroupNotice } from '@openatelier/client-core';
import type { PageStartupBridge } from './desktop-bridge.ts';
import { windowIdOf } from './window-id.ts';

// 界面系统插件起不来、要整页重载时，先让提示在屏幕上停这么久再重载：不然用户只看到一闪，不知道发生了什么（需求 0265）
const RELOAD_NOTICE_MS = 1500;
// 主进程判画布可疑、host 换下了它：跟画布超时没起来说同一句（需求 0267）
const SUSPECT_NOTICE: UiGroupNotice = { role: 'canvas', kind: 'timed-out' };

/**
 * {@link PageUiGroup.showNoticesIn} 要的：提示出在哪（工作台建好以后的提示）、画布没得退时开安全模式页。入口按工作台接好，
 * 这里不碰工作台。
 */
interface NoticePlace {
  readonly show: (notice: UiGroupNotice) => void;
  readonly openCanvasUnavailable: () => void;
}

/** 页面入口这一侧的界面系统插件版本组（需求 0265）。 */
export interface PageUiGroup {
  /** 这个窗口是谁：整页重载还是它，host 按它发版本组。 */
  readonly windowId: string;
  /** 交给插件机制的：提示、整页重载、画布没得退时怎么办、窗口看不看得见、Mac 客户端主进程那一侧。 */
  readonly parts: PagePluginsParts['uiGroup'];
  /**
   * 工作台建好以后：提示从此出在它上面，画布没得退时开它的安全模式页（本机 host 是工作台建好以后才接上的，界面插件也就是那以后
   * 才起）；Mac 客户端主进程判画布可疑以后的回答也从此接上。
   */
  showNoticesIn(place: NoticePlace): void;
  /** 内核页面的根第一次提交了：告诉 Mac 客户端主进程（浏览器页面里没有）。 */
  reportPageReady(): void;
}

/**
 * 这个窗口的页面那几样：存窗口 id 的地方、Mac 客户端主进程的桥（浏览器页面里没有）、整页重载、窗口看不看得见、有没有本机 host
 * 要连。
 */
export interface PageUiGroupParts {
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>;
  readonly startup: PageStartupBridge | undefined;
  readonly reload: () => void;
  readonly isPageHidden: () => boolean;
  readonly hasLocalHost: boolean;
}

/**
 * Mac 客户端主进程判画布可疑、报给 host 以后，按 host 的回答做（需求 0267，0265 审核 S5）：要重载就先说一句「画布没起来，正在
 * 重新载入界面」再重载；不重载就把画布交给安全模式页。
 */
export function answerCanvasSuspect(
  shouldReload: boolean,
  parts: {
    readonly show: (notice: UiGroupNotice) => void;
    readonly reloadPage: () => void;
    readonly onCanvasUnavailable: () => void;
  },
): void {
  if (!shouldReload) {
    parts.onCanvasUnavailable();
    return;
  }
  parts.show(SUSPECT_NOTICE);
  parts.reloadPage();
}

/** 接好这个窗口的界面系统插件版本组。 */
export function createPageUiGroup(page: PageUiGroupParts): PageUiGroup {
  const windowId = windowIdOf(page.storage);
  const { startup } = page;
  let place: NoticePlace | undefined;
  const show = (notice: UiGroupNotice): void => place?.show(notice);
  // 先停一会儿让提示看得清，再整页重载
  const reloadPage = (): void => {
    setTimeout(page.reload, RELOAD_NOTICE_MS);
  };
  // 画布起不来、也没有可退的了（需求 0267）：窗口里只剩安全模式页
  const onCanvasUnavailable = (): void => place?.openCanvasUnavailable();
  return {
    windowId,
    parts: {
      notify: show,
      reloadPage,
      onCanvasUnavailable,
      isPageHidden: page.isPageHidden,
      firstFrames: startup,
      hasLocalHost: page.hasLocalHost,
    },
    showNoticesIn: (given) => {
      place = given;
      startup?.onCanvasSuspect((shouldReload) =>
        answerCanvasSuspect(shouldReload, { show, reloadPage, onCanvasUnavailable }),
      );
    },
    reportPageReady: () => startup?.reportPageReady(windowId),
  };
}
