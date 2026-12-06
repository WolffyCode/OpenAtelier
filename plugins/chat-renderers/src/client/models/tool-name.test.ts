import { expect, test } from 'vitest';
import { toolTitleOf, unwrapToolValue } from './tool-name.ts';

test('MCP 工具写成「服务 · 工具」，别的照原样', () => {
  expect(toolTitleOf('mcp__github__get_issue')).toBe('github · get_issue');
  expect(toolTitleOf('mcp__my_server__do__it')).toBe('my_server · do__it');
  expect(toolTitleOf('TodoWrite')).toBe('TodoWrite');
});

test('剥掉 MCP 的包装，文字里的 JSON 也拆开', () => {
  const issue = { number: 128, labels: ['界面'] };
  const wrapped = { content: [{ type: 'text', text: JSON.stringify(issue) }] };
  expect(unwrapToolValue(wrapped)).toEqual(issue);
  expect(unwrapToolValue(wrapped.content)).toEqual(issue);
  expect(unwrapToolValue(JSON.stringify(issue))).toEqual(issue);
  const twoTexts = [
    { type: 'text', text: '一' },
    { type: 'text', text: '二' },
  ];
  expect(unwrapToolValue(twoTexts)).toEqual(['一', '二']);
});

test('不是包装的原样：普通对象、带图片的、坏的 JSON、空的', () => {
  const image = { content: [{ type: 'image', data: 'x' }] };
  for (const value of [{ a: 1 }, image, '{ 坏的', '普通文字', [], null, 3]) {
    expect(unwrapToolValue(value)).toEqual(value);
  }
});
