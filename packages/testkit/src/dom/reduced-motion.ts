// 系统「减少动态效果」的媒体查询是浏览器的标准写法，界面按它判断（@openatelier/ui 的 prefersReducedMotion）
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * 测试里当系统开了「减少动态效果」：问这一条媒体查询时答成立（`all` 一定成立），别的照常。回还原的函数，测试结束时调。
 */
export function preferReducedMotion(): () => void {
  const original = window.matchMedia;
  window.matchMedia = (query) =>
    original.call(window, query === REDUCED_MOTION_QUERY ? 'all' : query);
  return () => {
    window.matchMedia = original;
  };
}
