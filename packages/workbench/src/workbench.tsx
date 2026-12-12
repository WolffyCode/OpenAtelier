import type { WorkbenchRuntime } from '@openatelier/client-core';
import {
  LAYER_IDS,
  type KeyboardSettings,
  type Locale,
  type PlatformCapabilities,
} from '@openatelier/sdk';
import {
  IconDefs,
  LocaleProvider,
  settingsEntryContract,
  useIsSettingsOpen,
} from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand';
import { AppUpdateContext, type AppUpdateEntry } from './app-update/app-update-context.ts';
import { ActiveCanvas } from './canvas/active-canvas.tsx';
import { Island } from './island/island.tsx';
import { IslandSlotContext } from './island/island-slot.ts';
import { OpenFeedback } from './links/open-feedback.tsx';
import { useNoBrowserDrop } from './overlay/browser-drop.ts';
import { useNoBrowserMenu } from './overlay/browser-menu.ts';
import { useEditMenu } from './overlay/edit-menu.ts';
import { OverlayLayer } from './overlay/overlay-layer.tsx';
import { useOverlayStore } from './overlay/overlay-store.ts';
import { SettingsPanel, useSettingsPanelPhase } from './overlay/settings-panel.tsx';
import { PersistenceBanner } from './persistence/persistence-banner.tsx';
import { SafeModeActionsContext, type SafeModeActions } from './safe-mode/safe-mode-actions.ts';
import { SafeModeLayer } from './safe-mode/safe-mode-page.tsx';
import { useSafeModeStore } from './safe-mode/safe-mode-store.ts';
import { WorkbenchShortcuts } from './shortcuts/workbench-shortcuts.tsx';
import { WindowChrome } from './window-chrome/window-chrome.tsx';
import { usePanelLayer, WindowLayer } from './window-layers/window-layers.tsx';
import { WorkbenchProviders } from './workbench-providers.tsx';
import styles from './workbench.module.css';
import { useShellService } from './shell-service.ts';

// 内核窗口上的三层（需求 0265），名字只在 sdk 的 LAYER_IDS 里写一份
const [CANVAS_LAYER, SIDEBAR_LAYER, PANEL_LAYER] = LAYER_IDS;

/** {@link Workbench} 的参数。 */
export interface WorkbenchProps {
  readonly runtime: WorkbenchRuntime;
  readonly locale: Locale;
  readonly platform: PlatformCapabilities;
  /** 按哪个系统认键，和用户改过的快捷键（需求 0045）。 */
  readonly keyboard: KeyboardSettings;
  /** 用户开始在设置里录键、录完了；在页面之前就截走的键（全屏键）录的时候要放开，不然录不到（需求 0052）。 */
  readonly onRecordingChange?: ((isRecording: boolean) => void) | undefined;
  /** 浮岛上的软件更新入口（需求 0227）；不给就没有更新按钮。 */
  readonly appUpdate?: AppUpdateEntry | undefined;
  /** 安全模式页要入口交进来的动作（需求 0267）；不给就不画那一排按钮。 */
  readonly safeMode?: SafeModeActions | undefined;
}

/**
 * 画布和盖在上面的整窗面板（需求 0219、0265、0267）：画布一直在；设置开着（连同缩回齿轮的那段）、窗口的面板层有人、或者安全模式页
 * 开着时，画布那一层整块 `inert`，自己那几层快捷键和窗口上听的键都让给面板。界面系统插件挂的画布层跟壳子里的画布同在这一层里，
 * 一起被盖住。盖没盖着记进弹层状态，画布经弹层服务读（需求 0281）。
 */
function CanvasAndPanels(): ReactNode {
  const panel = useSettingsPanelPhase(useIsSettingsOpen(useShellService(settingsEntryContract)));
  const isPanelLayerShown = usePanelLayer();
  const isSafeModeShown = useStore(useSafeModeStore(), (state) => state.reason !== null);
  const isCoveredNow = panel.isShown || isPanelLayerShown || isSafeModeShown;
  const overlayStore = useOverlayStore();
  // 画之前记进弹层状态；inert 跟画布、弹层服务读的都是那一个值（需求 0281）
  useLayoutEffect(() => {
    overlayStore.getState().reportCanvasCovered(isCoveredNow);
  }, [overlayStore, isCoveredNow]);
  const isCovered = useStore(overlayStore, (state) => state.isCanvasCovered);
  return (
    <>
      <div className={styles.canvasLayer} inert={isCovered}>
        <ActiveCanvas areaClassName={styles.canvasArea} />
        <WindowLayer layer={CANVAS_LAYER} />
      </div>
      {panel.isShown ? (
        <SettingsPanel isClosing={panel.isClosing} onClosed={panel.onClosed} />
      ) : null}
      <WindowLayer layer={PANEL_LAYER} />
    </>
  );
}

// 工作台对浏览器默认行为的兜底：右键时文字框和事先选中的文字出编辑菜单，没人接的不弹浏览器的菜单；没人接的拖放不打开。
// 编辑菜单要用文案、键位和界面状态，所以挂在那几层里面
function BrowserFallbacks(props: { readonly rootRef: RefObject<HTMLElement | null> }): null {
  useEditMenu(props.rootRef);
  useNoBrowserMenu(props.rootRef);
  useNoBrowserDrop();
  return null;
}

/**
 * 整个工作台：画布铺满整个窗口，上面浮着浮岛（需求 0195），画布切换和设置入口都在浮岛上（需求 0196）；Mac 客户端不全屏时
 * 左上角一块垫着红绿灯、顶边一条细条，两处拖窗口（需求 0197）；存储只读或写不进去时顶上一条提示。浮岛里属于当前画布的那一段由画布视图画进来（{@link IslandSlotContext}）。
 */
export function Workbench(props: WorkbenchProps): ReactNode {
  const { runtime, locale, platform } = props;
  const windowRef = useRef<HTMLDivElement>(null);
  const [islandSlot, setIslandSlot] = useState<HTMLElement | null>(null);
  return (
    <LocaleProvider locale={locale}>
      <WorkbenchProviders runtime={runtime} platform={platform}>
        <AppUpdateContext value={props.appUpdate}>
          <SafeModeActionsContext value={props.safeMode}>
            <IslandSlotContext value={islandSlot}>
              <WorkbenchShortcuts
                keyboard={props.keyboard}
                onRecordingChange={props.onRecordingChange}
              >
                <div ref={windowRef} className={styles.window}>
                  <IconDefs />
                  <CanvasAndPanels />
                  <Island className={styles.islandLayer} slotRef={setIslandSlot} />
                  <WindowLayer layer={SIDEBAR_LAYER} />
                  <WindowChrome />
                  <SafeModeLayer />
                  <PersistenceBanner />
                  <OverlayLayer />
                  <OpenFeedback />
                  <BrowserFallbacks rootRef={windowRef} />
                </div>
              </WorkbenchShortcuts>
            </IslandSlotContext>
          </SafeModeActionsContext>
        </AppUpdateContext>
      </WorkbenchProviders>
    </LocaleProvider>
  );
}
