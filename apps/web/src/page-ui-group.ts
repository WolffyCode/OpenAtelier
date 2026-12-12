import type { PagePluginsParts, UiGroupNotice, WorkbenchRuntime } from '@openatelier/client-core';
import type { Locale } from '@openatelier/sdk';
import { showUiGroupNotice } from '@openatelier/workbench';
import { windowIdOf } from './window-id.ts';

// 界面系统插件起不来、要整页重载时，先让提示在屏幕上停这么久再重载：不然用户只看到一闪，不知道发生了什么（需求 0265）
const RELOAD_NOTICE_MS = 1500;

/** {@link PageUiGroup.showNoticesIn} 要的：在哪个工作台、用什么语言出提示，「恢复插件…」没打开时记在哪。 */
interface NoticePlace {
  readonly runtime: WorkbenchRuntime;
  readonly locale: () => Locale;
  readonly onError: (error: unknown) => void;
}

/** 页面入口这一侧的界面系统插件版本组（需求 0265）。 */
export interface PageUiGroup {
  /** 这个窗口是谁：整页重载还是它，host 按它发版本组。 */
  readonly windowId: string;
  /** 交给插件机制的：提示、整页重载、画布没得退时怎么办、窗口看不看得见、Mac 客户端主进程那一侧。 */
  readonly parts: PagePluginsParts['uiGroup'];
  /** 工作台建好以后：提示从此出在它上面（本机 host 是工作台建好以后才接上的，界面插件也就是那以后才起）。 */
  showNoticesIn(place: NoticePlace): void;
  /** 内核页面的根第一次提交了：告诉 Mac 客户端主进程（浏览器页面里没有）。 */
  reportPageReady(): void;
}

/** 接好这个窗口的界面系统插件版本组。 */
export function createPageUiGroup(): PageUiGroup {
  const windowId = windowIdOf(sessionStorage);
  const startup = globalThis.openatelierPageStartup;
  let show: ((notice: UiGroupNotice) => void) | undefined;
  return {
    windowId,
    parts: {
      notify: (notice) => show?.(notice),
      reloadPage: () => setTimeout(() => location.reload(), RELOAD_NOTICE_MS),
      // 安全模式页随需求 0267；这之前只出提示，画布还在壳子里
      onCanvasUnavailable: () => show?.({ role: 'canvas', kind: 'missing' }),
      isPageHidden: () => document.hidden,
      firstFrames: startup,
    },
    showNoticesIn: ({ runtime, locale, onError }) => {
      show = (notice) => showUiGroupNotice(notice, { runtime, locale: locale(), onError });
    },
    reportPageReady: () => startup?.reportPageReady(windowId),
  };
}
