import { canInsertBelow, seamLineOf, type InsertSide } from '@openatelier/client-core';
import type { ReactNode } from 'react';
import styles from './canvas.module.css';
import { useCanvasEnvironment } from './canvas-environment.ts';
import { useDrag } from './drag-store.ts';
import { cellBoxOf } from './grid-geometry.ts';

const SIDES: readonly InsertSide[] = ['left', 'right', 'top', 'bottom'];
// 亮起来的那一整条两头各缩进这么多，不碰到卡的圆角
const BAR_INSET_PX = 10;
const DOUBLE = 2;

/**
 * 缝里的锚点（需求 0013）：拿走被拖的东西以后，每张普通卡四条边的缝里一个小短线（下面放不下的没有下边那道）；
 * 正对着的那道缝亮成一整条，别的短线淡掉。画在滚动层里，跟着卡一起滚。
 */
export function SeamAnchors(): ReactNode {
  const anchors = useDrag((state) => state.anchors);
  const { metrics } = useCanvasEnvironment();
  if (anchors === null) {
    return null;
  }
  const { active } = anchors;
  const ticks = anchors.cards.flatMap((card) => {
    const box = cellBoxOf(card.rect, metrics);
    return SIDES.filter(
      (side) => side !== 'bottom' || canInsertBelow(card.rect, anchors.draggedSize),
    ).map((side) => ({ key: `${card.id}:${side}`, line: seamLineOf(box, side) }));
  });
  const activeCard =
    active === null ? undefined : anchors.cards.find((card) => card.id === active.cardId);
  const activeBar =
    active === null || activeCard === undefined
      ? undefined
      : {
          id: `${active.cardId}:${active.side}`,
          line: seamLineOf(cellBoxOf(activeCard.rect, metrics), active.side),
        };
  return (
    <div className={styles.anchors} data-seam-anchors data-dim={activeBar !== undefined}>
      {ticks.map(({ key, line }) => (
        <i
          key={key}
          className={styles.anchorTick}
          data-vertical={line.isVertical}
          style={{ left: line.x, top: line.y }}
        />
      ))}
      {activeBar === undefined ? null : <ActiveSeamBar {...activeBar} />}
    </div>
  );
}

/** 正对着的那道缝亮成的一整条，两头各缩进一点。 */
function ActiveSeamBar(props: {
  readonly id: string;
  readonly line: ReturnType<typeof seamLineOf>;
}): ReactNode {
  const { line } = props;
  const length = line.length - BAR_INSET_PX * DOUBLE;
  const size = line.isVertical ? { height: length } : { width: length };
  return (
    <i
      className={styles.anchorBar}
      data-active-seam={props.id}
      data-vertical={line.isVertical}
      style={{ left: line.x, top: line.y, ...size }}
    />
  );
}
