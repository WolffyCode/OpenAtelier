/** 屏幕上的一个框。 */
export interface ScreenBox {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

const GAP = 8;
const EDGE = 8;

/**
 * 弹层摆在哪：按钮正上方、左边对齐，不出窗口。上面放不下、下面更宽敞时放到下面。
 */
export function popoverPlaceOf(anchor: ScreenBox, popover: Size, viewport: Size) {
  const farthestLeft = viewport.width - popover.width - EDGE;
  const above = anchor.top - popover.height - GAP;
  const isRoomierBelow = viewport.height - anchor.bottom > anchor.top;
  const isBelow = above < EDGE && isRoomierBelow;
  return {
    left: Math.max(EDGE, Math.min(farthestLeft, anchor.left)),
    top: isBelow ? anchor.bottom + GAP : Math.max(EDGE, above),
  };
}
