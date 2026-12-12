import {
  formatMessage,
  safeModeContract,
  settingsEntryContract,
  closeSettingsIfOpen,
  toggleSettingsOrSafeMode,
} from '@openatelier/sdk';
import {
  Icon,
  joinClassNames,
  useModelState,
  useText,
  withShortcutLabel,
  useShellShortcutLabel,
  SHELL_ICON,
  useIsSettingsOpen,
  useSettingsEntryBadge,
} from '@openatelier/ui';
import { useState, type ReactNode, type Ref } from 'react';
import { CanvasTile } from '../canvases/canvas-tile.tsx';
import { messages } from '../messages.ts';
import { KERNEL_COMMANDS } from '../shortcuts/kernel-commands.ts';
import { useCanvasUi } from '../canvas/canvas-ui-store.ts';
import { useCanvasRuntime } from '../canvas/canvas-runtime.ts';
import styles from './island.module.css';
import { useShellService } from '../shell-service.ts';

const PLAIN_BUTTON = 'button';
const SETTINGS_ICON = 'gear';
const BACK_ICON = 'back';
const NO_CANVAS_ICON = 'plus';
const ICON_SIZE = 14;
// Esc 不是能改的快捷键，直接写
const ESCAPE_LABEL = 'Esc';

function useActiveCanvas() {
  const runtime = useCanvasRuntime();
  const { canvases, activeCanvasId } = useModelState(runtime.canvasList);
  const active = canvases.find((canvas) => canvas.id === activeCanvasId);
  return { canvases, active };
}

/**
 * 浮岛上的画布按钮（需求 0196）：当前画布的图标和名字（名字最宽 112，竖着摆时只留图标），点开画布列表；
 * 一张画布都没有时写「没有画布」。别的画布上有新打开的东西，右上角出蓝点。
 */
export function IslandCanvasButton(props: {
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly isListOpen: boolean;
  readonly onToggleList: () => void;
}): ReactNode {
  const text = useText(messages);
  const { active } = useActiveCanvas();
  const hasNewsElsewhere = useCanvasUi((state) =>
    [...state.hintedCanvasIds].some((canvasId) => canvasId !== active?.id),
  );
  return (
    <button
      ref={props.buttonRef}
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.item, styles.canvasButton)}
      aria-label={text.canvasListLabel}
      aria-expanded={props.isListOpen}
      title={text.islandCanvasTitle}
      data-island-canvas
      onClick={props.onToggleList}
    >
      <CanvasTile icon={active?.icon ?? NO_CANVAS_ICON} isCurrent={active !== undefined} />
      <span className={styles.canvasName}>{active?.name ?? text.noCanvasName}</span>
      {hasNewsElsewhere ? (
        <span className={styles.hintDot} data-canvas-hint-elsewhere title={text.canvasHasNews} />
      ) : null}
    </button>
  );
}

/**
 * 设置开着时画布按钮换成「← 主页」（需求 0196）：返回箭头加当前画布的图标和名字，点了直接回这张画布，不弹画布列表；
 * 一张画布都没有时只写「返回」。竖着摆时只留箭头。
 */
export function IslandBackButton(): ReactNode {
  const settings = useShellService(settingsEntryContract);
  const text = useText(messages);
  const { active } = useActiveCanvas();
  const label =
    active === undefined
      ? text.backFromSettings
      : formatMessage(text.backToCanvas, { name: active.name });
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.item, styles.canvasButton)}
      aria-label={label}
      title={withShortcutLabel(label, ESCAPE_LABEL)}
      onClick={() => closeSettingsIfOpen(settings)}
    >
      <Icon name={BACK_ICON} size={ICON_SIZE} variant={SHELL_ICON} />
      {active === undefined ? (
        <span className={styles.canvasName}>{text.backFromSettings}</span>
      ) : (
        <>
          <CanvasTile icon={active.icon} isCurrent />
          <span className={styles.canvasName}>{active.name}</span>
        </>
      )}
    </button>
  );
}

/** 浮岛最右边的齿轮（需求 0196）：点了打开设置、再点回来；设置开着时亮着（底变项目蓝、转 90°）。 */
export function IslandGearButton(props: { readonly buttonRef: Ref<HTMLButtonElement> }): ReactNode {
  const settings = useShellService(settingsEntryContract);
  const safeMode = useShellService(safeModeContract);
  const text = useText(messages);
  const isOpen = useIsSettingsOpen(settings);
  // 系统页签有角标时齿轮右上角出一个小点，有红点时是红的（需求 0235）
  const badge = useSettingsEntryBadge(settings);
  // 点了、设置还在起：等的这一会儿齿轮一直是按下的样子
  const [isWaiting, setIsWaiting] = useState(false);
  const title = withShortcutLabel(
    text.settings,
    useShellShortcutLabel(KERNEL_COMMANDS.openSettings),
  );
  return (
    <button
      ref={props.buttonRef}
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.item, styles.gear)}
      aria-label={text.settings}
      aria-current={isOpen}
      title={title}
      data-island-gear
      aria-busy={isWaiting}
      // 设置入口不在时开安全模式页、还在起时先等它，跟 ⌘, 一样（0283 审核 M1、需求 0269）
      onClick={() => {
        setIsWaiting(true);
        void toggleSettingsOrSafeMode(settings, safeMode, { isFromKeyboard: false }).finally(() =>
          setIsWaiting(false),
        );
      }}
    >
      <Icon name={SETTINGS_ICON} size={ICON_SIZE} variant={SHELL_ICON} />
      {badge === null ? null : <span className={styles.hintDot} data-settings-badge={badge} />}
    </button>
  );
}
