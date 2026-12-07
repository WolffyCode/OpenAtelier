// 页面从注册成 standard、secure 的自定义 scheme 加载：非 standard 的 scheme（包括 file://）用不了
// IndexedDB，也拿不到 navigator.locks 这类只在安全上下文里有的能力
export const SCHEME = 'openatelier';
const PAGE_HOST = 'app';
export const PAGE_URL = `${SCHEME}://${PAGE_HOST}/index.html`;

/**
 * 主窗口能不能去这个地址（需求 0093）：只许留在应用自己的页面里（`openatelier://app/…`）。拖进来的文件、链接，页面自己要跳到
 * 外面，都不去：窗口一跳走，界面就没了，也回不来。
 */
export function isAppPage(url: string): boolean {
  if (!URL.canParse(url)) {
    return false;
  }
  const { protocol, host } = new URL(url);
  return protocol === `${SCHEME}:` && host === PAGE_HOST;
}
