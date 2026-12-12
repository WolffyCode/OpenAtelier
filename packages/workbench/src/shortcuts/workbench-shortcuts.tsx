import { type KeyboardSettings, type ShortcutBinding, type ShortcutScope } from '@openatelier/sdk';
import {
  BLOCKING_POPUP,
  isPointerDragging,
  settingsEntryContract,
  shellBinding,
  ShortcutRoot,
  type CollectScopes,
  type ShortcutsApi,
} from '@openatelier/ui';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import type { ShortcutCatalogService } from '@openatelier/client-core';
import { useIslandStore } from '../island/island-store.ts';
import { useOverlayStore } from '../overlay/overlay-store.ts';
import { toggleSettingsOrSafeMode } from '../safe-mode/safe-mode-control.ts';
import {
  isCoveringReason,
  useSafeModeStore,
  type SafeModeState,
} from '../safe-mode/safe-mode-store.ts';
import { useShellService } from '../shell-service.ts';
import { ISLAND_COMMANDS } from '../island/island-commands.ts';
import { KERNEL_COMMANDS } from './kernel-commands.ts';

// 工作台的快捷键分层（需求 0045），从里到外：外壳的菜单、确认框、拖动中 → 页签里组件画的弹层 → 焦点所在的卡当前页签的
// 组件 → 焦点卡 → 全局。中间那几层由正显示的那一页
// （画布或者设置，需求 0048）登记进来；打开设置、藏起浮层（需求 0195）在哪一页都能用，排在最外面

// ⌘W 没人用时（关页签的键改掉了、画布不在）也截下、不做事：落到 Mac 客户端的默认菜单会关掉窗口，最后一个窗口关掉应用就
// 退出，正在跑的对话跟着停（需求 0052）。这是窗口的键，跟画布的「关页签」是两件事，所以内核自己写
const WINDOW_CLOSE_GUARD: ShortcutBinding = {
  id: 'openatelier.workbench/window-close-guard',
  keys: ['Meta+W'],
  run: () => undefined,
};

/** 正显示的那一页登记的那几层：同一时刻只认最后登记的那一页。 */
export interface PageScopes {
  get(): CollectScopes | null;
  set(collect: CollectScopes): () => void;
}

/** 建一份「正显示的那一页登记的那几层」；每个工作台一份。 */
export function createPageScopes(): PageScopes {
  let current: CollectScopes | null = null;
  return {
    get: () => current,
    set: (collect) => {
      current = collect;
      return () => {
        if (current === collect) {
          current = null;
        }
      };
    },
  };
}

/** 命令登记表和按键分发服务 `openatelier.shell/shortcuts` 的实现（需求 0264、0273）。 */
export function shortcutsServiceOf(
  catalog: ShortcutCatalogService,
  pageScopes: PageScopes,
): ShortcutsApi {
  return {
    registerCommands: (commands, options) => catalog.registerCommands(commands, options),
    registeredCommands: () => catalog.registeredCommands(),
    globalShortcuts: () => catalog.globalShortcuts(),
    setPageScopes: (collect) => pageScopes.set(collect),
  };
}

/** 工作台的「正显示的那一页登记的那几层」：按键分发从这里读。 */
export const PageScopesContext = createContext<PageScopes | null>(null);

const SAFE_MODE_ESCAPE = 'openatelier.workbench/safe-mode-escape';
const ESCAPE_KEYS = ['Escape'];

/**
 * 安全模式页开着时的那一层（需求 0267）：挡住它下面的键；浮着时 Esc 是「先回画布」，盖满时 Esc 不做事。关着是 `undefined`。
 */
function safeModeScopeOf(state: SafeModeState): ShortcutScope | undefined {
  const { reason } = state;
  if (reason === null) {
    return undefined;
  }
  const bindings = isCoveringReason(reason)
    ? []
    : [{ id: SAFE_MODE_ESCAPE, keys: ESCAPE_KEYS, run: () => state.close() }];
  return { layer: 'popup', isBlocking: true, bindings };
}

/** 工作台的按键分发：弹层、外壳的菜单和拖动、打开设置在这里，中间那几层由正显示的那一页登记。 */
export function WorkbenchShortcuts(props: {
  readonly keyboard: KeyboardSettings;
  readonly onRecordingChange?: ((isRecording: boolean) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const settings = useShellService(settingsEntryContract);
  const overlays = useOverlayStore();
  const island = useIslandStore();
  const pageScopes = useContext(PageScopesContext);
  if (pageScopes === null) {
    throw new Error('WorkbenchShortcuts 只能在 WorkbenchProviders 里面用');
  }
  const safeMode = useSafeModeStore();
  const { overrides } = props.keyboard;
  // ⌘,：设置入口不在时开安全模式页（需求 0267）
  const toggleSettings = useCallback(
    () => toggleSettingsOrSafeMode(settings, safeMode),
    [settings, safeMode],
  );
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
      // 安全模式页开着时它在最上面：画布、设置那几层都不收键，只剩它自己的 Esc 和最外层
      const safeModeScope = safeModeScopeOf(safeMode.getState());
      const page =
        safeModeScope === undefined
          ? [...(pageScopes.get()?.(target, scopeOf) ?? []), outermost]
          : [safeModeScope, outermost];
      const { menu, confirmation } = overlays.getState();
      const isShellBusy = menu !== null || confirmation !== null || isPointerDragging();
      return isShellBusy ? [BLOCKING_POPUP, ...page] : page;
    },
    [overlays, pageScopes, overrides, toggleSettings, toggleIslandCollapsed, safeMode],
  );
  return (
    <ShortcutRoot
      keyboard={props.keyboard}
      collectScopes={collectScopes}
      onRecordingChange={props.onRecordingChange}
    >
      {props.children}
    </ShortcutRoot>
  );
}
