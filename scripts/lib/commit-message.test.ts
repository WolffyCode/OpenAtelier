import { expect, test } from 'vitest';
import { isValidSubject } from './commit-message.ts';

test.each([
  'feat: 画布支持横向滚动',
  'fix(agents): agent对话树搜索漏掉归档的对话',
  'chore!: 去掉旧的配置格式',
  "Merge branch 'alpha' into feat/plugin-agent-tree",
  'Revert "feat: 画布支持横向滚动"',
])('合规：%s', (subject) => {
  expect(isValidSubject(subject)).toBe(true);
});

test.each([
  '画布支持横向滚动',
  'feature: 新东西',
  'feat:没有空格',
  'Feat: 大写类型',
  'feat(Agents): 范围大写',
])('不合规：%s', (subject) => {
  expect(isValidSubject(subject)).toBe(false);
});
