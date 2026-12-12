import {
  type KeyboardSettings,
  type PageFacade,
  type ShortcutBinding,
  type ShortcutOverrides,
  type ShortcutScope,
  safeModeContract,
} from '@openatelier/sdk';
import {
  BLOCKING_POPUP,
  isPointerDragging,
  isSettingsOpenNow,
  settingsEntryContract,
  shellBinding,
  shortcutsContract,
  ShortcutRoot,
  withEffectiveKeys,
  type CollectScopes,
  type SettingsEntryApi,
  type ShortcutsApi,
  toggleSettingsOrSafeMode,
} from '@openatelier/ui';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import type { ShortcutCatalogService } from '@openatelier/client-core';
import { useIslandStore } from '../island/island-store.ts';
import { useOverlayStore } from '../overlay/overlay-store.ts';
import {
  isCoveringReason,
  useSafeModeStore,
  type SafeModeState,
} from '../safe-mode/safe-mode-store.ts';
import { useShellService } from '../shell-service.ts';
import { useWorkbench } from '../workbench-context.ts';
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
    list: () => catalog.list(),
    subscribe: (listener) => catalog.subscribe(listener),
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

function doNothing(): void {}

/**
 * 整窗面板盖着画布时，画布的键在最外面截下、不做事（需求 0089、0265）：命令登记表里整窗面板盖着时不做事的那些，连同插件登记的
 * 全局快捷键。没人截的话 Mac 客户端里 ⌘W 会落到默认菜单去关窗口。由内核自己加在最外面，不经「正显示的那一页」那个槽：设置挂到
 * 面板层以后，它自己那几层也要登记进那个槽，两边抢同一个槽最后只剩一个（0265 解冲突审核 J1，需求 0283）。
 */
function coveredCanvasScopeOf(
  shortcuts: Pick<ShortcutsApi, 'registeredCommands' | 'globalShortcuts'>,
  overrides: ShortcutOverrides,
): ShortcutScope {
  return {
    layer: 'global',
    isBlocking: false,
    bindings: [
      ...shortcuts
        .registeredCommands()
        .filter(({ isCoverable }) => isCoverable)
        .map((command) => shellBinding(command, overrides, doNothing)),
      ...withEffectiveKeys(shortcuts.globalShortcuts(), overrides).map((binding) => ({
        ...binding,
        run: doNothing,
      })),
    ],
  };
}

/**
 * 「正显示的那一页」登记的那几层此刻怎么用（需求 0283）：设置开着就是设置登记的那几层（它开着时最后登记，槽里就是它的）；面板层
 * 有别人、设置没开，槽里留的还是画布那几层，一层都不用；这两种都在外面垫上截下画布键的那一层。没盖着原样用。
 */
function useCurrentPageScopes(overrides: ShortcutOverrides): CollectScopes {
  const settings: PageFacade<SettingsEntryApi> = useShellService(settingsEntryContract);
  const shortcuts = useShellService(shortcutsContract);
  const { runtime } = useWorkbench();
  const registered = useContext(PageScopesContext);
  if (registered === null) {
    throw new Error('WorkbenchShortcuts 只能在 WorkbenchProviders 里面用');
  }
  return useCallback(
    (target, scopeOf) => {
      const pageScopes = registered.get()?.(target, scopeOf) ?? [];
      if (isSettingsOpenNow(settings)) {
        return [...pageScopes, coveredCanvasScopeOf(shortcuts, overrides)];
      }
      const isPanelShown = runtime.windowLayers.occupantOf('panel') !== undefined;
      return isPanelShown ? [coveredCanvasScopeOf(shortcuts, overrides)] : pageScopes;
    },
    [settings, shortcuts, runtime, overrides, registered],
  );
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
  const safeMode = useSafeModeStore();
  const safeModePage = useShellService(safeModeContract);
  const { overrides } = props.keyboard;
  const currentPageScopes = useCurrentPageScopes(overrides);
  // ⌘,：设置入口不在时开安全模式页（需求 0267）
  const toggleSettings = useCallback(
    () => toggleSettingsOrSafeMode(settings, safeModePage, { isFromKeyboard: true }),
    [settings, safeModePage],
  );
  // 设置开着时 ⌘\ 被截下、不做事（设置界面重新设计第 6 节）：开之前收成圆点的，开着时还是圆点
  const toggleIslandCollapsed = useCallback(() => {
    if (!isSettingsOpenNow(settings)) {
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
          ? [...currentPageScopes(target, scopeOf), outermost]
          : [safeModeScope, outermost];
      const { menu, confirmation } = overlays.getState();
      const isShellBusy = menu !== null || confirmation !== null || isPointerDragging();
      return isShellBusy ? [BLOCKING_POPUP, ...page] : page;
    },
    [overlays, overrides, toggleSettings, toggleIslandCollapsed, safeMode, currentPageScopes],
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
