import type { Page } from '@playwright/test';

const SCRIPT_RESOURCE = 'script';

/**
 * 数这个窗口 import 了几次这个插件的前端部分（`/plugins/<id>/<版本>/~<代数>/page.js`）；加载器先 fetch 一次看取不取得到，那一次
 * 不算。一次都没有就是它在这个窗口里还没被叫醒。
 */
export function recordPageFileImports(page: Page, pluginId: string): () => number {
  const pageFile = new RegExp(`/plugins/${pluginId}/[^/]+/~\\d+/page\\.js`);
  let count = 0;
  page.on('request', (request) => {
    const isImport = request.resourceType() === SCRIPT_RESOURCE;
    if (isImport && pageFile.test(request.url())) {
      count += 1;
    }
  });
  return () => count;
}
