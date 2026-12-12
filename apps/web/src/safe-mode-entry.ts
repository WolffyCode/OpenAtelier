import type { HostConnections } from '@openatelier/sdk';
import type { SafeModeActions, SafeModeControl } from '@openatelier/workbench';
import type { SafeModeBridge } from './desktop-bridge.ts';

// 页面入口这一侧的安全模式页（需求 0267）：本机 host 以安全模式起的，这个窗口还没点过「进画布」就先出安全模式页；Mac 客户端菜单的
// 「插件恢复…」「设置…」从 preload 来；页上的重新启动、打开日志文件夹交回主进程。「进画布」记在 sessionStorage：整页重载还在、
// 新开的窗口是新的（跟窗口 id 一样）

const ENTERED_CANVAS_KEY = 'openatelier:safe-mode-entered-canvas';
const ENTERED = '1';

type SessionStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * 跟着本机 host：握手说它是不是安全模式起的、版本组里担着角色的插件，记下（页上写「正常重新启动」、插件表分段）；
 * 以安全模式起的，这个窗口这次还没进过画布就开安全模式页。
 * 远端 host 不看：安全模式页只管本机主机。
 * @returns 不再跟着的函数
 */
export function followSafeModeHost(
  hosts: Pick<HostConnections, 'list' | 'subscribe'>,
  parts: { readonly control: SafeModeControl; readonly session: SessionStorage },
): () => void {
  let last = '';
  let isLastSafeMode = false;
  const check = (): void => {
    const local = hosts.list().find((info) => info.isLocal && info.safeMode !== null);
    const isSafeMode = local?.safeMode === true;
    const uiGroup = local?.uiGroup ?? null;
    const now = JSON.stringify([isSafeMode, uiGroup?.plugins, uiGroup?.requiredRoles]);
    if (now === last) {
      return;
    }
    last = now;
    parts.control.noteLocalHost({ isSafeMode, uiGroup });
    const isNewlySafe = isSafeMode && !isLastSafeMode;
    isLastSafeMode = isSafeMode;
    if (isNewlySafe && parts.session.getItem(ENTERED_CANVAS_KEY) !== ENTERED) {
      parts.control.open('safe-start');
    }
  };
  check();
  return hosts.subscribe(check);
}

/** Mac 客户端菜单的两项交给安全模式页：「插件恢复…」开它，「设置…」跟 ⌘, 同一条路。浏览器页面里没有桥，什么都不做。 */
export function followSafeModeMenu(
  bridge: SafeModeBridge | undefined,
  control: SafeModeControl,
): () => void {
  if (bridge === undefined) {
    return () => undefined;
  }
  const stopOpen = bridge.onOpen(() => control.open('requested'));
  const stopSettings = bridge.onOpenSettings(() => control.openSettings());
  return () => {
    stopOpen();
    stopSettings();
  };
}

/** 交给安全模式页的动作：重新载入、拷贝、「进画布」记一笔；Mac 客户端里多重新启动、打开日志文件夹。 */
export function safeModeActionsOf(parts: {
  readonly bridge: SafeModeBridge | undefined;
  readonly session: SessionStorage;
  readonly reloadPage: () => void;
  readonly copyText: (text: string) => Promise<void>;
}): SafeModeActions {
  const { bridge, session } = parts;
  return {
    reloadPage: parts.reloadPage,
    copyText: parts.copyText,
    onEnterCanvas: () => session.setItem(ENTERED_CANVAS_KEY, ENTERED),
    desktop:
      bridge === undefined
        ? undefined
        : {
            restart: (isSafeMode) => bridge.restart(isSafeMode),
            openLogFolder: () => bridge.openLogFolder(),
          },
  };
}
