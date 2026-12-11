/** 一块能滚的区域此刻的样子。 */
export interface ScrollState {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** 滑块在轨道里的位置；轨道跟看得见的区域一样高，两头各留一点。 */
export interface ScrollThumb {
  readonly top: number;
  readonly height: number;
}

const MARGIN = 5;
const MARGINS = MARGIN + MARGIN;
const HALF = 0.5;
const MIN_HEIGHT = 36;
/** 差这么点不算放不下：小数的舍入。 */
const ROUNDING = 2;

function roomOf(state: ScrollState, thumbHeight: number) {
  return {
    track: state.clientHeight - MARGINS - thumbHeight,
    hidden: state.scrollHeight - state.clientHeight,
  };
}

/** 滑块在哪；内容放得下时为 `null`，不画滚动条。 */
export function thumbOf(state: ScrollState): ScrollThumb | null {
  if (state.scrollHeight - state.clientHeight <= ROUNDING) {
    return null;
  }
  const full = state.clientHeight - MARGINS;
  const height = Math.max(MIN_HEIGHT, (full * state.clientHeight) / state.scrollHeight);
  const { track, hidden } = roomOf(state, height);
  return { top: MARGIN + (track * state.scrollTop) / hidden, height };
}

/** 滑块拖了 `distance` 像素，内容该滚到哪。 */
export function scrollTopAfterDrag(
  start: ScrollState,
  thumb: ScrollThumb,
  distance: number,
): number {
  const { track, hidden } = roomOf(start, thumb.height);
  return start.scrollTop + (track <= 0 ? 0 : (distance * hidden) / track);
}

/** 点了轨道上的空处：滑块的中间挪到那里时，内容该滚到哪。 */
export function scrollTopAt(state: ScrollState, thumb: ScrollThumb, pointerY: number): number {
  const middle = thumb.top + thumb.height * HALF;
  return scrollTopAfterDrag(state, thumb, pointerY - middle);
}
