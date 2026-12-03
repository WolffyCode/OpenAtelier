import { expect, test } from 'vitest';

// 守住"浏览器项目真的跑在浏览器里"：被改成 jsdom 之类的模拟环境时，排版宽度会是 0
test('浏览器项目跑在 Playwright 驱动、能真实排版的浏览器里', () => {
  const box = document.createElement('div');
  document.body.append(box);
  expect(navigator.webdriver).toBe(true);
  expect(box.getBoundingClientRect().width).toBeGreaterThan(0);
  box.remove();
});
