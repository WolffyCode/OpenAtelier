/**
 * 平台能力：各入口（Mac 客户端、浏览器页面、以后的手机）之间的差别都收在这里。
 * 卡片只能问「有没有这个能力」，拿不到就显示降级界面；不许判断自己在不在 Electron 里。
 */
export interface PlatformCapabilities {
  has(capability: string): boolean;
}
