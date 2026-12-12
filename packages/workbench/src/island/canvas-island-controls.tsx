import { stackedCardIds, type CanvasState } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { Icon, IconFrame, joinClassNames, overlaysContract, useText } from '@openatelier/ui';
import { useContext, useMemo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useArrangeCards } from '../canvas/arrange-cards.ts';
import { useIsCanvasCovered } from '../canvas/canvas-cover.ts';
import { saveMinimapShown } from '../canvas/minimap-prefs.ts';
import { useShellPrefs } from '../prefs.ts';
import { ZoomMenuButton } from '../canvas/zoom-menu.tsx';
import { messages } from '../messages.ts';
import { useShellShortcutLabel } from '../shortcuts/shell-bindings.ts';
import { CANVAS_COMMANDS } from '../canvas/canvas-commands.ts';
import { useCanvasUi, useCanvasUiStore } from '../canvas/canvas-ui-store.ts';
import { IslandSlotContext } from './island-slot.ts';
import styles from './island.module.css';
import { SHELL_ICON } from '../icon-variants.ts';
import { useShellService } from '../shell-service.ts';

// 浮岛按钮是外壳，用完整版甲图标 14（图标规范第 3 节）；卡数、叠着、小地图是带数字的框
const ITEM_ICON_SIZE = 14;
const FIND_ICON = 'search';
// 卡数那格是一张带数字的图：读屏读出「n 张卡」
const IMAGE_ROLE = 'img';
const CARDS_FRAME = 'cards';
const STACKED_FRAME = 'stacked';
const MINIMAP_FRAME = 'minimap';
const BUTTON_TYPE = 'button';

/** 找卡片的放大镜（需求 0191）：点了跟 ⌘E 一样，提示里写快捷键。 */
function FindCardsButton(): ReactNode {
  const text = useText(messages);
  const openCardFinder = useCanvasUi((state) => state.openCardFinder);
  const { closeMenu } = useShellService(overlaysContract);
  const shortcut = useShellShortcutLabel(CANVAS_COMMANDS.findCards);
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
      <Icon name={FIND_ICON} size={ITEM_ICON_SIZE} variant={SHELL_ICON} />
    </button>
  );
}

/** 小地图开关（需求 0191）：开没开记在这台电脑上，下次打开照旧。 */
function MinimapToggle(): ReactNode {
  const text = useText(messages);
  const prefs = useShellPrefs();
  const ui = useCanvasUiStore();
  const isShown = useCanvasUi((state) => state.isMinimapShown);
  const toggle = (): void => {
    ui.getState().toggleMinimap();
    saveMinimapShown(ui.getState().isMinimapShown, prefs);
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
      <IconFrame kind={MINIMAP_FRAME} isLit={isShown} />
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
      <span
        className={styles.item}
        role={IMAGE_ROLE}
        title={cardCount}
        aria-label={cardCount}
        data-card-count
      >
        <IconFrame kind={CARDS_FRAME} count={state.cards.length} />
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
          <IconFrame kind={STACKED_FRAME} count={stacked} />
          <span className={styles.itemLabel}>{text.stackedSuffix}</span>
        </button>
      ) : null}
      <span className={styles.separator} />
      <MinimapToggle />
    </>,
    slot,
  );
}
