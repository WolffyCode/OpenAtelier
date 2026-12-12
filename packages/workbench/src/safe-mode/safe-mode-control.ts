import { toggleSettingsOrSafeMode } from '@openatelier/sdk';
import type {
  PageFacade,
  SafeModeApi,
  SafeModeOpenReason,
  SettingsEntryApi,
} from '@openatelier/sdk';
import type { StoreApi } from 'zustand/vanilla';
import type { LocalHostNote, SafeModeReason, SafeModeState } from './safe-mode-store.ts';

// ⌘, 和菜单「设置…」都算从键盘开（菜单项带着 ⌘, 这个键）
const FROM_KEYBOARD = { isFromKeyboard: true } as const;

const ONLINE = 'online';
// 插件经门面能开的唯一原因：别的原因（以安全模式启动、画布起不来）由内核自己开，插件开出来就是盖满、换不掉的页
const OPENABLE_REASON: SafeModeOpenReason = 'settings-missing';

/** 安全模式页服务要的：这一份页的状态、此刻的设置入口、记日志。 */
export interface SafeModeServiceParts {
  readonly safeMode: StoreApi<SafeModeState>;
  readonly settingsEntry: () => PageFacade<SettingsEntryApi>;
  readonly reportError: (message: string, error: unknown) => void;
}

/**
 * 内核页面侧服务 `openatelier.shell/safe-mode` 的实现（需求 0283）：只在「设置入口此刻真的不在」时开，原因只收 `settings-missing`。
 * 设置好好的时候谁也开不出这一页，有毛病的插件反复调也困不住人（复审 N1、N2）。不认识的原因记一条日志就不理，不抛给插件：调的一方
 * 是点击处理，抛出去只会从那里冒走，插件也做不了什么。设置入口在线时也不理、不记：⌘, 这些先看过入口再调，入口正好在这一刻回来
 * 是正常的先后。
 */
export function safeModeServiceOf(parts: SafeModeServiceParts): SafeModeApi {
  return {
    open: (reason) => {
      if (reason !== OPENABLE_REASON) {
        parts.reportError('安全模式页没开', new Error(`不认识的原因：${String(reason)}`));
        return;
      }
      if (parts.settingsEntry().status().state === ONLINE) {
        return;
      }
      parts.safeMode.getState().open(reason);
    },
  };
}

/** 页面入口（apps/web）管安全模式页用的：开它、记下本机 host 是不是安全模式、⌘, 那条路。 */
export interface SafeModeControl {
  open(reason: SafeModeReason): void;
  /**
   * 本机 host 的握手说的：是不是以安全模式起的（是的话页上的重新启动写「正常重新启动」）、版本组里担着角色的插件（插件表分段）。
   */
  noteLocalHost(localHost: LocalHostNote): void;
  /** 菜单「设置…」：跟按 ⌘, 同一条路。 */
  openSettings(): void;
}

/** 照这几样建页面入口用的控制。 */
export function safeModeControlOf(parts: SafeModeServiceParts): SafeModeControl {
  const { safeMode, settingsEntry } = parts;
  return {
    open: (reason) => safeMode.getState().open(reason),
    noteLocalHost: (localHost) => safeMode.getState().noteLocalHost(localHost),
    openSettings: () => {
      void toggleSettingsOrSafeMode(settingsEntry(), safeModeServiceOf(parts), FROM_KEYBOARD);
    },
  };
}
