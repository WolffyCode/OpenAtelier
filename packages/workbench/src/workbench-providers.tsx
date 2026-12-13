import {
  appearanceFacadeOf,
  appUpdateFacadeOf,
  clientConfigFacadeOf,
  hostsFacadeOf,
  pluginMarketProviderOf,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  appearanceContract,
  clientAppUpdateContract,
  clientConfigContract,
  hostsContract,
  pluginMarketContract,
  safeModeContract,
  type PlatformCapabilities,
  type PluginPrefs,
  avoidContract,
  notificationsContract,
  settingsEntryContract,
  storageContract,
  windowContract,
} from '@openatelier/sdk';
import { componentsContract, overlaysContract, shortcutsContract } from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { followCheckForUpdatesMenu } from './app-update/check-updates-menu.ts';
import { CANVAS_COMMANDS } from './canvas/canvas-commands.ts';
import { CanvasRuntimeContext } from './canvas/canvas-runtime.ts';
import { componentsServiceOf } from './component-host/components-service.tsx';
import {
  CanvasUiStoreContext,
  createCanvasUiStore,
  type CanvasUiState,
} from './canvas/canvas-ui-store.ts';
import { readMinimapShown } from './canvas/minimap-prefs.ts';
import { ISLAND_COMMANDS } from './island/island-commands.ts';
import { readIslandPlacement } from './island/island-prefs.ts';
import { createIslandStore, IslandStoreContext, type IslandState } from './island/island-store.ts';
import { createAvoidArea } from './overlay/avoid-area.ts';
import { notificationsOf } from './overlay/notifications.ts';
import {
  createOverlayStore,
  overlaysApiOf,
  OverlayStoreContext,
  type OverlayState,
} from './overlay/overlay-store.ts';
import { storageServiceOf } from './persistence/storage-service.ts';
import { readPrefs, SHELL_PREFS_OWNER, ShellPrefsContext } from './prefs.ts';
import {
  safeModeControlOf,
  safeModeServiceOf,
  type SafeModeControl,
  type SafeModeServiceParts,
} from './safe-mode/safe-mode-control.ts';
import {
  createSafeModeStore,
  SafeModeStoreContext,
  type SafeModeState,
} from './safe-mode/safe-mode-store.ts';
import { KERNEL_COMMANDS } from './shortcuts/kernel-commands.ts';
import {
  createPageScopes,
  PageScopesContext,
  shortcutsServiceOf,
  type PageScopes,
} from './shortcuts/workbench-shortcuts.tsx';
import { windowServiceOf } from './window-chrome/window-controls.ts';
import { WorkbenchContext } from './workbench-context.ts';

// 工作台的装配处（需求 0263、0264、0273、0267、0269）：建四份界面状态（多的一份是内核的安全模式页），把内核页面侧的服务挂进内核（弹层、避让区、命令登记表和按键
// 分发、组件宿主、存储、通知、窗口），外壳的几块按主人登记自己的命令，再把运行时和界面状态按主人交下去。画布、浮岛还没变成插件时在这里装，它们一个个变成插件时从这里
// 拿掉；设置已经是插件（0269），设置入口由它提供。

/** 工作台的界面状态。 */
interface WorkbenchStores {
  readonly overlays: StoreApi<OverlayState>;
  readonly island: StoreApi<IslandState>;
  readonly canvas: StoreApi<CanvasUiState>;
  readonly safeMode: StoreApi<SafeModeState>;
}

/** 一个运行时装好的壳子：界面状态、本机偏好、正显示的那一页登记的按键。 */
interface WorkbenchShell {
  readonly stores: WorkbenchStores;
  readonly prefs: PluginPrefs;
  readonly pageScopes: PageScopes;
}

// 按主人登记外壳的命令，快捷键清单按这个先后列；画布的整窗面板盖着时不做事
function registerShellCommands(runtime: WorkbenchRuntime): void {
  const shortcuts = runtime.shellServices.kernelFacade(shortcutsContract);
  shortcuts.registerCommands(Object.values(KERNEL_COMMANDS));
  shortcuts.registerCommands(Object.values(CANVAS_COMMANDS), { isCoverable: true });
  shortcuts.registerCommands(Object.values(ISLAND_COMMANDS));
}

function assemble(runtime: WorkbenchRuntime): WorkbenchShell {
  const prefs = readPrefs(SHELL_PREFS_OWNER, (message, error) =>
    runtime.reportError(message, error),
  );
  const { shellServices } = runtime;
  const overlays = createOverlayStore();
  const overlaysApi = overlaysApiOf(overlays);
  shellServices.provide(overlaysContract, overlaysApi);
  shellServices.provide(avoidContract, createAvoidArea());
  const pageScopes = createPageScopes();
  shellServices.provide(shortcutsContract, shortcutsServiceOf(runtime.shortcuts, pageScopes));
  shellServices.provide(componentsContract, componentsServiceOf(runtime));
  shellServices.provide(storageContract, storageServiceOf(runtime.storage));
  shellServices.provide(
    notificationsContract,
    notificationsOf(overlaysApi, (message, error) => runtime.reportError(message, error)),
  );
  shellServices.provide(windowContract, windowServiceOf());
  shellServices.provide(
    pluginMarketContract,
    pluginMarketProviderOf({
      market: () => runtime.pluginMarket(),
      pluginTable: runtime.pluginTable,
    }),
  );
  shellServices.provide(
    appearanceContract,
    appearanceFacadeOf(runtime.themes, () => runtime.appearance()),
  );
  shellServices.provide(
    clientConfigContract,
    clientConfigFacadeOf(() => runtime.config()),
  );
  shellServices.provide(
    hostsContract,
    hostsFacadeOf(() => runtime.hosts(), runtime.revealLocalDataDirectory),
  );
  shellServices.provide(clientAppUpdateContract, appUpdateFacadeOf(runtime.appUpdate));
  registerShellCommands(runtime);
  const island = createIslandStore(
    {
      avoid: shellServices.kernelFacade(avoidContract),
      overlays: shellServices.kernelFacade(overlaysContract),
    },
    { placement: readIslandPlacement(prefs) },
  );
  const canvas = createCanvasUiStore({ isMinimapShown: readMinimapShown(prefs) });
  const safeMode = createSafeModeStore();
  shellServices.provide(safeModeContract, safeModeServiceOf(safeModePartsOf(runtime, safeMode)));
  followCheckForUpdatesMenu(runtime);
  return { stores: { overlays, island, canvas, safeMode }, prefs, pageScopes };
}

// 一个运行时只装一次：挂实现、登记命令都是副作用，React 的严格模式会把 useMemo 跑两遍
const shells = new WeakMap<WorkbenchRuntime, WorkbenchShell>();

/** 这个运行时装好的壳子；第一次取时装。 */
function workbenchShellOf(runtime: WorkbenchRuntime): WorkbenchShell {
  const existing = shells.get(runtime);
  if (existing !== undefined) {
    return existing;
  }
  const shell = assemble(runtime);
  shells.set(runtime, shell);
  return shell;
}

/**
 * 页面入口管安全模式页用的（需求 0267）：菜单、本机 host 的安全模式、版本组交来的画布起不来都从这里开它。跟工作台共用同一份
 * 状态（这个运行时装好的壳子），先于工作台画出来调也行。
 */
export function safeModeOf(runtime: WorkbenchRuntime): SafeModeControl {
  const { stores } = workbenchShellOf(runtime);
  return safeModeControlOf(safeModePartsOf(runtime, stores.safeMode));
}

/** 安全模式页服务和页面入口共用的：这一份页的状态、内核拿到的设置入口门面、工作台的日志。 */
function safeModePartsOf(
  runtime: WorkbenchRuntime,
  safeMode: StoreApi<SafeModeState>,
): SafeModeServiceParts {
  return {
    safeMode,
    settingsEntry: () => runtime.shellServices.kernelFacade(settingsEntryContract),
    reportError: (message, error) => runtime.reportError(message, error),
  };
}

/** 把运行时、平台能力、本机偏好和界面状态按主人交给下面。 */
export function WorkbenchProviders(props: {
  readonly runtime: WorkbenchRuntime;
  readonly platform: PlatformCapabilities;
  readonly children: ReactNode;
}): ReactNode {
  const { runtime, platform } = props;
  const services = useMemo(() => ({ runtime, platform }), [runtime, platform]);
  const { stores, prefs, pageScopes } = workbenchShellOf(runtime);
  return (
    <WorkbenchContext value={services}>
      <CanvasRuntimeContext value={runtime}>
        <ShellPrefsContext value={prefs}>
          <OverlayStoreContext value={stores.overlays}>
            <IslandStoreContext value={stores.island}>
              <CanvasUiStoreContext value={stores.canvas}>
                <SafeModeStoreContext value={stores.safeMode}>
                  <PageScopesContext value={pageScopes}>{props.children}</PageScopesContext>
                </SafeModeStoreContext>
              </CanvasUiStoreContext>
            </IslandStoreContext>
          </OverlayStoreContext>
        </ShellPrefsContext>
      </CanvasRuntimeContext>
    </WorkbenchContext>
  );
}
