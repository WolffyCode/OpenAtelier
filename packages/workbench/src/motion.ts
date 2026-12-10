// 外壳里 JS 播的动画（Web Animations）共用的缓动和「减少动态效果」的判断；CSS 过渡用 theme.css 的 --oa-ease，是同一条曲线

/** 外壳动画的缓动，跟 `--oa-ease` 一样。 */
export const MOTION_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** 「减少动态效果」的媒体查询：外壳按它判断，测试帮手也按它把这条答成成立。 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** 系统开了「减少动态效果」：位移、缩放的动画不播，最多淡入淡出（外壳的 CSS 过渡也照这个，见 ui 的 theme.css）。 */
export function prefersReducedMotion(): boolean {
  return matchMedia(REDUCED_MOTION_QUERY).matches;
}
