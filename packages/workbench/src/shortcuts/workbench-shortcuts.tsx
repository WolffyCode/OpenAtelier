import {
  SHELL_SHORTCUTS,
  type KeyboardSettings,
  type ShortcutBinding,
  type ShortcutScope,
} from '@openatelier/sdk';
import { isInShortcutPopup, ShortcutRoot, type CollectScopes } from '@openatelier/ui';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { isPointerDragging } from '../drag/pointer-drag.ts';
import { useUiStore } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { shellBinding } from './shell-bindings.ts';

// 工作台的快捷键分层（需求 0045），从里到外：插件弹层里再弹出来的菜单、确认框 → 插件弹层（或外壳的菜单、确认框、
// 拖动中）→ 页签里组件画的弹层 → 焦点所在的卡当前页签的组件 → 焦点卡 → 全局。中间那几层由正显示的那一页
// （画布或者设置，需求 0048）登记进来；打开设置、藏起浮层（需求 0195）在哪一页都能用，排在最外面

/** 插件弹层登记快捷键用的 key：同一时间只有一个插件弹层。 */
export const OVERLAY_SCOPE_KEY = 'openatelier.workbench/overlay';

/** 没有快捷键、只拦住外层的弹层：外壳的菜单、确认框，拖动中，页签里组件画的弹层。 */
export const BLOCKING_POPUP: ShortcutScope = { layer: 'popup', isBlocking: true, bindings: [] };

// ⌘W 没人用时（关页签的键改掉了）也截下、不做事：落到 Mac 客户端的默认菜单会关掉窗口，最后一个窗口关掉应用就退出，
// 正在跑的对话跟着停（需求 0052）
const WINDOW_CLOSE_GUARD: ShortcutBinding = {
  id: 'openatelier.workbench/window-close-guard',
  keys: SHELL_SHORTCUTS.closeTab.keys,
  run: () => undefined,
};

interface ScopesSlot {
  get(): CollectScopes | null;
  set(collect: CollectScopes | null): void;
}

const PageScopesContext = createContext<ScopesSlot | null>(null);

function createSlot(): ScopesSlot {
  let current: CollectScopes | null = null;
  return {
    get: () => current,
    set: (collect) => {
      current = collect;
    },
  };
}

/** 工作台的按键分发：弹层、外壳的菜单和拖动、打开设置在这里，中间那几层由正显示的那一页登记。 */
export function WorkbenchShortcuts(props: {
  readonly keyboard: KeyboardSettings;
  readonly onRecordingChange?: ((isRecording: boolean) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const { runtime } = useWorkbench();
  const ui = useUiStore();
  const [pageScopes] = useState(createSlot);
  const { overrides } = props.keyboard;
  const toggleSettings = useCallback(() => {
    if (!runtime.settings.getState().isOpen) {
      ui.getState().expectSettingsSearch();
    }
    runtime.settings.toggle();
  }, [runtime, ui]);
  // 设置开着时 ⌘\ 被截下、不做事（设置界面重新设计第 6 节）：开之前收成圆点的，开着时还是圆点
  const toggleIslandCollapsed = useCallback(() => {
    if (!runtime.settings.getState().isOpen) {
      ui.getState().toggleIslandCollapsed();
    }
  }, [runtime, ui]);
  const collectScopes = useCallback<CollectScopes>(
    (target, scopeOf) => {
      const outermost: ShortcutScope = {
        layer: 'global',
        isBlocking: false,
        bindings: [
          shellBinding('openSettings', overrides, toggleSettings),
          shellBinding('hideOverlays', overrides, toggleIslandCollapsed),
          WINDOW_CLOSE_GUARD,
        ],
      };
      const page = [...(pageScopes.get()?.(target, scopeOf) ?? []), outermost];
      if (runtime.overlays.current() !== undefined) {
        const overlay = scopeOf(OVERLAY_SCOPE_KEY) ?? BLOCKING_POPUP;
        // 焦点在插件弹层自己画的弹层里（右键菜单、确认框）：那是更里面的一层，插件弹层的快捷键这时不算
        return isInShortcutPopup(target) ? [BLOCKING_POPUP, overlay, ...page] : [overlay, ...page];
      }
      const { menu, confirmation } = ui.getState();
      const isShellBusy = menu !== null || confirmation !== null || isPointerDragging();
      return isShellBusy ? [BLOCKING_POPUP, ...page] : page;
    },
    [runtime, ui, pageScopes, overrides, toggleSettings, toggleIslandCollapsed],
  );
  return (
    <ShortcutRoot
      keyboard={props.keyboard}
      collectScopes={collectScopes}
      onRecordingChange={props.onRecordingChange}
    >
      <PageScopesContext value={pageScopes}>{props.children}</PageScopesContext>
    </ShortcutRoot>
  );
}

/**
 * 正显示的那一页（画布、设置）登记它那几层：焦点所在的卡里的弹层、页签内容，焦点卡，全局。换了、卸掉了就撤掉。
 * `isActive` 为假时不登记：画布被设置面板盖着时还挂着，按键归面板（需求 0219）。
 */
export function usePageScopes(collect: CollectScopes, isActive = true): void {
  const slot = useContext(PageScopesContext);
  if (slot === null) {
    throw new Error('usePageScopes 只能在 WorkbenchShortcuts 里面用');
  }
  useEffect(() => {
    if (!isActive) {
      return undefined;
    }
    slot.set(collect);
    return () => {
      if (slot.get() === collect) {
        slot.set(null);
      }
    };
  }, [slot, collect, isActive]);
}
