import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { PlatformCapabilities } from '@openatelier/sdk';
import { useMemo, type ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { CanvasRuntimeContext } from './canvas/canvas-runtime.ts';
import {
  CanvasUiStoreContext,
  createCanvasUiStore,
  type CanvasUiState,
} from './canvas/canvas-ui-store.ts';
import { createIslandStore, IslandStoreContext, type IslandState } from './island/island-store.ts';
import type { IslandPlacement } from './island/island-geometry.ts';
import {
  createOverlayStore,
  OverlayStoreContext,
  type OverlayState,
} from './overlay/overlay-store.ts';
import { SettingsEntryContext } from './settings-entry.ts';
import { settingsEntryOf } from './settings/settings-entry-of.ts';
import { SettingsRuntimeContext } from './settings/settings-runtime.ts';
import {
  createSettingsUiStore,
  SettingsUiStoreContext,
  type SettingsUiState,
} from './settings/settings-ui-store.ts';
import { WorkbenchContext } from './workbench-context.ts';

// 工作台把运行时和界面状态按主人分开交下去（需求 0263）：内核、画布、浮岛、设置各拿各的，谁都拿不到整个运行时、
// 也不读别人的界面状态。这是壳子里画布、浮岛、设置还没变成插件时的装配处，它们一个个变成插件时从这里拿掉。

/** 工作台的四份界面状态。 */
export interface WorkbenchStores {
  readonly overlays: StoreApi<OverlayState>;
  readonly island: StoreApi<IslandState>;
  readonly canvas: StoreApi<CanvasUiState>;
  readonly settings: StoreApi<SettingsUiState>;
}

/** {@link createWorkbenchStores} 的起始值：这台电脑上记着的那些。 */
export interface WorkbenchStoreSeed {
  readonly islandPlacement?: IslandPlacement | undefined;
  readonly isMinimapShown?: boolean | undefined;
}

/** 建工作台的四份界面状态；每个工作台一份，测试之间互不影响。 */
export function createWorkbenchStores(seed: WorkbenchStoreSeed = {}): WorkbenchStores {
  const overlays = createOverlayStore();
  return {
    overlays,
    island: createIslandStore(overlays, { placement: seed.islandPlacement }),
    canvas: createCanvasUiStore({ isMinimapShown: seed.isMinimapShown }),
    settings: createSettingsUiStore(),
  };
}

/** 把运行时、平台能力、设置入口和界面状态按主人交给下面。 */
export function WorkbenchProviders(props: {
  readonly runtime: WorkbenchRuntime;
  readonly platform: PlatformCapabilities;
  readonly stores: WorkbenchStores;
  readonly children: ReactNode;
}): ReactNode {
  const { runtime, platform, stores } = props;
  const services = useMemo(() => ({ runtime, platform }), [runtime, platform]);
  const settingsEntry = useMemo(
    () => settingsEntryOf(runtime, stores.settings),
    [runtime, stores.settings],
  );
  return (
    <WorkbenchContext value={services}>
      <CanvasRuntimeContext value={runtime}>
        <SettingsRuntimeContext value={runtime}>
          <SettingsEntryContext value={settingsEntry}>
            <OverlayStoreContext value={stores.overlays}>
              <IslandStoreContext value={stores.island}>
                <CanvasUiStoreContext value={stores.canvas}>
                  <SettingsUiStoreContext value={stores.settings}>
                    {props.children}
                  </SettingsUiStoreContext>
                </CanvasUiStoreContext>
              </IslandStoreContext>
            </OverlayStoreContext>
          </SettingsEntryContext>
        </SettingsRuntimeContext>
      </CanvasRuntimeContext>
    </WorkbenchContext>
  );
}
