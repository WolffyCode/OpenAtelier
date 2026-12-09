import {
  rectsOverlap,
  type Camera,
  type CanvasState,
  type CardState,
} from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { Icon, joinClassNames, useText } from '@openatelier/ui';
import { useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CameraStore } from '../canvas/camera-store.ts';
import { messages } from '../messages.ts';
import { IslandSlotContext } from './island-slot.ts';
import styles from './island.module.css';

const PERCENT = 100;
const ITEM_ICON_SIZE = 13;
const COUNT_ICON = 'layout-dashboard';
const STACKED_ICON = 'layers';

/**
 * 缩放比例：缩放中每帧都在变，直接改字，不重画浮岛（需求 0186：平移、缩放不走 React）。
 */
function ZoomLevel(props: { readonly camera: CameraStore }): ReactNode {
  const { camera } = props;
  const text = useText(messages);
  const levelRef = useRef<HTMLSpanElement>(null);
  const template = text.zoomLevel;
  useLayoutEffect(() => {
    const level = levelRef.current;
    if (level === null) {
      return undefined;
    }
    let shown = Number.NaN;
    const paint = (current: Camera): void => {
      const percent = Math.round(current.zoom * PERCENT);
      if (percent !== shown) {
        shown = percent;
        level.textContent = formatMessage(template, { percent });
      }
    };
    paint(camera.get());
    return camera.subscribe(paint);
  }, [camera, template]);
  return (
    <span
      ref={levelRef}
      className={joinClassNames(styles.item, styles.zoom)}
      title={text.islandZoomTitle}
      data-zoom-level
    />
  );
}

/** 叠在别的卡上（或被别的卡叠着）的有几张。 */
function stackedCountOf(cards: readonly CardState[]): number {
  return cards.filter((card) =>
    cards.some((other) => other !== card && rectsOverlap(card.rect, other.rect)),
  ).length;
}

/**
 * 浮岛里属于当前画布的那一段（需求 0195）：卡数 · 缩放比例 · n 张叠着（只在有叠着时出）。经 portal 画进浮岛，
 * 拿得到这张画布的镜头和模型；切画布时跟着画布视图一起换。
 *
 * 前后各一条竖线，跟浮岛的画布按钮、齿轮隔开。以后几份往这里加（谁后合谁加，设计第 8 节）：找卡片的放大镜放在第一条竖线前面；
 * 缩放比例换成点开缩放菜单的按钮；「n 张叠着」点了解开叠住的卡；小地图开关放在第二条竖线后面。从浮岛弹出的东西用
 * `islandPopoverPlacement` 摆、用 `playIslandPopover` 长出来和缩回去（`island-motion.ts`）。
 */
export function CanvasIslandControls(props: {
  readonly state: CanvasState;
  readonly camera: CameraStore;
}): ReactNode {
  const { state, camera } = props;
  const slot = useContext(IslandSlotContext);
  const text = useText(messages);
  const stacked = useMemo(() => stackedCountOf(state.cards), [state.cards]);
  if (slot === null) {
    return null;
  }
  const cardCount = formatMessage(text.cardCount, { n: state.cards.length });
  const stackedText = formatMessage(text.stackedCount, { n: stacked });
  return createPortal(
    <>
      <span className={styles.separator} />
      <span className={styles.item} title={cardCount} data-card-count>
        <span className={styles.countIcon}>
          <Icon name={COUNT_ICON} size={ITEM_ICON_SIZE} />
        </span>
        <span>{state.cards.length}</span>
      </span>
      <ZoomLevel camera={camera} />
      {stacked > 0 ? (
        <span
          className={joinClassNames(styles.item, styles.stacked)}
          title={stackedText}
          data-stacked-count
        >
          <Icon name={STACKED_ICON} size={ITEM_ICON_SIZE} />
          <span>{stacked}</span>
          <span className={styles.itemLabel}>{text.stackedSuffix}</span>
        </span>
      ) : null}
      <span className={styles.separator} />
    </>,
    slot,
  );
}
