import { describe, expect, test } from 'vitest';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { turnTookText } from './duration.ts';

const zh = chatMessages.pick('zh-CN');
const en = chatMessages.pick('en');

describe('一轮工作了多久（需求 0137）', () => {
  test('不到 1 秒写「不到 1 秒」，不写「0 秒」', () => {
    expect(turnTookText(0, zh)).toBe('工作了不到 1 秒');
    expect(turnTookText(999, zh)).toBe('工作了不到 1 秒');
    expect(turnTookText(999, en)).toBe('Worked for under 1s');
  });

  test('1 秒起照常写多久；英文跟旁边的按钮一样大写开头', () => {
    expect(turnTookText(1000, zh)).toBe('工作了 1 秒');
    expect(turnTookText(65_000, zh)).toBe('工作了 1 分 5 秒');
    expect(turnTookText(3000, en)).toBe('Worked for 3s');
  });
});
