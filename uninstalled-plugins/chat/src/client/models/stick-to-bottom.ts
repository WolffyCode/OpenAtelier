import type { ScrollState } from './scroll-thumb.ts';

// 离底部这么近就算在底部：新内容来了跟着往下
const BOTTOM_SLACK = 32;
const ROUNDING = 1;

/** 离底部够不够近，近就当成在底部。 */
function isNearBottom(state: ScrollState): boolean {
  return state.scrollHeight - state.scrollTop - state.clientHeight <= BOTTOM_SLACK;
}

/**
 * 滚动了以后还要不要跟着最新：滚到底就跟；往上走得比内容变短的还多，才是用户在往上翻，不跟了。
 * 内容变高了一时离底部远、上面的行量到真实高度把位置跟着挪了同样多，都不是用户翻的，照原来的。
 */
export function shouldFollowAfterScroll(
  isFollowing: boolean,
  before: ScrollState,
  now: ScrollState,
): boolean {
  if (isNearBottom(now)) {
    return true;
  }
  const movedUp = before.scrollTop - now.scrollTop;
  const shrunk = Math.max(0, before.scrollHeight - now.scrollHeight);
  return isFollowing && movedUp <= shrunk + ROUNDING;
}
