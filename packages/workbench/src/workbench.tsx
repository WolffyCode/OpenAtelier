import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { KeyboardSettings, Locale, PlatformCapabilities } from '@openatelier/sdk';
import { ChatFallbackProvider, joinClassNames, LocaleProvider } from '@openatelier/ui';
import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { ActiveCanvas } from './canvas/active-canvas.tsx';
import { RawChatItem } from './chat/raw-chat-item.tsx';
import { Island } from './island/island.tsx';
import { readMinimapShown } from './canvas/minimap-prefs.ts';
import { islandBandInsets, type IslandInsets } from './island/island-geometry.ts';
import { readIslandPlacement } from './island/island-prefs.ts';
import { IslandSlotContext } from './island/island-slot.ts';
import { OpenFeedback } from './links/open-feedback.tsx';
import { useNoBrowserDrop } from './overlay/browser-drop.ts';
import { useNoBrowserMenu } from './overlay/browser-menu.ts';
import { useEditMenu } from './overlay/edit-menu.ts';
import { OverlayLayer } from './overlay/overlay-layer.tsx';
import { PersistenceBanner } from './persistence/persistence-banner.tsx';
import { useSettingsState } from './runtime-hooks.ts';
import { SettingsPage } from './settings/settings-page.tsx';
import { WorkbenchShortcuts } from './shortcuts/workbench-shortcuts.tsx';
import { Titlebar } from './titlebar/titlebar.tsx';
import { createUiStore, UiStoreContext, useUi } from './ui-store.ts';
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
}

/** 中间那一块：当前画布，设置开着时换成设置页和它底下的状态栏（需求 0048）。 */
function ShownPage(): ReactNode {
  const { isOpen: isSettingsOpen } = useSettingsState();
  if (isSettingsOpen) {
    return <SettingsBesideIsland />;
  }
  return <ActiveCanvas areaClassName={styles.canvasArea} />;
}

const NO_INSETS: IslandInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * 设置页让开浮岛那一条（跟放大的卡一样，浮岛在设置之上）：浮岛停在哪条边，设置页那一边就空出那一条，
 * 里面的按钮不会被浮岛压住点不到；收成圆点时不让。让多少由 `islandBandInsets` 定，经 CSS 变量交给样式。
 */
function SettingsBesideIsland(): ReactNode {
  const edge = useUi((state) => state.islandPlacement.edge);
  const isCollapsed = useUi((state) => state.isIslandCollapsed);
  const insets = isCollapsed ? NO_INSETS : islandBandInsets(edge);
  const bandVariables: Record<string, string> = {
    '--island-band-top': `${String(insets.top)}px`,
    '--island-band-right': `${String(insets.right)}px`,
    '--island-band-bottom': `${String(insets.bottom)}px`,
    '--island-band-left': `${String(insets.left)}px`,
  };
  const bandStyle: CSSProperties = bandVariables;
  return (
    <div className={styles.settingsLayout} style={bandStyle}>
      <SettingsPage
        areaClassName={joinClassNames(styles.canvasArea, styles.settingsArea)}
        statusClassName={styles.status}
      />
    </div>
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
 * 整个工作台：顶栏（也是拖动窗口的区域）、下面嵌进去的画布区，画布区上面浮着浮岛（需求 0195），画布切换和设置入口都在
 * 浮岛上（需求 0196）；
 * 存储只读或写不进去时顶上一条提示。浮岛里属于当前画布的那一段由画布视图画进来（{@link IslandSlotContext}）。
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
          <IslandSlotContext value={islandSlot}>
            <WorkbenchShortcuts
              keyboard={props.keyboard}
              onRecordingChange={props.onRecordingChange}
            >
              <ChatFallbackProvider view={RawChatItem}>
                <div ref={windowRef} className={styles.window}>
                  <Titlebar className={styles.titlebar} />
                  <ShownPage />
                  <Island className={styles.islandLayer} slotRef={setIslandSlot} />
                  <PersistenceBanner />
                  <OverlayLayer />
                  <OpenFeedback />
                  <BrowserFallbacks rootRef={windowRef} />
                </div>
              </ChatFallbackProvider>
            </WorkbenchShortcuts>
          </IslandSlotContext>
        </UiStoreContext>
      </WorkbenchContext>
    </LocaleProvider>
  );
}
