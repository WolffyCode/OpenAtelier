import { describe, expect, test } from 'vitest';
import { isAppPage, PAGE_URL } from './app-page.ts';

describe('主窗口只显示应用自己的页面（需求 0093）', () => {
  test('应用自己的页面能去：首页、带参数和锚点的、产物里别的页面', () => {
    expect(isAppPage(PAGE_URL)).toBe(true);
    expect(isAppPage(`${PAGE_URL}?canvas=1#top`)).toBe(true);
    expect(isAppPage('openatelier://app/other.html')).toBe(true);
  });

  test('别的都不去：拖进来的本地文件、外面的网页、同一个 scheme 的别的主机、写不成地址的', () => {
    expect(isAppPage('file:///tmp/dropped.txt')).toBe(false);
    expect(isAppPage('https://example.com/')).toBe(false);
    expect(isAppPage('http://127.0.0.1:9/')).toBe(false);
    expect(isAppPage('openatelier://elsewhere/index.html')).toBe(false);
    expect(isAppPage('not a url')).toBe(false);
  });
});
