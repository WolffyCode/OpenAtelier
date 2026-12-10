import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { KeyboardSettings, Locale, PlatformCapabilities } from '@openatelier/sdk';
import { ChatFallbackProvider, LocaleProvider } from '@openatelier/ui';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AppUpdateContext, type AppUpdateEntry } from './app-update/app-update-context.ts';
import { ActiveCanvas } from './canvas/active-canvas.tsx';
import { CanvasCoverContext } from './canvas/canvas-cover.ts';
import { readMinimapShown } from './canvas/minimap-prefs.ts';
import { RawChatItem } from './chat/raw-chat-item.tsx';
import { Island } from './island/island.tsx';
import { readIslandPlacement } from './island/island-prefs.ts';
import { IslandSlotContext } from './island/island-slot.ts';
import { OpenFeedback } from './links/open-feedback.tsx';
import { useNoBrowserDrop } from './overlay/browser-drop.ts';
import { useNoBrowserMenu } from './overlay/browser-menu.ts';
import { useEditMenu } from './overlay/edit-menu.ts';
import { OverlayLayer } from './overlay/overlay-layer.tsx';
import { SettingsPanel, useSettingsPanelPhase } from './overlay/settings-panel.tsx';
import { PersistenceBanner } from './persistence/persistence-banner.tsx';
import { useSettingsState } from './runtime-hooks.ts';
import { WorkbenchShortcuts } from './shortcuts/workbench-shortcuts.tsx';
import { createUiStore, UiStoreContext } from './ui-store.ts';
import { WindowChrome } from './window-chrome/window-chrome.tsx';
import { WorkbenchContext } from './workbench-context.ts';
import styles from './workbench.module.css';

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
}

/**
 * 画布和盖在上面的设置面板（需求 0219）：画布一直在；设置开着（连同缩回齿轮的那段）时画布压暗、`inert`，
 * 自己那几层快捷键和窗口上听的键都让给面板。
 */
function CanvasAndSettings(): ReactNode {
  const { isOpen } = useSettingsState();
  const panel = useSettingsPanelPhase(isOpen);
  return (
    <>
      <CanvasCoverContext value={panel.isShown}>
        <div className={styles.canvasLayer} inert={panel.isShown}>
          <ActiveCanvas areaClassName={styles.canvasArea} />
        </div>
      </CanvasCoverContext>
      {panel.isShown ? (
        <SettingsPanel isClosing={panel.isClosing} onClosed={panel.onClosed} />
      ) : null}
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
  const uiStore = useMemo(
    () =>
      createUiStore({
        islandPlacement: readIslandPlacement((message, error) =>
          runtime.reportError(message, error),
        ),
        isMinimapShown: readMinimapShown((message, error) => runtime.reportError(message, error)),
      }),
    [runtime],
  );
  const services = useMemo(() => ({ runtime, platform }), [runtime, platform]);
  const windowRef = useRef<HTMLDivElement>(null);
  const [islandSlot, setIslandSlot] = useState<HTMLElement | null>(null);
  return (
    <LocaleProvider locale={locale}>
      <WorkbenchContext value={services}>
        <UiStoreContext value={uiStore}>
          <AppUpdateContext value={props.appUpdate}>
            <IslandSlotContext value={islandSlot}>
              <WorkbenchShortcuts
                keyboard={props.keyboard}
                onRecordingChange={props.onRecordingChange}
              >
                <ChatFallbackProvider view={RawChatItem}>
                  <div ref={windowRef} className={styles.window}>
                    <CanvasAndSettings />
                    <Island className={styles.islandLayer} slotRef={setIslandSlot} />
                    <WindowChrome />
                    <PersistenceBanner />
                    <OverlayLayer />
                    <OpenFeedback />
                    <BrowserFallbacks rootRef={windowRef} />
                  </div>
                </ChatFallbackProvider>
              </WorkbenchShortcuts>
            </IslandSlotContext>
          </AppUpdateContext>
        </UiStoreContext>
      </WorkbenchContext>
    </LocaleProvider>
  );
}
