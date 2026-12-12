import {
  appearanceFacadeOf,
  clientConfigFacadeOf,
  pluginMarketFacadeOf,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  appearanceContract,
  clientConfigContract,
  pluginMarketContract,
  safeModeContract,
  type PlatformCapabilities,
  type PluginPrefs,
} from '@openatelier/sdk';
import {
  avoidContract,
  componentsContract,
  notificationsContract,
  overlaysContract,
  settingsEntryContract,
  shortcutsContract,
  storageContract,
  windowContract,
} from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';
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
import { SETTINGS_COMMANDS } from './settings/settings-commands.ts';
import { settingsEntryOf } from './settings/settings-entry-of.ts';
import type { SystemSettingsLinks } from './settings/system-tabs/index.ts';
import { SettingsRuntimeContext } from './settings/settings-runtime.ts';
import {
  createSettingsUiStore,
  SettingsUiStoreContext,
  type SettingsUiState,
} from './settings/settings-ui-store.ts';
import { KERNEL_COMMANDS } from './shortcuts/kernel-commands.ts';
import {
  createPageScopes,
  PageScopesContext,
  shortcutsServiceOf,
  type PageScopes,
} from './shortcuts/workbench-shortcuts.tsx';
import { windowServiceOf } from './window-chrome/window-controls.ts';
import { WorkbenchContext } from './workbench-context.ts';

// 工作台的装配处（需求 0263、0264、0273、0267）：建五份界面状态（多的一份是内核的安全模式页），把内核页面侧的服务挂进内核（弹层、避让区、命令登记表和按键分发、
// 组件宿主、存储、通知、窗口；设置入口由设置那边实现、这里替它登记），外壳的几块按主人登记自己的命令，再把运行时和界面状态按主人交下去。画布、浮岛、设置还没变成插件时
// 在这里装，它们一个个变成插件时从这里拿掉。

/** 工作台的四份界面状态。 */
interface WorkbenchStores {
  readonly overlays: StoreApi<OverlayState>;
  readonly island: StoreApi<IslandState>;
  readonly canvas: StoreApi<CanvasUiState>;
  readonly settings: StoreApi<SettingsUiState>;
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
  shortcuts.registerCommands(Object.values(SETTINGS_COMMANDS));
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
    pluginMarketFacadeOf(() => runtime.pluginMarket()),
  );
  shellServices.provide(
    appearanceContract,
    appearanceFacadeOf(runtime.themes, () => runtime.appearance()),
  );
  shellServices.provide(
    clientConfigContract,
    clientConfigFacadeOf(() => runtime.config()),
  );
  registerShellCommands(runtime);
  const settings = createSettingsUiStore();
  shellServices.provide(settingsEntryContract, settingsEntryOf(runtime, settings));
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
  return { stores: { overlays, island, canvas, settings, safeMode }, prefs, pageScopes };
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

/**
 * 设置要的内核门面（需求 0283）：插件表和市场、外观、命令和键。先把这个运行时的壳子装好（门面在装壳子时挂上），再交出来；设置变成
 * 插件以后（0269）它自己 `ctx.services.use` 拿，这里就删。
 */
export function systemSettingsLinksOf(runtime: WorkbenchRuntime): SystemSettingsLinks {
  workbenchShellOf(runtime);
  const { shellServices } = runtime;
  return {
    pluginMarket: shellServices.kernelFacade(pluginMarketContract),
    appearance: shellServices.kernelFacade(appearanceContract),
    shortcuts: shellServices.kernelFacade(shortcutsContract),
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
        <SettingsRuntimeContext value={runtime}>
          <ShellPrefsContext value={prefs}>
            <OverlayStoreContext value={stores.overlays}>
              <IslandStoreContext value={stores.island}>
                <CanvasUiStoreContext value={stores.canvas}>
                  <SettingsUiStoreContext value={stores.settings}>
                    <SafeModeStoreContext value={stores.safeMode}>
                      <PageScopesContext value={pageScopes}>{props.children}</PageScopesContext>
                    </SafeModeStoreContext>
                  </SettingsUiStoreContext>
                </CanvasUiStoreContext>
              </IslandStoreContext>
            </OverlayStoreContext>
          </ShellPrefsContext>
        </SettingsRuntimeContext>
      </CanvasRuntimeContext>
    </WorkbenchContext>
  );
}
