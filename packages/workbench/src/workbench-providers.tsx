import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { PlatformCapabilities } from '@openatelier/sdk';
import {
  avoidContract,
  overlaysContract,
  settingsEntryContract,
  shortcutsContract,
} from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { CANVAS_COMMANDS } from './canvas/canvas-commands.ts';
import { CanvasRuntimeContext } from './canvas/canvas-runtime.ts';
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
import {
  createOverlayStore,
  overlaysApiOf,
  OverlayStoreContext,
  type OverlayState,
} from './overlay/overlay-store.ts';
import { readPrefs, SHELL_PREFS_OWNER, ShellPrefsContext, type Prefs } from './prefs.ts';
import { SETTINGS_COMMANDS } from './settings/settings-commands.ts';
import { settingsEntryOf } from './settings/settings-entry-of.ts';
import { SettingsRuntimeContext } from './settings/settings-runtime.ts';
import {
  createSettingsUiStore,
  SettingsUiStoreContext,
  type SettingsUiState,
} from './settings/settings-ui-store.ts';
import { KERNEL_COMMANDS } from './shortcuts/kernel-commands.ts';
import { WorkbenchContext } from './workbench-context.ts';

// 工作台的装配处（需求 0263、0264）：建四份界面状态，把内核页面侧的服务挂进内核（弹层、避让区、命令登记表；设置入口由设置
// 那边实现、这里替它登记），外壳的几块按主人登记自己的命令，再把运行时和界面状态按主人交下去。画布、浮岛、设置还没变成插件时
// 在这里装，它们一个个变成插件时从这里拿掉。

/** 工作台的四份界面状态。 */
export interface WorkbenchStores {
  readonly overlays: StoreApi<OverlayState>;
  readonly island: StoreApi<IslandState>;
  readonly canvas: StoreApi<CanvasUiState>;
  readonly settings: StoreApi<SettingsUiState>;
}

/** 一个运行时装好的壳子：界面状态和本机偏好。 */
interface WorkbenchShell {
  readonly stores: WorkbenchStores;
  readonly prefs: Prefs;
}

// 按主人登记外壳的命令，快捷键清单按这个先后列；画布的整窗面板盖着时不做事
function registerShellCommands(runtime: WorkbenchRuntime): void {
  const { shortcuts } = runtime;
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
  shellServices.provide(overlaysContract, overlaysApiOf(overlays));
  shellServices.provide(avoidContract, createAvoidArea());
  shellServices.provide(shortcutsContract, runtime.shortcuts);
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
  return { stores: { overlays, island, canvas, settings }, prefs };
}

// 一个运行时只装一次：挂实现、登记命令都是副作用，React 的严格模式会把 useMemo 跑两遍
const shells = new WeakMap<WorkbenchRuntime, WorkbenchShell>();

/** 这个运行时装好的壳子；第一次取时装。 */
export function workbenchShellOf(runtime: WorkbenchRuntime): WorkbenchShell {
  const existing = shells.get(runtime);
  if (existing !== undefined) {
    return existing;
  }
  const shell = assemble(runtime);
  shells.set(runtime, shell);
  return shell;
}

/** 把运行时、平台能力、本机偏好和界面状态按主人交给下面。 */
export function WorkbenchProviders(props: {
  readonly runtime: WorkbenchRuntime;
  readonly platform: PlatformCapabilities;
  readonly children: ReactNode;
}): ReactNode {
  const { runtime, platform } = props;
  const services = useMemo(() => ({ runtime, platform }), [runtime, platform]);
  const { stores, prefs } = workbenchShellOf(runtime);
  return (
    <WorkbenchContext value={services}>
      <CanvasRuntimeContext value={runtime}>
        <SettingsRuntimeContext value={runtime}>
          <ShellPrefsContext value={prefs}>
            <OverlayStoreContext value={stores.overlays}>
              <IslandStoreContext value={stores.island}>
                <CanvasUiStoreContext value={stores.canvas}>
                  <SettingsUiStoreContext value={stores.settings}>
                    {props.children}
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
