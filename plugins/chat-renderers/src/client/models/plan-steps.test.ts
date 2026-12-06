import { expect, test } from 'vitest';
import { planBlocksOf, planFeedbackOf } from './plan-steps.ts';

const LIST_PLAN = [
  '# 居中输入框',
  '',
  '1. 加一个 `slide.ts`',
  '   - 只管滑动',
  '',
  '2. 草稿和对话共用**同一个**输入框',
  '',
  '```sh',
  '1. 这不是步骤',
  '```',
  '',
  '不动的：对话树',
].join('\n');
const HEADING_PLAN = [
  '## 背景',
  '1. 这里的列表不是步骤',
  '### 1. 先改协议',
  '细节一',
  '#### 小节',
  '### 2. 再改界面',
  '## 验证',
  '跑测试',
].join('\n');
const WORDS = {
  intro: '按这些意见改计划：',
  drop: (step: string) => `去掉：${step}`,
  change: (step: string, comment: string) => `${step}：${comment}`,
};

test('编号列表一项一步，缩进的内容跟着它；代码块里的不算；别的是文字', () => {
  expect(planBlocksOf(LIST_PLAN)).toEqual([
    { kind: 'text', markdown: '# 居中输入框' },
    { kind: 'step', index: 0, markdown: '1. 加一个 `slide.ts`\n   - 只管滑动' },
    {
      kind: 'step',
      index: 1,
      markdown: '2. 草稿和对话共用**同一个**输入框\n\n```sh\n1. 这不是步骤\n```',
    },
    { kind: 'text', markdown: '不动的：对话树' },
  ]);
});

test('有编号标题就一个标题一步，到同级或更高一级的标题为止', () => {
  expect(planBlocksOf(HEADING_PLAN)).toEqual([
    { kind: 'text', markdown: '## 背景\n1. 这里的列表不是步骤' },
    { kind: 'step', index: 0, markdown: '### 1. 先改协议\n细节一\n#### 小节' },
    { kind: 'step', index: 1, markdown: '### 2. 再改界面' },
    { kind: 'text', markdown: '## 验证\n跑测试' },
  ]);
});

test('没有编号的整份是一块文字', () => {
  expect(planBlocksOf('先看看\n\n- 再说')).toEqual([
    { kind: 'text', markdown: '先看看\n\n- 再说' },
  ]);
  expect(planBlocksOf('')).toEqual([]);
});

test('意见整理成一段话；去掉的不再带意见；没动过没有', () => {
  const blocks = planBlocksOf(LIST_PLAN);
  const reviews = new Map([
    [0, { isDropped: true, comment: '不用看的' }],
    [1, { isDropped: false, comment: ' 光标不能丢 ' }],
  ]);
  expect(planFeedbackOf(blocks, reviews, WORDS)).toBe(
    [
      '按这些意见改计划：',
      '- 去掉：1. 加一个 slide.ts',
      '- 2. 草稿和对话共用同一个输入框：光标不能丢',
    ].join('\n'),
  );
  const untouched = new Map([[0, { isDropped: false, comment: '  ' }]]);
  expect(planFeedbackOf(blocks, untouched, WORDS)).toBeNull();
});
