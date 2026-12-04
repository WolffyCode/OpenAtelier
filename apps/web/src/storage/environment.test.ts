import { expect, test } from 'vitest';

// 这个目录的单测在 Chromium 项目和 WebKit 项目（vitest.config.ts 的 browser-webkit）里各跑一遍
const WEBKIT_PROJECT = 'browser-webkit';

function engineOf(userAgent: string): 'Chromium' | 'WebKit' | 'other' {
  // Chromium 的 UA 里也有 AppleWebKit，先认 Chrome
  if (userAgent.includes('Chrome/')) {
    return 'Chromium';
  }
  return userAgent.includes('AppleWebKit/') ? 'WebKit' : 'other';
}

// 守住「存储和编辑锁的单测在 WebKit 里也跑」：WebKit 项目被换成别的浏览器、或者改成模拟环境时这里会失败
test('WebKit 项目真的跑在 WebKit 里，别的浏览器项目跑在 Chromium 里', ({ task }) => {
  const isWebKitProject = task.file.projectName?.startsWith(WEBKIT_PROJECT) === true;
  expect(navigator.webdriver).toBe(true);
  expect(engineOf(navigator.userAgent)).toBe(isWebKitProject ? 'WebKit' : 'Chromium');
});

// 需求 0004 技术验证第一项：编辑锁和存储依赖的能力，在本机的 http 地址上两种浏览器都有
test('本机的 http 地址上是安全上下文，有 Web Locks 和 IndexedDB', () => {
  expect(location.protocol).toBe('http:');
  expect(isSecureContext).toBe(true);
  expect('locks' in navigator).toBe(true);
  expect(typeof indexedDB.open).toBe('function');
});
