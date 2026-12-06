import { Icon, joinClassNames, useModelState, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useSettingsState } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './titlebar.module.css';

// 小方块 20 像素，里面的图标照效果稿 13 像素
const TILE_ICON_SIZE = 13;
const SETTINGS_ICON = 'settings';
const SETTINGS_TILE = `${styles.tile} ${styles.settingsTile}`;

function SettingsTitle(): ReactNode {
  const text = useText(messages);
  return (
    <span className={styles.pageTitle}>
      <span className={SETTINGS_TILE}>
        <Icon name={SETTINGS_ICON} size={TILE_ICON_SIZE} />
      </span>
      <span className={styles.pageName}>{text.settings}</span>
    </span>
  );
}

function CanvasTitle(): ReactNode {
  const { runtime } = useWorkbench();
  const { canvases, activeCanvasId } = useModelState(runtime.canvasList);
  const activeCanvas = canvases.find((canvas) => canvas.id === activeCanvasId);
  if (activeCanvas === undefined) {
    return null;
  }
  return (
    <span className={styles.pageTitle} data-canvas-title={activeCanvas.id}>
      <span className={styles.tile}>
        <Icon name={activeCanvas.icon} size={TILE_ICON_SIZE} />
      </span>
      <span className={styles.pageName}>{activeCanvas.name}</span>
    </span>
  );
}

/**
 * 顶栏：整条是拖动窗口的区域，左边是当前画布的图标和名字，一张画布都没有时空着；设置开着时写「设置」。
 * 画布只在左边窄条里切换，这里不弹下拉列表（需求 0012）。
 */
export function Titlebar(props: { readonly className?: string | undefined }): ReactNode {
  const { isOpen: isSettingsOpen } = useSettingsState();
  return (
    <header className={joinClassNames(styles.titlebar, props.className)}>
      {isSettingsOpen ? <SettingsTitle /> : <CanvasTitle />}
    </header>
  );
}
