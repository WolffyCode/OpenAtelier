import { Icon, type IconVariant } from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './canvas-tile.module.css';

// 画在彩色方块上的用方块版甲图标（图标规范第 3 节）
const TILE_ICON: IconVariant = 'tile';

const TILE_ICON_SIZE = 12;

/** 画布的图标方块（需求 0196）：浮岛的画布按钮、画布列表每一行都用；`isCurrent` 时底变项目蓝。 */
export function CanvasTile(props: {
  readonly icon: string;
  readonly isCurrent: boolean;
}): ReactNode {
  return (
    <span className={styles.tile} data-current={props.isCurrent}>
      <Icon name={props.icon} size={TILE_ICON_SIZE} variant={TILE_ICON} />
    </span>
  );
}
