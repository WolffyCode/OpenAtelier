import { stackedCardIds, type CanvasState } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { Icon, joinClassNames, useText } from '@openatelier/ui';
import { useContext, useMemo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useArrangeCards } from '../canvas/arrange-cards.ts';
import { useIsCanvasCovered } from '../canvas/canvas-cover.ts';
import { saveMinimapShown } from '../canvas/minimap-prefs.ts';
import { ZoomMenuButton } from '../canvas/zoom-menu.tsx';
import { messages } from '../messages.ts';
import { useShellShortcutLabel } from '../shortcuts/shell-bindings.ts';
import { useCanvasUi, useCanvasUiStore } from '../canvas/canvas-ui-store.ts';
import { useOverlays } from '../overlay/overlay-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { IslandSlotContext } from './island-slot.ts';
import styles from './island.module.css';

const ITEM_ICON_SIZE = 13;
const COUNT_ICON = 'layout-dashboard';
const STACKED_ICON = 'layers';
const FIND_ICON = 'search';
const MINIMAP_ICON = 'map';
const BUTTON_TYPE = 'button';

/** 找卡片的放大镜（需求 0191）：点了跟 ⌘E 一样，提示里写快捷键。 */
function FindCardsButton(): ReactNode {
  const text = useText(messages);
  const openCardFinder = useCanvasUi((state) => state.openCardFinder);
  const closeMenu = useOverlays((state) => state.closeMenu);
  const shortcut = useShellShortcutLabel('findCards');
  const title = shortcut === undefined ? text.cardFinder : `${text.cardFinder} ${shortcut}`;
  return (
    <button
      type={BUTTON_TYPE}
      className={styles.item}
      aria-label={text.cardFinder}
      title={title}
      data-find-cards
      onClick={() => {
        closeMenu();
        openCardFinder();
      }}
    >
      <Icon name={FIND_ICON} size={ITEM_ICON_SIZE} />
    </button>
  );
}

/** 小地图开关（需求 0191）：开没开记在这台电脑上，下次打开照旧。 */
function MinimapToggle(): ReactNode {
  const text = useText(messages);
  const { runtime } = useWorkbench();
  const ui = useCanvasUiStore();
  const isShown = useCanvasUi((state) => state.isMinimapShown);
  const toggle = (): void => {
    ui.getState().toggleMinimap();
    saveMinimapShown(ui.getState().isMinimapShown, (message, error) =>
      runtime.reportError(message, error),
    );
  };
  return (
    <button
      type={BUTTON_TYPE}
      className={styles.item}
      aria-label={text.minimap}
      aria-pressed={isShown}
      title={text.minimap}
      onClick={toggle}
    >
      <Icon name={MINIMAP_ICON} size={ITEM_ICON_SIZE} />
    </button>
  );
}

/**
 * 浮岛里属于当前画布的那一段（需求 0195、0191）：找卡片 ｜ 卡数 · 缩放比例（点开是 0189 的缩放菜单）· n 张叠着（只在有叠着时出）｜
 * 小地图开关。经 portal 画进浮岛，拿得到这张画布的镜头和模型；切画布时跟着画布视图一起换。
 *
 * 前后各一条竖线，跟浮岛的画布按钮、齿轮隔开：找卡片的放大镜在第一条竖线前面，小地图开关在第二条竖线后面。
 * 「n 张叠着」点了解开叠住的卡（需求 0194），整理三项在缩放菜单里。从浮岛弹出的东西用
 * `placeFromBar` 摆、用 `playEdgePopover` 长出来和缩回去（都在 `@openatelier/ui`）。
 */
export function CanvasIslandControls(props: { readonly state: CanvasState }): ReactNode {
  const { state } = props;
  const slot = useContext(IslandSlotContext);
  const text = useText(messages);
  const stacked = useMemo(() => stackedCardIds(state.cards).length, [state.cards]);
  const { arrange } = useArrangeCards();
  // 设置面板盖着画布时浮岛只留握把、「← 主页」、齿轮（设置设计第 6 节）
  const isCovered = useIsCanvasCovered();
  if (slot === null || isCovered) {
    return null;
  }
  const cardCount = formatMessage(text.cardCount, { n: state.cards.length });
  const stackedText = formatMessage(text.stackedCount, { n: stacked });
  return createPortal(
    <>
      <FindCardsButton />
      <span className={styles.separator} />
      <span className={styles.item} title={cardCount} data-card-count>
        <span className={styles.countIcon}>
          <Icon name={COUNT_ICON} size={ITEM_ICON_SIZE} />
        </span>
        <span>{state.cards.length}</span>
      </span>
      <ZoomMenuButton className={joinClassNames(styles.item, styles.zoom)} />
      {stacked > 0 ? (
        <button
          type={BUTTON_TYPE}
          className={joinClassNames(styles.item, styles.stacked)}
          aria-label={stackedText}
          title={formatMessage(text.stackedUnstackTitle, { n: stacked })}
          data-stacked-count
          onClick={() => arrange('unstack')}
        >
          <Icon name={STACKED_ICON} size={ITEM_ICON_SIZE} />
          <span>{stacked}</span>
          <span className={styles.itemLabel}>{text.stackedSuffix}</span>
        </button>
      ) : null}
      <span className={styles.separator} />
      <MinimapToggle />
    </>,
    slot,
  );
}
