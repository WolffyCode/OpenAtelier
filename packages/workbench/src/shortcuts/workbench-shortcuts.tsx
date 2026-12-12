import { type KeyboardSettings, type ShortcutBinding, type ShortcutScope } from '@openatelier/sdk';
import { type CollectScopes, isPointerDragging, ShortcutRoot } from '@openatelier/ui';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useIslandStore } from '../island/island-store.ts';
import { useOverlayStore } from '../overlay/overlay-store.ts';
import { useSettingsEntry } from '../settings-entry.ts';
import { ISLAND_COMMANDS } from '../island/island-commands.ts';
import { KERNEL_COMMANDS } from './kernel-commands.ts';
import { shellBinding } from './shell-bindings.ts';

// 工作台的快捷键分层（需求 0045），从里到外：外壳的菜单、确认框、拖动中 → 页签里组件画的弹层 → 焦点所在的卡当前页签的
// 组件 → 焦点卡 → 全局。中间那几层由正显示的那一页
// （画布或者设置，需求 0048）登记进来；打开设置、藏起浮层（需求 0195）在哪一页都能用，排在最外面

/** 没有快捷键、只拦住外层的弹层：外壳的菜单、确认框，拖动中，页签里组件画的弹层。 */
export const BLOCKING_POPUP: ShortcutScope = { layer: 'popup', isBlocking: true, bindings: [] };

// ⌘W 没人用时（关页签的键改掉了、画布不在）也截下、不做事：落到 Mac 客户端的默认菜单会关掉窗口，最后一个窗口关掉应用就
// 退出，正在跑的对话跟着停（需求 0052）。这是窗口的键，跟画布的「关页签」是两件事，所以内核自己写
const WINDOW_CLOSE_GUARD: ShortcutBinding = {
  id: 'openatelier.workbench/window-close-guard',
  keys: ['Meta+W'],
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
  const settings = useSettingsEntry();
  const overlays = useOverlayStore();
  const island = useIslandStore();
  const [pageScopes] = useState(createSlot);
  const { overrides } = props.keyboard;
  const toggleSettings = useCallback(() => settings.toggle({ isFromKeyboard: true }), [settings]);
  // 设置开着时 ⌘\ 被截下、不做事（设置界面重新设计第 6 节）：开之前收成圆点的，开着时还是圆点
  const toggleIslandCollapsed = useCallback(() => {
    if (!settings.isOpen()) {
      island.getState().toggleCollapsed();
    }
  }, [settings, island]);
  const collectScopes = useCallback<CollectScopes>(
    (target, scopeOf) => {
      const outermost: ShortcutScope = {
        layer: 'global',
        isBlocking: false,
        bindings: [
          shellBinding(KERNEL_COMMANDS.openSettings, overrides, toggleSettings),
          shellBinding(ISLAND_COMMANDS.hideOverlays, overrides, toggleIslandCollapsed),
          WINDOW_CLOSE_GUARD,
        ],
      };
      const page = [...(pageScopes.get()?.(target, scopeOf) ?? []), outermost];
      const { menu, confirmation } = overlays.getState();
      const isShellBusy = menu !== null || confirmation !== null || isPointerDragging();
      return isShellBusy ? [BLOCKING_POPUP, ...page] : page;
    },
    [overlays, pageScopes, overrides, toggleSettings, toggleIslandCollapsed],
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
