// JS 播的动画（Web Animations）共用的缓动和「减少动态效果」的判断；CSS 过渡用 theme.css 的 --oa-ease，是同一条曲线

/** JS 动画的缓动，跟 `--oa-ease` 一样。 */
export const MOTION_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** 系统开了「减少动态效果」：位移、缩放的动画不播，最多淡入淡出（CSS 过渡也照这个，见 theme.css）。 */
export function prefersReducedMotion(): boolean {
  return matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * 测试里当系统开了「减少动态效果」（需求 0284 从 testkit 挪来，跟上面的判断用同一条媒体查询）：问这一条时答成立（`all` 一定成立），
 * 别的照常。回还原的函数，测试结束时调。界面测试量位置、量大小时不用等动画播完。
 */
export function preferReducedMotion(): () => void {
  const original = window.matchMedia;
  window.matchMedia = (query) =>
    original.call(window, query === REDUCED_MOTION_QUERY ? 'all' : query);
  return () => {
    window.matchMedia = original;
  };
}
