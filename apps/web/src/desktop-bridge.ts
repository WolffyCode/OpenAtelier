import {
  effectiveKeys,
  matchesShortcut,
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  type KeyboardSettings,
  type KeyPress,
} from '@openatelier/sdk/shortcut';

/**
 * 页面和 Mac 客户端主进程之间的约定：页面在 `globalThis` 上挂一个这个名字的函数，主进程关窗口、退出应用前
 * 调它，等它返回的 Promise 结束（页面把还没写的改动写进了存储）再关，最多等 {@link FLUSH_TIMEOUT_MS}。
 * 不用 preload 和 IPC：页面是同一份浏览器代码，主进程用 `executeJavaScript` 调就够了。
 */
export const PREPARE_TO_CLOSE = 'openatelierPrepareToClose';

/** 主进程最多等页面冲刷多久。 */
export const FLUSH_TIMEOUT_MS = 2000;

/** 本机 host 的地址和这次会话的窗口凭据。 */
export interface LocalHostEndpoint {
  readonly address: string;
  readonly credential: string;
}

/**
 * 本机 host 从哪来：Mac 客户端的 preload 放在页面里的 `openatelierLocalHost`（主进程拉起或接上 host 后给出地址和凭据，
 * 重新拉起换了端口时通知），或者 `pnpm dev:web` 交给开发页面的那一份。
 * preload 开着沙箱、只能是 CommonJS，引不了这里，它在 `apps/desktop/src/preload.cjs` 里照这个形状写。
 */
export interface LocalHostSource {
  current(): Promise<LocalHostEndpoint>;
  onChange(listener: (endpoint: LocalHostEndpoint) => void): () => void;
}

declare global {
  // 主进程按名字找它；页面没有 DOM 以外的入口，只能挂在 globalThis 上
  var openatelierPrepareToClose: (() => Promise<void>) | undefined;
  // Mac 客户端的 preload 经 contextBridge 放进来；浏览器页面里没有
  var openatelierLocalHost: LocalHostSource | undefined;
}

const FULL_SCREEN_SHORTCUT_ID = shortcutIdOf(SHELL_SHORTCUT_OWNER, 'toggleFullScreen');

/**
 * 这次按键是不是外壳的全屏键（需求 0025）。Mac 客户端主进程在页面之前截下它、切原生全屏：跟点绿灯是同一个状态，
 * 全屏时 Esc 照旧交给页面。不让页面用网页全屏：网页全屏时 Esc 被拿去退出全屏，点绿灯进的全屏页面也看不出来、退不掉。
 * 它在页面的按键分发之前就被截下，里层的快捷键盖不住它（需求 0045）。
 */
export function isFullScreenShortcut(press: KeyPress, keyboard: KeyboardSettings): boolean {
  const keys = effectiveKeys(
    FULL_SCREEN_SHORTCUT_ID,
    SHELL_SHORTCUTS.toggleFullScreen.keys,
    keyboard.overrides,
  );
  return keys.some((key) => matchesShortcut(key, press, keyboard.platform));
}
