import { expect, test } from 'vitest';
import { loadStylesheet } from './plugin-style.ts';

const MARKER_COLOR = 'rgb(1, 2, 3)';
const STYLE_URL = `data:text/css,${encodeURIComponent(`.oa-style-probe { color: ${MARKER_COLOR}; }`)}`;

function probe(): HTMLElement {
  const element = document.createElement('div');
  element.className = 'oa-style-probe';
  document.body.append(element);
  return element;
}

test('插件的样式表（需求 0269）：载完才回，样式已经生效；撤掉以后不生效、<link> 也没了', async () => {
  const element = probe();
  const remove = await loadStylesheet(STYLE_URL);
  expect(getComputedStyle(element).color).toBe(MARKER_COLOR);
  remove();
  expect(getComputedStyle(element).color).not.toBe(MARKER_COLOR);
  expect(document.head.querySelector(`link[href="${STYLE_URL}"]`)).toBeNull();
  element.remove();
});

test('载不进：失败，插进去的 <link> 拿掉', async () => {
  const linksBefore = document.head.querySelectorAll('link').length;
  await expect(loadStylesheet('/plugins/没有这个插件/page.css')).rejects.toThrow('没载进来');
  expect(document.head.querySelectorAll('link')).toHaveLength(linksBefore);
});
